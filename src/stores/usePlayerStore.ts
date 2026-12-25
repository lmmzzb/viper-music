import { create } from 'zustand';

import { type PlaybackState, ViperAudio } from '../../modules/viper-audio/src';
import { findActiveLrcIndex, parseLrcText } from '../core/source/lrcParser';
import { resolvePlayableStream, resolveTrackLyric } from '../core/source/sourceEngine';
import { readJsonKv, writeJsonKv } from '../core/storage/kv';
import type { LrcLine, PlayMode, QualityType, TrackItem } from '../core/types';
import { useDspStore } from './useDspStore';
import { useLibraryStore } from './useLibraryStore';

const QUALITY_KV_KEY = 'viper_preferred_quality_v1';
const PLAYMODE_KV_KEY = 'viper_play_mode_v1';

interface PlayerState {
  queue: TrackItem[];
  currentIndex: number;
  currentTrack: TrackItem | null;
  playbackState: PlaybackState;
  positionMs: number;
  durationMs: number;
  bufferedRatio: number;
  preferredQuality: QualityType;
  playMode: PlayMode;
  lyrics: LrcLine[];
  activeLyricIndex: number;
  resolvedBy: string | null;
  resolvingTrackTitle: string | null;
  activeAttemptKey: string | null;
  failedAttemptKeys: string[];
  failoverCount: number;
  errorMessage: string | null;
  sleepTimerEndAt: number | null;

  initListeners: () => void;
  playTrack: (
    track: TrackItem,
    newQueue?: TrackItem[],
    startMs?: number,
    isFailoverRetry?: boolean
  ) => Promise<void>;
  togglePlayPause: () => void;
  playNext: (autoAdvance?: boolean) => Promise<void>;
  playPrevious: () => Promise<void>;
  seekToMs: (ms: number) => void;
  setPreferredQuality: (quality: QualityType) => Promise<void>;
  cyclePlayMode: () => PlayMode;
  addNextToQueue: (track: TrackItem) => void;
  removeFromQueue: (trackId: string) => void;
  clearQueue: () => void;
  setSleepTimerMinutes: (minutes: number | null) => void;
  clearError: () => void;
}

let listenersBound = false;
let sleepTimerHandle: ReturnType<typeof setTimeout> | null = null;
let playRequestSeq = 0;
let suppressIdleUntil = 0;

