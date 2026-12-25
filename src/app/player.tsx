import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import React, { useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AddToPlaylistModal } from '@/components/AddToPlaylistModal';
import { HorizontalSlider } from '@/components/DspSlider';
import { SpectrumVisualizer } from '@/components/SpectrumVisualizer';
import { Palette } from '@/constants/theme';
import type { PlayMode, QualityType, TrackItem } from '@/core/types';
import { confirmAction } from '@/core/ui/notify';
import { useDspStore } from '@/stores/useDspStore';
import { useLibraryStore } from '@/stores/useLibraryStore';
import { usePlayerStore } from '@/stores/usePlayerStore';

function formatMs(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const MODE_LABELS: Record<PlayMode, { icon: keyof typeof Ionicons.glyphMap; label: string }> = {
  loop: { icon: 'repeat', label: '列表循环' },
  shuffle: { icon: 'shuffle', label: '随机播放' },
  single: { icon: 'refresh', label: '单曲循环' },
  sequence: { icon: 'arrow-forward', label: '顺序播放' },
};

const QUALITIES: QualityType[] = ['128k', '320k', 'flac', 'flac24bit'];
const SLEEP_OPTIONS: { minutes: number | null; label: string }[] = [
  { minutes: null, label: '关闭定时' },
  { minutes: 15, label: '15 分钟后暂停' },
  { minutes: 30, label: '30 分钟后暂停' },
  { minutes: 45, label: '45 分钟后暂停' },
  { minutes: 60, label: '60 分钟后暂停' },
  { minutes: 90, label: '90 分钟后暂停' },
];

export default function FullPlayerScreen() {
  const {
    queue,
    currentIndex,
    currentTrack,
    playbackState,
    positionMs,
    durationMs,
    preferredQuality,
    playMode,
    lyrics,
    activeLyricIndex,
    resolvedBy,
    errorMessage,
    sleepTimerEndAt,
    playTrack,
    togglePlayPause,
    playNext,
    playPrevious,
    seekToMs,
    setPreferredQuality,
    cyclePlayMode,
    removeFromQueue,
    clearQueue,
    setSleepTimerMinutes,
    clearError,
  } = usePlayerStore();

  const favoriteIds = useLibraryStore((s) => s.favoriteIds);
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);
  const dspEnabled = useDspStore((s) => s.config.enabled && !s.bypassed);
  const toggleBypass = useDspStore((s) => s.toggleBypass);

  const [showLyrics, setShowLyrics] = useState(false);
  const [addingTrack, setAddingTrack] = useState<TrackItem | null>(null);
  const [queueOpen, setQueueOpen] = useState(false);
  const [timerOpen, setTimerOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [lyricViewportH, setLyricViewportH] = useState(300);

  const lyricScrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const lyricOffsetsRef = useRef<number[]>([]);

  // Reset cached lyric offsets when song or lyric array changes
  useEffect(() => {
    lyricOffsetsRef.current = [];
  }, [currentTrack?.id, lyrics.length]);

  // Smooth auto-scroll active lyric line into upper-middle viewport
  useEffect(() => {
    if (!showLyrics || activeLyricIndex < 0) return;
    const y = lyricOffsetsRef.current[activeLyricIndex];
    if (typeof y === 'number') {
      lyricScrollRef.current?.scrollTo({
        y: Math.max(0, y - lyricViewportH * 0.36),
        animated: true,
      });
    }
  }, [activeLyricIndex, showLyrics, lyricViewportH]);

  // Keep sleep timer countdown label updated while active
  useEffect(() => {
    if (!sleepTimerEndAt) return;
    const immediate = setTimeout(() => setNowMs(Date.now()), 0);
    const id = setInterval(() => {
      setNowMs(Date.now());
    }, 15_000);
    return () => {
      clearTimeout(immediate);
      clearInterval(id);
    };
  }, [sleepTimerEndAt]);

  if (!currentTrack) {
    return (
      <SafeAreaView style={styles.emptyContainer}>
        <Pressable onPress={() => router.back()} style={styles.closeTop}>
          <Ionicons name="chevron-down" size={28} color={Palette.text} />
        </Pressable>
        <Ionicons name="disc-outline" size={56} color={Palette.textMuted} />
        <Text style={styles.emptyText}>当前没有正在播放的歌曲</Text>
      </SafeAreaView>
    );
  }

  const isFav = favoriteIds.has(currentTrack.id);
  const modeMeta = MODE_LABELS[playMode];
  const sleepMinsLeft =
    sleepTimerEndAt && sleepTimerEndAt > nowMs
      ? Math.max(1, Math.ceil((sleepTimerEndAt - nowMs) / 60_000))
      : 0;
  const activeLyricText =
    activeLyricIndex >= 0 && lyrics[activeLyricIndex] ? lyrics[activeLyricIndex].text : '';

  const handleSelectTimer = (minutes: number | null) => {
    setSleepTimerMinutes(minutes);
    setTimerOpen(false);
  };

  const handleClearQueue = () => {
    confirmAction('清空播放队列', '确定清空当前队列并停止播放吗？', () => {
      clearQueue();
      setQueueOpen(false);
      router.back();
    }, '清空');
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.topBar}>
        <Pressable hitSlop={12} onPress={() => router.back()}>
          <Ionicons name="chevron-down" size={26} color={Palette.text} />
        </Pressable>

        <View style={styles.topCenter}>
          <Text numberOfLines={1} style={styles.topTitle}>
            {currentTrack.title}
          </Text>
          <View style={styles.artistRow}>
            <Text numberOfLines={1} style={styles.topArtist}>
              {currentTrack.artist}
              {currentTrack.album ? ` - ${currentTrack.album}` : ''}
            </Text>
          </View>
          {resolvedBy ? (
            <View style={styles.resolvedPill}>
              <View style={styles.resolvedDot} />
              <Text numberOfLines={1} style={styles.resolvedText}>
                {resolvedBy}
              </Text>
            </View>
          ) : null}
        </View>

        <Pressable
          onPress={() => {
            router.back();
            router.push('/(tabs)/dsp');
          }}
          style={[styles.viperBadge, dspEnabled && styles.viperBadgeActive]}>
          <Text style={[styles.viperBadgeText, !dspEnabled && { color: Palette.textMuted }]}>
            {dspEnabled ? 'ViPER ON' : 'BYPASS'}
          </Text>
        </Pressable>
      </View>

      {errorMessage && (
        <Pressable onPress={clearError} style={styles.errorBanner}>
          <Text numberOfLines={2} style={styles.errorText}>
            {errorMessage}（点此关闭）
          </Text>
        </Pressable>
      )}

      <View style={styles.stageArea}>
        {!showLyrics ? (
          <Pressable onPress={() => setShowLyrics(true)} style={styles.coverStage}>
            <View style={styles.haloOuter}>
              <View
                style={[
                  styles.haloInner,
                  playbackState === 'playing' && styles.haloPlaying,
                ]}>
                {currentTrack.coverUrl ? (
                  <Image source={{ uri: currentTrack.coverUrl }} style={styles.bigCover} />
                ) : (
                  <View style={[styles.bigCover, styles.coverFallback]}>
                    <Ionicons name="disc" size={92} color={Palette.accent} />
                  </View>
                )}
              </View>
            </View>

            <View style={styles.spectrumWrap}>
              <SpectrumVisualizer height={36} />
            </View>

            {activeLyricText ? (
              <Text numberOfLines={1} style={styles.previewLyric}>
                {activeLyricText}
              </Text>
            ) : null}

            <Text style={styles.tapHint}>
              {lyrics.length > 0 ? '点击封面进入滚动歌词视图' : '点击封面查看歌词'}
            </Text>
          </Pressable>
        ) : (
          <View
            style={styles.lyricWrap}
            onLayout={(e) => setLyricViewportH(e.nativeEvent.layout.height)}>
            <View style={styles.lyricTopHintRow}>
              <Text style={styles.lyricHeaderHint}>
                {lyrics.length > 0 ? '点击任意一句跳转播放进度' : '歌词视图'}
              </Text>
              <Pressable onPress={() => setShowLyrics(false)} style={styles.backToCoverBtn}>
                <Ionicons name="disc-outline" size={14} color={Palette.cyan} />
                <Text style={styles.backToCoverText}>返回封面</Text>
              </Pressable>
            </View>
            <ScrollView
              ref={lyricScrollRef}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={[
                styles.lyricScroll,
                { paddingVertical: Math.max(48, lyricViewportH * 0.34) },
              ]}>
              {lyrics.length === 0 ? (
                <Pressable onPress={() => setShowLyrics(false)} style={styles.lyricEmptyBox}>
                  <Ionicons name="musical-notes-outline" size={32} color={Palette.textMuted} />
                  <Text style={styles.lyricEmpty}>暂无歌词，点击返回封面</Text>
                </Pressable>
              ) : (
                lyrics.map((line, i) => {
                  const active = i === activeLyricIndex;
                  return (
                    <Pressable
                      key={`${line.timeMs}_${i}`}
                      onLayout={(e) => {
                        lyricOffsetsRef.current[i] = e.nativeEvent.layout.y;
                      }}
                      onPress={() => seekToMs(line.timeMs)}
                      style={styles.lyricLineBtn}>
                      <Text style={[styles.lyricText, active && styles.lyricTextActive]}>
                        {line.text}
                      </Text>
                      {line.translation ? (
                        <Text style={[styles.lyricTrans, active && { color: Palette.cyan }]}>
                          {line.translation}
                        </Text>
                      ) : null}
                    </Pressable>
                  );
                })
              )}
            </ScrollView>
          </View>
        )}
      </View>

      <View style={styles.bottomControls}>
        {/* Quality & Quick Actions Row */}
        <View style={styles.qualityRow}>
          {QUALITIES.map((q) => {
            const active = preferredQuality === q;
            return (
              <Pressable
                key={q}
                onPress={() => void setPreferredQuality(q)}
                style={[styles.qChip, active && styles.qChipActive]}>
                <Text style={[styles.qText, active && styles.qTextActive]}>
                  {q.toUpperCase()}
                </Text>
              </Pressable>
            );
          })}
          <Pressable onPress={toggleBypass} style={[styles.qChip, !dspEnabled && styles.qChipWarn]}>
            <Text style={[styles.qText, !dspEnabled && { color: Palette.warning }]}>
              {dspEnabled ? 'A/B关' : 'A/B开'}
            </Text>
          </Pressable>
        </View>

        {/* Seek Bar */}
        <View style={styles.seekWrap}>
          <HorizontalSlider
            value={positionMs}
            min={0}
            max={Math.max(1000, durationMs)}
            step={500}
            onChange={(val) => seekToMs(val)}
          />
          <View style={styles.timeRow}>
            <Text style={styles.timeText}>{formatMs(positionMs)}</Text>
            <Text style={styles.timeText}>{formatMs(durationMs)}</Text>
          </View>
        </View>

        {/* Transport Controls */}
        <View style={styles.transportRow}>
          <Pressable hitSlop={10} onPress={cyclePlayMode} style={styles.secBtn}>
            <Ionicons name={modeMeta.icon} size={22} color={Palette.textSecondary} />
          </Pressable>

          <Pressable hitSlop={10} onPress={() => void playPrevious()}>
            <Ionicons name="play-skip-back" size={32} color={Palette.text} />
          </Pressable>

          <Pressable onPress={togglePlayPause} style={styles.mainPlayBtn}>
            <Ionicons
              name={playbackState === 'playing' ? 'pause' : 'play'}
              size={34}
              color={Palette.bg}
            />
          </Pressable>

          <Pressable hitSlop={10} onPress={() => void playNext(false)}>
            <Ionicons name="play-skip-forward" size={32} color={Palette.text} />
          </Pressable>

          <Pressable
            hitSlop={10}
            onPress={() => void toggleFavorite(currentTrack)}
            style={styles.secBtn}>
            <Ionicons
              name={isFav ? 'heart' : 'heart-outline'}
              size={24}
              color={isFav ? Palette.danger : Palette.textSecondary}
            />
          </Pressable>
        </View>

        <View style={styles.footerRow}>
          <Pressable onPress={() => setAddingTrack(currentTrack)} style={styles.footerAction}>
            <Ionicons name="add-circle-outline" size={18} color={Palette.textSecondary} />
            <Text style={styles.footerText}>歌单</Text>
          </Pressable>
          <Pressable onPress={() => setShowLyrics((v) => !v)} style={styles.footerAction}>
            <Ionicons
              name="chatbox-ellipses-outline"
              size={18}
              color={showLyrics ? Palette.accent : Palette.textSecondary}
            />
            <Text style={[styles.footerText, showLyrics && { color: Palette.accent }]}>
              {showLyrics ? '封面' : '歌词'}
            </Text>
          </Pressable>
          <Pressable onPress={() => setTimerOpen(true)} style={styles.footerAction}>
            <Ionicons
              name="timer-outline"
              size={18}
              color={sleepMinsLeft > 0 ? Palette.cyan : Palette.textSecondary}
            />
            <Text style={[styles.footerText, sleepMinsLeft > 0 && { color: Palette.cyan }]}>
              {sleepMinsLeft > 0 ? `${sleepMinsLeft}m` : '定时'}
            </Text>
          </Pressable>
          <Pressable onPress={() => setQueueOpen(true)} style={styles.footerAction}>
            <Ionicons name="list" size={18} color={Palette.textSecondary} />
            <Text style={styles.footerText}>队列({queue.length})</Text>
          </Pressable>
        </View>
      </View>

      {/* Queue Modal */}
      <Modal
        visible={queueOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setQueueOpen(false)}>
        <Pressable style={styles.sheetBackdrop} onPress={() => setQueueOpen(false)}>
          <Pressable style={styles.sheetCard} onPress={(e) => e.stopPropagation()}>
            <View style={styles.sheetHeader}>
              <View>
                <Text style={styles.sheetTitle}>播放队列 ({queue.length})</Text>
                <Text style={styles.sheetSub}>
                  {modeMeta.label}
                  {currentIndex >= 0 ? ` - 当前第 ${currentIndex + 1} 首` : ''}
                </Text>
              </View>
              <View style={styles.sheetHeaderBtns}>
                {queue.length > 0 && (
                  <Pressable onPress={handleClearQueue} style={styles.clearBtn}>
                    <Text style={styles.clearBtnText}>清空</Text>
                  </Pressable>
                )}
                <Pressable onPress={() => setQueueOpen(false)} hitSlop={8}>
                  <Ionicons name="close" size={22} color={Palette.textSecondary} />
                </Pressable>
              </View>
            </View>

            <ScrollView style={styles.queueScroll}>
              {queue.length === 0 ? (
                <Text style={styles.sheetEmpty}>队列为空</Text>
              ) : (
                queue.map((item, idx) => {
                  const active = item.id === currentTrack.id;
                  return (
                    <View key={item.id} style={[styles.queueRow, active && styles.queueRowActive]}>
                      <Pressable
                        onPress={() => {
                          void playTrack(item);
                          setQueueOpen(false);
                        }}
                        style={styles.queueInfo}>
                        <Text
                          numberOfLines={1}
                          style={[styles.queueTitle, active && { color: Palette.accent }]}>
                          {idx + 1}. {item.title}
                        </Text>
                        <Text numberOfLines={1} style={styles.queueMeta}>
                          {item.artist} [{item.source.toUpperCase()}]
                        </Text>
                      </Pressable>
                      <Pressable hitSlop={8} onPress={() => removeFromQueue(item.id)}>
                        <Ionicons name="close-circle-outline" size={19} color={Palette.textMuted} />
                      </Pressable>
                    </View>
                  );
                })
              )}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Sleep Timer Modal */}
      <Modal
        visible={timerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setTimerOpen(false)}>
        <Pressable style={styles.modalMask} onPress={() => setTimerOpen(false)}>
          <Pressable style={styles.timerCard} onPress={(e) => e.stopPropagation()}>
            <Text style={styles.sheetTitle}>睡眠定时</Text>
            <Text style={styles.sheetSub}>
              {sleepMinsLeft > 0
                ? `将在约 ${sleepMinsLeft} 分钟后自动暂停播放`
                : '到达设定时间后自动暂停播放'}
            </Text>
            <View style={styles.timerList}>
              {SLEEP_OPTIONS.map((opt) => {
                const isOffActive = opt.minutes === null && sleepMinsLeft === 0;
                return (
                  <Pressable
                    key={opt.label}
                    onPress={() => handleSelectTimer(opt.minutes)}
                    style={[styles.timerOption, isOffActive && styles.timerOptionActive]}>
                    <Text
                      style={[
                        styles.timerOptionText,
                        isOffActive && { color: Palette.accent },
                      ]}>
                      {opt.label}
                    </Text>
                    {isOffActive && <Ionicons name="checkmark" size={18} color={Palette.accent} />}
                  </Pressable>
                );
              })}
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      <AddToPlaylistModal track={addingTrack} onClose={() => setAddingTrack(null)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Palette.bg, justifyContent: 'space-between' },
  emptyContainer: {
    flex: 1,
    backgroundColor: Palette.bg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  emptyText: { color: Palette.textSecondary, fontSize: 14 },
  closeTop: { position: 'absolute', top: 56, left: 20 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 10,
    gap: 12,
  },
  topCenter: { flex: 1, alignItems: 'center', gap: 3 },
  topTitle: { color: Palette.text, fontSize: 16, fontWeight: '700' },
  artistRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  topArtist: { color: Palette.textSecondary, fontSize: 12 },
  resolvedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 99,
    backgroundColor: Palette.surface,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  resolvedDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: Palette.cyan },
  resolvedText: { color: Palette.cyan, fontSize: 10, fontWeight: '600' },
  viperBadge: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: Palette.surface,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  viperBadgeActive: {
    backgroundColor: Palette.accentDim,
    borderColor: Palette.accent,
  },
  viperBadgeText: { color: Palette.accent, fontSize: 11, fontWeight: '800' },
  errorBanner: {
    marginHorizontal: 18,
    padding: 10,
    borderRadius: 10,
    backgroundColor: 'rgba(255, 92, 122, 0.16)',
    borderWidth: 1,
    borderColor: Palette.danger,
  },
  errorText: { color: Palette.danger, fontSize: 12, textAlign: 'center' },
  stageArea: { flex: 1, justifyContent: 'center' },
  coverStage: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 },
  haloOuter: {
    padding: 14,
    borderRadius: 38,
    backgroundColor: 'rgba(34, 211, 238, 0.04)',
    borderWidth: 1,
    borderColor: 'rgba(34, 211, 238, 0.1)',
  },
  haloInner: {
    padding: 6,
    borderRadius: 29,
    backgroundColor: 'rgba(16, 234, 152, 0.05)',
    borderWidth: 1,
    borderColor: 'rgba(16, 234, 152, 0.14)',
  },
  haloPlaying: {
    backgroundColor: 'rgba(16, 234, 152, 0.1)',
    borderColor: 'rgba(16, 234, 152, 0.35)',
  },
  bigCover: {
    width: 236,
    height: 236,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  coverFallback: {
    backgroundColor: Palette.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  spectrumWrap: { width: '100%', paddingHorizontal: 28 },
  previewLyric: {
    color: Palette.accent,
    fontSize: 14,
    fontWeight: '600',
    paddingHorizontal: 28,
    textAlign: 'center',
  },
  tapHint: { color: Palette.textMuted, fontSize: 11 },
  lyricWrap: { flex: 1 },
  lyricTopHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 22,
    paddingTop: 6,
    paddingBottom: 6,
  },
  lyricHeaderHint: { color: Palette.textMuted, fontSize: 11 },
  backToCoverBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: Palette.surface,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  backToCoverText: { color: Palette.cyan, fontSize: 11, fontWeight: '600' },
  lyricScroll: { paddingHorizontal: 24, gap: 16 },
  lyricEmptyBox: { alignItems: 'center', gap: 10, paddingVertical: 60 },
  lyricEmpty: { color: Palette.textSecondary, fontSize: 14, textAlign: 'center' },
  lyricLineBtn: { alignItems: 'center', gap: 3, paddingVertical: 2 },
  lyricText: { color: Palette.textSecondary, fontSize: 15, textAlign: 'center', lineHeight: 22 },
  lyricTextActive: { color: Palette.accent, fontSize: 19, fontWeight: '700', lineHeight: 26 },
  lyricTrans: { color: Palette.textMuted, fontSize: 12, textAlign: 'center' },
  bottomControls: { paddingHorizontal: 22, paddingBottom: 16, gap: 14 },
  qualityRow: { flexDirection: 'row', justifyContent: 'center', gap: 8 },
  qChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: Palette.surface,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  qChipActive: { backgroundColor: Palette.accentDim, borderColor: Palette.accent },
  qChipWarn: { backgroundColor: 'rgba(255, 181, 71, 0.12)', borderColor: Palette.warning },
  qText: { color: Palette.textSecondary, fontSize: 11, fontWeight: '700' },
  qTextActive: { color: Palette.accent },
  seekWrap: { gap: 2 },
  timeRow: { flexDirection: 'row', justifyContent: 'space-between' },
  timeText: { color: Palette.textMuted, fontSize: 11, fontVariant: ['tabular-nums'] },
  transportRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 6,
  },
  secBtn: { padding: 8 },
  mainPlayBtn: {
    width: 66,
    height: 66,
    borderRadius: 33,
    backgroundColor: Palette.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerRow: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 6 },
  footerAction: { flexDirection: 'row', alignItems: 'center', gap: 5, padding: 6 },
  footerText: { color: Palette.textSecondary, fontSize: 12, fontWeight: '600' },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'flex-end',
  },
  sheetCard: {
    backgroundColor: Palette.surface,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 18,
    maxHeight: '68%',
    gap: 10,
    borderTopWidth: 1,
    borderColor: Palette.border,
  },
  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sheetHeaderBtns: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  clearBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: 'rgba(255, 92, 122, 0.14)',
    borderWidth: 1,
    borderColor: Palette.danger,
  },
  clearBtnText: { color: Palette.danger, fontSize: 12, fontWeight: '600' },
  sheetTitle: { color: Palette.text, fontSize: 17, fontWeight: '700' },
  sheetSub: { color: Palette.textSecondary, fontSize: 12, marginTop: 2 },
  queueScroll: { maxHeight: 360 },
  sheetEmpty: { color: Palette.textMuted, textAlign: 'center', paddingVertical: 32 },
  queueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: Palette.border,
  },
  queueRowActive: { backgroundColor: Palette.accentDim },
  queueInfo: { flex: 1, gap: 2 },
  queueTitle: { color: Palette.text, fontSize: 14, fontWeight: '600' },
  queueMeta: { color: Palette.textSecondary, fontSize: 11 },
  modalMask: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'center',
    padding: 24,
  },
  timerCard: {
    backgroundColor: Palette.surface,
    borderRadius: 18,
    padding: 18,
    gap: 10,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  timerList: { gap: 6, marginTop: 4 },
  timerOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 10,
    backgroundColor: Palette.bg,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  timerOptionActive: { backgroundColor: Palette.accentDim, borderColor: Palette.accent },
  timerOptionText: { color: Palette.text, fontSize: 14, fontWeight: '600' },
});
