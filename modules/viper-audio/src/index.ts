import { NativeModule, requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

import type {
  AudioRouteInfo,
  DspConfigPayload,
  LoadAndPlayOptions,
  LxSandboxEvents,
  ViperAudioEvents,
} from './ViperAudio.types';

export * from './ViperAudio.types';

declare class NativeViperAudioModule extends NativeModule<ViperAudioEvents> {
  getEngineBackendName(): string;
  loadAndPlay(options: LoadAndPlayOptions): Promise<void>;
  pause(): void;
  resume(): void;
  stop(): void;
  seekToMs(positionMs: number): void;
  setDspConfig(configJson: string): boolean;
  loadIrsFile(filePath: string): Promise<boolean>;
  unloadIrs(): void;
  getSpectrumBins(): number[];
  getCurrentRoute(): AudioRouteInfo;
  getCacheSizeBytes(): number;
  clearCache(): void;
}

declare class NativeLxSourceSandboxModule extends NativeModule<LxSandboxEvents> {
  loadScript(scriptId: string, scriptCode: string): Promise<string>;
  callRequest(scriptId: string, source: string, action: string, infoJson: string): Promise<string>;
  disposeScript(scriptId: string): void;
}

const nativeAudio =
  Platform.OS === 'ios' ? requireOptionalNativeModule<NativeViperAudioModule>('ViperAudio') : null;

const nativeSandbox =
  Platform.OS === 'ios'
    ? requireOptionalNativeModule<NativeLxSourceSandboxModule>('LxSourceSandbox')
    : null;

export const isNativeViperAvailable = Boolean(nativeAudio);
export const isNativeSandboxAvailable = Boolean(nativeSandbox);

// Web / non-native fallback HTMLAudioElement for rapid UI previewing in browser
let webAudioEl: HTMLAudioElement | null = null;
let webProgressTimer: ReturnType<typeof setInterval> | null = null;
let webPlaybackGen = 0;
const webListeners = new Map<keyof ViperAudioEvents, Set<(...args: any[]) => void>>();

function cleanupWebAudioEl(): void {
  if (webProgressTimer) {
    clearInterval(webProgressTimer);
    webProgressTimer = null;
  }
  if (webAudioEl) {
    webAudioEl.onended = null;
    webAudioEl.onerror = null;
    webAudioEl.pause();
    webAudioEl.removeAttribute('src');
    webAudioEl.load();
    webAudioEl = null;
  }
}

function emitWeb<K extends keyof ViperAudioEvents>(event: K, payload?: Parameters<ViperAudioEvents[K]>[0]) {
  const set = webListeners.get(event);
  if (!set) return;
  for (const fn of set) {
    fn(payload);
  }
}

export const ViperAudio = {
  getEngineBackendName(): string {
    if (nativeAudio) return nativeAudio.getEngineBackendName();
    return Platform.OS === 'web' ? 'WebHTMLAudioPreview' : 'Unavailable';
  },

  async loadAndPlay(options: LoadAndPlayOptions): Promise<void> {
    if (nativeAudio) {
      return nativeAudio.loadAndPlay(options);
    }
    if (Platform.OS === 'web' && typeof Audio !== 'undefined') {
      const myGen = ++webPlaybackGen;
      cleanupWebAudioEl();
      emitWeb('onPlaybackState', { state: 'loading' });

      const el = new Audio(options.url);
      webAudioEl = el;
      let reportedError = false;

      if (options.startMs && options.startMs > 0) {
        el.currentTime = options.startMs / 1000;
      }
      el.onended = () => {
        if (myGen !== webPlaybackGen) return;
        emitWeb('onPlaybackState', { state: 'ended' });
        emitWeb('onTrackEnded');
      };
      el.onerror = () => {
        if (myGen !== webPlaybackGen || reportedError) return;
        reportedError = true;
        const code = el.error?.code;
        const reason =
          code === 1
            ? '加载被中止'
            : code === 2
              ? '网络或防盗链拦截'
              : code === 3
                ? '音频解码失败'
                : code === 4
                  ? '音频格式不支持或链接无效 (403/404)'
                  : 'Failed to load audio URL in web preview';
        emitWeb('onPlaybackState', { state: 'error' });
        emitWeb('onError', { code: 'WEB_AUDIO_ERR', message: reason });
      };

      try {
        await el.play();
      } catch (err) {
        if (myGen !== webPlaybackGen) return;
        if (!reportedError) {
          reportedError = true;
          const msg = err instanceof Error ? err.message : '浏览器阻止播放或音频不可用';
          emitWeb('onPlaybackState', { state: 'error' });
          emitWeb('onError', { code: 'WEB_AUDIO_ERR', message: msg });
        }
        return;
      }

      if (myGen !== webPlaybackGen) return;
      emitWeb('onPlaybackState', { state: 'playing' });
      webProgressTimer = setInterval(() => {
        if (myGen !== webPlaybackGen || !webAudioEl || webAudioEl.paused) return;
        emitWeb('onProgress', {
          positionMs: webAudioEl.currentTime * 1000,
          durationMs: (webAudioEl.duration || (options.durationMs ?? 0) / 1000) * 1000,
          bufferedRatio: 1,
        });
      }, 250);
    }
  },

  pause(): void {
    if (nativeAudio) {
      nativeAudio.pause();
    } else if (webAudioEl) {
      webAudioEl.pause();
      emitWeb('onPlaybackState', { state: 'paused' });
    }
  },

  resume(): void {
    if (nativeAudio) {
      nativeAudio.resume();
    } else if (webAudioEl) {
      void webAudioEl.play().catch((err) => {
        emitWeb('onError', {
          code: 'WEB_AUDIO_ERR',
          message: err instanceof Error ? err.message : '恢复播放失败',
        });
      });
      emitWeb('onPlaybackState', { state: 'playing' });
    }
  },

  stop(): void {
    if (nativeAudio) {
      nativeAudio.stop();
    } else {
      webPlaybackGen++;
      cleanupWebAudioEl();
      emitWeb('onPlaybackState', { state: 'idle' });
    }
  },

  seekToMs(positionMs: number): void {
    if (nativeAudio) {
      nativeAudio.seekToMs(positionMs);
    } else if (webAudioEl) {
      webAudioEl.currentTime = Math.max(0, positionMs / 1000);
    }
  },

  setDspConfig(config: DspConfigPayload): boolean {
    if (nativeAudio) {
      return nativeAudio.setDspConfig(JSON.stringify(config));
    }
    return false;
  },

  async loadIrsFile(filePath: string): Promise<boolean> {
    if (nativeAudio) {
      return nativeAudio.loadIrsFile(filePath);
    }
    return false;
  },

  unloadIrs(): void {
    nativeAudio?.unloadIrs();
  },

  getSpectrumBins(): number[] {
    if (nativeAudio) {
      return nativeAudio.getSpectrumBins();
    }
    return new Array<number>(32).fill(0);
  },

  getCurrentRoute(): AudioRouteInfo {
    if (nativeAudio) {
      return nativeAudio.getCurrentRoute();
    }
    return { routeType: 'speaker', deviceName: 'Speaker', sampleRate: 48000 };
  },

  getCacheSizeBytes(): number {
    if (nativeAudio) {
      return nativeAudio.getCacheSizeBytes();
    }
    return 0;
  },

  clearCache(): void {
    nativeAudio?.clearCache();
  },

  addListener<K extends keyof ViperAudioEvents>(
    eventName: K,
    listener: ViperAudioEvents[K]
  ): { remove: () => void } {
    if (nativeAudio) {
      return nativeAudio.addListener(eventName, listener as never);
    }
    let set = webListeners.get(eventName);
    if (!set) {
      set = new Set();
      webListeners.set(eventName, set);
    }
    set.add(listener as (...args: any[]) => void);
    return {
      remove: () => {
        set?.delete(listener as (...args: any[]) => void);
      },
    };
  },
};

export const LxSourceSandbox = {
  async loadScript(scriptId: string, scriptCode: string): Promise<string> {
    if (nativeSandbox) {
      return nativeSandbox.loadScript(scriptId, scriptCode);
    }
    throw new Error('Native LxSourceSandbox (JavaScriptCore) requires an iOS Development/Release build.');
  },

  async callRequest(
    scriptId: string,
    source: string,
    action: string,
    info: Record<string, unknown>
  ): Promise<string> {
    if (nativeSandbox) {
      return nativeSandbox.callRequest(scriptId, source, action, JSON.stringify(info));
    }
    throw new Error('Native LxSourceSandbox (JavaScriptCore) requires an iOS Development/Release build.');
  },

  disposeScript(scriptId: string): void {
    nativeSandbox?.disposeScript(scriptId);
  },

  addLogListener(listener: LxSandboxEvents['onSandboxLog']): { remove: () => void } {
    if (nativeSandbox) {
      return nativeSandbox.addListener('onSandboxLog', listener);
    }
    return { remove: () => {} };
  },
};