export const usePlayerStore = create<PlayerState>((set, get) => ({
  queue: [],
  currentIndex: -1,
  currentTrack: null,
  playbackState: 'idle',
  positionMs: 0,
  durationMs: 0,
  bufferedRatio: 0,
  preferredQuality: readJsonKv<QualityType>(QUALITY_KV_KEY, 'flac'),
  playMode: readJsonKv<PlayMode>(PLAYMODE_KV_KEY, 'loop'),
  lyrics: [],
  activeLyricIndex: -1,
  resolvedBy: null,
  resolvingTrackTitle: null,
  activeAttemptKey: null,
  failedAttemptKeys: [],
  failoverCount: 0,
  errorMessage: null,
  sleepTimerEndAt: null,

  initListeners() {
    if (listenersBound) return;
    listenersBound = true;

    ViperAudio.addListener('onPlaybackState', ({ state }) => {
      if (state === 'idle' && Date.now() < suppressIdleUntil) {
        return;
      }
      set({ playbackState: state });
    });

    ViperAudio.addListener('onProgress', ({ positionMs, durationMs, bufferedRatio }) => {
      const { lyrics, playbackState } = get();
      if (playbackState === 'error' || playbackState === 'idle') return;
      const activeLyricIndex = findActiveLrcIndex(lyrics, positionMs);
      set({
        positionMs,
        durationMs: durationMs > 0 ? durationMs : get().durationMs,
        bufferedRatio,
        activeLyricIndex,
      });
    });

    ViperAudio.addListener('onTrackEnded', () => {
      void get().playNext(true);
    });

    ViperAudio.addListener('onRouteChanged', (route) => {
      void useDspStore.getState().handleRouteChange(route);
    });

    ViperAudio.addListener('onRemoteCommand', ({ command }) => {
      if (command === 'next') {
        void get().playNext(false);
      } else if (command === 'previous') {
        void get().playPrevious();
      }
    });

    ViperAudio.addListener('onError', ({ code, message }) => {
      const { currentTrack, activeAttemptKey, failedAttemptKeys, failoverCount, positionMs } = get();
      const errMsg = `[${code}] ${message}`;
      if (__DEV__) {
        console.warn('[ViPER Native Error]', errMsg);
      }
      useLibraryStore.getState().appendSandboxLog('audio', errMsg);

      const isRecoverableStreamError =
        code.startsWith('HTTP_') ||
        code === 'WEB_AUDIO_ERR' ||
        code === 'DOWNLOAD_FAILED' ||
        code === 'DECODE_OPEN' ||
        code === 'EMPTY_BODY' ||
        code === 'CONVERTER_INIT';

      if (currentTrack && isRecoverableStreamError && failoverCount < 6) {
        const nextFailed = activeAttemptKey && !failedAttemptKeys.includes(activeAttemptKey)
          ? [...failedAttemptKeys, activeAttemptKey]
          : failedAttemptKeys;

        if (activeAttemptKey || failoverCount === 0) {
          useLibraryStore
            .getState()
            .appendSandboxLog(
              'failover',
              `下载失败 (${code})，自动切换下一音源/音质候选 (#${failoverCount + 1})`
            );
          set({
            failedAttemptKeys: nextFailed,
            failoverCount: failoverCount + 1,
          });
          void get().playTrack(currentTrack, undefined, positionMs, true);
          return;
        }
      }

      suppressIdleUntil = Date.now() + 300;
      ViperAudio.stop();
      set({
        playbackState: 'error',
        positionMs: 0,
        resolvedBy: null,
        resolvingTrackTitle: null,
        errorMessage: `无法播放「${currentTrack?.title ?? ''}」: ${errMsg}`,
      });
    });
  },

  async playTrack(track, newQueue, startMs = 0, isFailoverRetry = false) {
    get().initListeners();
    const myPlaySeq = ++playRequestSeq;

    const prevState = get();
    const isInternalFailover = isFailoverRetry && prevState.currentTrack?.id === track.id;
    const preserveCurrentPlayback =
      !isInternalFailover &&
      Boolean(prevState.currentTrack) &&
      prevState.currentTrack?.id !== track.id &&
      (prevState.playbackState === 'playing' || prevState.playbackState === 'paused');

    const lib = useLibraryStore.getState();

    const applyTargetQueueState = (resolvedBy: string | null, attemptKey: string | null) => {
      let nextQueue = get().queue;
      let idx = nextQueue.findIndex((t) => t.id === track.id);
      if (newQueue && newQueue.length > 0) {
        nextQueue = newQueue;
        idx = nextQueue.findIndex((t) => t.id === track.id);
        if (idx < 0) {
          nextQueue = [track, ...nextQueue];
          idx = 0;
        }
      } else if (idx < 0) {
        nextQueue = [track, ...nextQueue];
        idx = 0;
      }

      set({
        queue: nextQueue,
        currentIndex: idx,
        currentTrack: track,
        playbackState: 'loading',
        positionMs: startMs,
        durationMs: track.durationMs || 0,
        bufferedRatio: 0,
        lyrics: isInternalFailover ? get().lyrics : parseLrcText(track.lyric),
        activeLyricIndex: isInternalFailover ? get().activeLyricIndex : -1,
        resolvedBy,
        resolvingTrackTitle: null,
        activeAttemptKey: attemptKey,
        failedAttemptKeys: isInternalFailover ? get().failedAttemptKeys : [],
        failoverCount: isInternalFailover ? get().failoverCount : 0,
        errorMessage: null,
      });
    };

    if (preserveCurrentPlayback) {
      // Keep current song playing smoothly until the new track resolves cleanly
      set({ resolvingTrackTitle: track.title, errorMessage: null });
    } else {
      applyTargetQueueState(null, null);
    }

    try {
      const skipSet = isInternalFailover ? new Set(get().failedAttemptKeys) : undefined;
      const stream = await resolvePlayableStream(
        track,
        get().preferredQuality,
        lib.customSources,
        lib.backendConfig,
        (msg) => lib.appendSandboxLog('fallback', msg),
        lib.navidromeConfig,
        skipSet
      );
      if (myPlaySeq !== playRequestSeq) return;
      if (preserveCurrentPlayback) {
        applyTargetQueueState(stream.resolvedBy ?? null, stream.attemptKey ?? null);
      } else {
        if (get().currentTrack?.id !== track.id) return;
        set({
          resolvedBy: stream.resolvedBy ?? null,
          resolvingTrackTitle: null,
          activeAttemptKey: stream.attemptKey ?? null,
        });
      }

      if (!isInternalFailover) {
        void lib.recordHistory(track);

        // Fetch lyric asynchronously without blocking audio start
        void resolveTrackLyric(
          track,
          lib.customSources,
          lib.backendConfig,
          lib.navidromeConfig
        ).then(({ lyric, tlyric }) => {
          if (get().currentTrack?.id !== track.id || !lyric) return;
          const parsed = parseLrcText(lyric, tlyric);
          set({
            lyrics: parsed,
            activeLyricIndex: findActiveLrcIndex(parsed, get().positionMs),
          });
        });
      }

      if (__DEV__) {
        console.log('[ViPER Play]', track.title, '->', stream.resolvedBy, stream.url.slice(0, 80));
      }

      const cacheSuffix = stream.attemptKey
        ? stream.attemptKey.replace(/[^a-zA-Z0-9_-]/g, '_')
        : get().preferredQuality;

      await ViperAudio.loadAndPlay({
        url: stream.url,
        headers: stream.headers,
        cacheKey: `${track.id}_${cacheSuffix}`,
        title: track.title,
        artist: track.artist,
        album: track.album,
        artworkUrl: track.coverUrl,
        durationMs: track.durationMs,
        startMs,
      });
    } catch (err) {
      if (myPlaySeq !== playRequestSeq) return;
      const msg = err instanceof Error ? err.message : '播放解析失败';
      if (__DEV__) {
        console.warn('[ViPER Play Error]', msg);
      }
      if (preserveCurrentPlayback) {
        // Keep playing the previous song with accurate metadata and notify unsupported switch
        set({
          resolvingTrackTitle: null,
          errorMessage: `不支持切换到「${track.title}」: ${msg}`,
        });
        return;
      }
      suppressIdleUntil = Date.now() + 300;
      ViperAudio.stop();
      set({
        playbackState: 'error',
        positionMs: 0,
        resolvingTrackTitle: null,
        errorMessage: msg,
      });
    }
  },

  togglePlayPause() {
    const state = get().playbackState;
    if (state === 'playing') {
      ViperAudio.pause();
    } else if (state === 'paused') {
      ViperAudio.resume();
    } else if (get().currentTrack) {
      void get().playTrack(get().currentTrack!);
    }
  },

  async playNext(autoAdvance = false) {
    const { queue, currentIndex, playMode, currentTrack } = get();
    if (queue.length === 0) return;

    if (autoAdvance && playMode === 'single' && currentTrack) {
      await get().playTrack(currentTrack, undefined, 0);
      return;
    }

    let nextIndex = currentIndex + 1;
    if (playMode === 'shuffle' && queue.length > 1) {
      do {
        nextIndex = Math.floor(Math.random() * queue.length);
      } while (nextIndex === currentIndex);
    } else if (nextIndex >= queue.length) {
      if (autoAdvance && playMode === 'sequence') {
        ViperAudio.stop();
        return;
      }
      nextIndex = 0;
    }

    const nextTrack = queue[nextIndex];
    if (nextTrack) {
      await get().playTrack(nextTrack);
    }
  },

  async playPrevious() {
    const { queue, currentIndex, positionMs, currentTrack } = get();
    if (queue.length === 0) return;
    if (positionMs > 4000 && currentTrack) {
      get().seekToMs(0);
      return;
    }
    const prevIdx = currentIndex - 1 < 0 ? queue.length - 1 : currentIndex - 1;
    const prevTrack = queue[prevIdx];
    if (prevTrack) {
      await get().playTrack(prevTrack);
    }
  },

  seekToMs(ms) {
    const clamped = Math.max(0, ms);
    set({
      positionMs: clamped,
      activeLyricIndex: findActiveLrcIndex(get().lyrics, clamped),
    });
    ViperAudio.seekToMs(clamped);
  },

  async setPreferredQuality(quality) {
    writeJsonKv(QUALITY_KV_KEY, quality);
    set({ preferredQuality: quality });
    const track = get().currentTrack;
    if (track && track.source !== 'local') {
      const resumeMs = get().positionMs;
      await get().playTrack(track, undefined, resumeMs);
    }
  },

  cyclePlayMode() {
    const order: PlayMode[] = ['loop', 'shuffle', 'single', 'sequence'];
    const idx = order.indexOf(get().playMode);
    const next = order[(idx + 1) % order.length];
    writeJsonKv(PLAYMODE_KV_KEY, next);
    set({ playMode: next });
    return next;
  },

  addNextToQueue(track) {
    const { queue, currentIndex } = get();
    const filtered = queue.filter((t) => t.id !== track.id);
    const insertPos = currentIndex >= 0 ? Math.min(currentIndex + 1, filtered.length) : 0;
    filtered.splice(insertPos, 0, track);
    set({ queue: filtered });
  },

  removeFromQueue(trackId) {
    const { queue, currentTrack } = get();
    const nextQueue = queue.filter((t) => t.id !== trackId);
    const nextIdx = currentTrack ? nextQueue.findIndex((t) => t.id === currentTrack.id) : -1;
    set({ queue: nextQueue, currentIndex: nextIdx });
  },

  clearQueue() {
    ViperAudio.stop();
    set({ queue: [], currentIndex: -1, currentTrack: null, playbackState: 'idle', lyrics: [] });
  },

  setSleepTimerMinutes(minutes) {
    if (sleepTimerHandle) {
      clearTimeout(sleepTimerHandle);
      sleepTimerHandle = null;
    }
    if (!minutes || minutes <= 0) {
      set({ sleepTimerEndAt: null });
      return;
    }
    const endAt = Date.now() + minutes * 60_000;
    set({ sleepTimerEndAt: endAt });
    sleepTimerHandle = setTimeout(() => {
      sleepTimerHandle = null;
      ViperAudio.pause();
      set({ sleepTimerEndAt: null });
    }, minutes * 60_000);
  },

  clearError() {
    set({ errorMessage: null });
  },
}));
