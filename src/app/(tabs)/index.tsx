import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import React, { useState } from 'react';
import {
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AddToPlaylistModal } from '@/components/AddToPlaylistModal';
import { TrackRow } from '@/components/TrackRow';
import { Palette } from '@/constants/theme';
import { FAVORITES_PLAYLIST_ID } from '@/core/db/schema';
import type { TrackItem } from '@/core/types';
import { confirmAction, showNotice } from '@/core/ui/notify';
import { useDspStore } from '@/stores/useDspStore';
import { useLibraryStore } from '@/stores/useLibraryStore';
import { usePlayerStore } from '@/stores/usePlayerStore';

export default function LibraryHomeScreen() {
  const playlists = useLibraryStore((s) => s.playlists);
  const recentHistory = useLibraryStore((s) => s.recentHistory);
  const localTracks = useLibraryStore((s) => s.localTracks);
  const navidromeConfig = useLibraryStore((s) => s.navidromeConfig);
  const createPlaylist = useLibraryStore((s) => s.createPlaylist);
  const clearHistory = useLibraryStore((s) => s.clearHistory);
  const importLocalAudioFiles = useLibraryStore((s) => s.importLocalAudioFiles);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const dspEnabled = useDspStore((s) => s.config.enabled && !s.bypassed);
  const activePresetId = useDspStore((s) => s.activePresetId);
  const presets = useDspStore((s) => s.presets);
  const currentRoute = useDspStore((s) => s.currentRoute);

  const [createVisible, setCreateVisible] = useState(false);
  const [newPlName, setNewPlName] = useState('');
  const [directUrlVisible, setDirectUrlVisible] = useState(false);
  const [directTitle, setDirectTitle] = useState('');
  const [directArtist, setDirectArtist] = useState('');
  const [directUrl, setDirectUrl] = useState('');
  const [addingTrack, setAddingTrack] = useState<TrackItem | null>(null);

  const favPlaylist = playlists.find((p) => p.id === FAVORITES_PLAYLIST_ID);
  const userPlaylists = playlists.filter((p) => p.id !== FAVORITES_PLAYLIST_ID);
  const activePreset = presets.find((p) => p.id === activePresetId);
  const navReady = navidromeConfig.enabled && Boolean(navidromeConfig.serverUrl.trim());

  const handleCreatePlaylist = async () => {
    const trimmed = newPlName.trim();
    if (!trimmed) return;
    await createPlaylist(trimmed);
    setNewPlName('');
    setCreateVisible(false);
  };

  const handleImportLocal = async () => {
    try {
      const imported = await importLocalAudioFiles();
      if (imported.length > 0) {
        showNotice('导入成功', `已导入 ${imported.length} 首本地音频，正在播放第一首`);
        await playTrack(imported[0], imported);
      }
    } catch (err) {
      showNotice('导入失败', err instanceof Error ? err.message : String(err));
    }
  };

  const handlePlayDirectUrl = async () => {
    const url = directUrl.trim();
    if (!url) return;
    const track: TrackItem = {
      id: `direct:${Date.now()}`,
      source: 'direct',
      sourceId: url,
      title: directTitle.trim() || '直链音频试听',
      artist: directArtist.trim() || '外部直链',
      album: '直链播放',
      durationMs: 0,
      directUrl: url,
    };
    setDirectUrlVisible(false);
    setDirectTitle('');
    setDirectArtist('');
    setDirectUrl('');
    await playTrack(track);
  };

  const handleClearHistory = () => {
    confirmAction('清空播放历史', '确定清空最近播放记录吗？', () => clearHistory(), '清空');
  };

  return (
    <SafeAreaView edges={['top']} style={styles.container}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={styles.brand}>ViPER MUSIC</Text>
            <Text numberOfLines={1} style={styles.subBrand}>
              {currentRoute.deviceName} | {Math.round(currentRoute.sampleRate / 1000)}kHz
              {navReady ? ` | ${navidromeConfig.name || 'Navidrome'} 已启用` : ''}
            </Text>
          </View>

          <Pressable onPress={() => router.push('/(tabs)/dsp')} style={styles.dspChip}>
            <View
              style={[
                styles.dot,
                { backgroundColor: dspEnabled ? Palette.accent : Palette.textMuted },
              ]}
            />
            <Text numberOfLines={1} style={styles.dspChipText}>
              {dspEnabled ? (activePreset?.name ?? '自定义调音') : '音效旁路'}
            </Text>
          </Pressable>
        </View>

        <View style={styles.quickGrid}>
          <Pressable
            onPress={() => router.push(`/playlist/${FAVORITES_PLAYLIST_ID}`)}
            style={[styles.favCard, styles.quickCard]}>
            <View style={styles.quickIconWrap}>
              <Ionicons name="heart" size={20} color={Palette.danger} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.quickTitle}>我喜欢</Text>
              <Text style={styles.quickSub}>{favPlaylist?.trackCount ?? 0} 首收藏</Text>
            </View>
          </Pressable>

          <Pressable
            onPress={() => router.push('/playlist/local')}
            style={[styles.localCard, styles.quickCard]}>
            <View style={styles.quickIconWrap}>
              <Ionicons name="disc" size={20} color={Palette.cyan} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.quickTitle}>本地音乐</Text>
              <Text style={styles.quickSub}>{localTracks.length} 首无损/本地</Text>
            </View>
          </Pressable>

          <Pressable onPress={() => void handleImportLocal()} style={styles.quickCard}>
            <View style={styles.quickIconWrap}>
              <Ionicons name="folder-open" size={20} color={Palette.warning} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.quickTitle}>导入本地</Text>
              <Text style={styles.quickSub}>FLAC / MP3 / M4A</Text>
            </View>
          </Pressable>

          <Pressable onPress={() => setDirectUrlVisible(true)} style={styles.quickCard}>
            <View style={styles.quickIconWrap}>
              <Ionicons name="link" size={20} color={Palette.accent} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.quickTitle}>直链播放</Text>
              <Text style={styles.quickSub}>粘贴 URL 试听</Text>
            </View>
          </Pressable>
        </View>

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>自建歌单 ({userPlaylists.length})</Text>
          <Pressable onPress={() => setCreateVisible(true)} style={styles.addBtn}>
            <Ionicons name="add" size={18} color={Palette.bg} />
            <Text style={styles.addBtnText}>新建歌单</Text>
          </Pressable>
        </View>

        {userPlaylists.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyText}>还没有自建歌单，点右上角创建一个吧</Text>
          </View>
        ) : (
          <View style={styles.playlistGrid}>
            {userPlaylists.map((pl) => (
              <Pressable
                key={pl.id}
                onPress={() => router.push(`/playlist/${pl.id}`)}
                style={styles.plCard}>
                {pl.coverUrl ? (
                  <Image source={{ uri: pl.coverUrl }} style={styles.plCover} />
                ) : (
                  <View style={styles.plIcon}>
                    <Ionicons name="musical-notes" size={22} color={Palette.accent} />
                  </View>
                )}
                <Text numberOfLines={1} style={styles.plName}>
                  {pl.name}
                </Text>
                <Text style={styles.plCount}>{pl.trackCount} 首歌曲</Text>
              </Pressable>
            ))}
          </View>
        )}

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>最近播放 ({recentHistory.length})</Text>
          {recentHistory.length > 0 && (
            <View style={styles.historyActions}>
              <Pressable
                onPress={() => void playTrack(recentHistory[0], recentHistory)}
                style={styles.miniPlayAll}>
                <Ionicons name="play" size={13} color={Palette.accent} />
                <Text style={styles.miniPlayAllText}>播放全部</Text>
              </Pressable>
              <Pressable onPress={handleClearHistory} hitSlop={8}>
                <Text style={styles.clearText}>清空</Text>
              </Pressable>
            </View>
          )}
        </View>

        {recentHistory.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyText}>
              去「搜索」页配好音源、连接 Navidrome 或点「导入本地」开始听歌吧
            </Text>
          </View>
        ) : (
          recentHistory.map((track, idx) => (
            <TrackRow
              key={track.id}
              track={track}
              index={idx}
              onPress={() => void playTrack(track, recentHistory)}
              onAddToPlaylist={() => setAddingTrack(track)}
            />
          ))
        )}
      </ScrollView>

      <Modal
        visible={createVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setCreateVisible(false)}>
        <View style={styles.modalMask}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>新建歌单</Text>
            <TextInput
              value={newPlName}
              onChangeText={setNewPlName}
              placeholder="输入歌单名称"
              placeholderTextColor={Palette.textMuted}
              style={styles.input}
              autoFocus
            />
            <View style={styles.modalActions}>
              <Pressable onPress={() => setCreateVisible(false)} style={styles.cancelBtn}>
                <Text style={styles.cancelText}>取消</Text>
              </Pressable>
              <Pressable onPress={() => void handleCreatePlaylist()} style={styles.confirmBtn}>
                <Text style={styles.confirmText}>创建</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={directUrlVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setDirectUrlVisible(false)}>
        <View style={styles.modalMask}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>播放远程音频直链</Text>
            <TextInput
              value={directUrl}
              onChangeText={setDirectUrl}
              placeholder="https://example.com/song.flac"
              placeholderTextColor={Palette.textMuted}
              autoCapitalize="none"
              style={styles.input}
            />
            <TextInput
              value={directTitle}
              onChangeText={setDirectTitle}
              placeholder="歌名（可选）"
              placeholderTextColor={Palette.textMuted}
              style={styles.input}
            />
            <TextInput
              value={directArtist}
              onChangeText={setDirectArtist}
              placeholder="歌手（可选）"
              placeholderTextColor={Palette.textMuted}
              style={styles.input}
            />
            <View style={styles.modalActions}>
              <Pressable onPress={() => setDirectUrlVisible(false)} style={styles.cancelBtn}>
                <Text style={styles.cancelText}>取消</Text>
              </Pressable>
              <Pressable onPress={() => void handlePlayDirectUrl()} style={styles.confirmBtn}>
                <Text style={styles.confirmText}>立即播放</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <AddToPlaylistModal track={addingTrack} onClose={() => setAddingTrack(null)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Palette.bg },
  scrollContent: { padding: 16, gap: 16, paddingBottom: 32 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  brand: { color: Palette.text, fontSize: 22, fontWeight: '800', letterSpacing: 1 },
  subBrand: { color: Palette.textSecondary, fontSize: 12, marginTop: 2 },
  dspChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: 160,
    backgroundColor: Palette.surface,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  dspChipText: { color: Palette.text, fontSize: 12, fontWeight: '600' },
  quickGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  quickCard: {
    width: '48%',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Palette.surface,
    borderRadius: 14,
    padding: 12,
    gap: 10,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  quickIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: Palette.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  favCard: { borderColor: 'rgba(255, 92, 122, 0.35)' },
  localCard: { borderColor: 'rgba(34, 211, 238, 0.3)' },
  quickTitle: { color: Palette.text, fontSize: 14, fontWeight: '700' },
  quickSub: { color: Palette.textSecondary, fontSize: 11, marginTop: 1 },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 4,
  },
  sectionTitle: { color: Palette.text, fontSize: 16, fontWeight: '700' },
  historyActions: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  miniPlayAll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: Palette.accentDim,
    borderWidth: 1,
    borderColor: Palette.accent,
  },
  miniPlayAllText: { color: Palette.accent, fontSize: 12, fontWeight: '600' },
  clearText: { color: Palette.textSecondary, fontSize: 12 },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: Palette.accent,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
  },
  addBtnText: { color: Palette.bg, fontSize: 12, fontWeight: '700' },
  playlistGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  plCard: {
    width: '48%',
    backgroundColor: Palette.surface,
    borderRadius: 14,
    padding: 12,
    gap: 6,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  plCover: {
    width: 42,
    height: 42,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  plIcon: {
    width: 42,
    height: 42,
    borderRadius: 10,
    backgroundColor: Palette.accentDim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  plName: { color: Palette.text, fontSize: 14, fontWeight: '700' },
  plCount: { color: Palette.textSecondary, fontSize: 12 },
  emptyBox: {
    padding: 20,
    borderRadius: 14,
    backgroundColor: Palette.surface,
    borderWidth: 1,
    borderColor: Palette.border,
    alignItems: 'center',
  },
  emptyText: { color: Palette.textSecondary, fontSize: 13, textAlign: 'center', lineHeight: 20 },
  modalMask: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    backgroundColor: Palette.surface,
    borderRadius: 16,
    padding: 18,
    gap: 12,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  modalTitle: { color: Palette.text, fontSize: 17, fontWeight: '700' },
  input: {
    backgroundColor: Palette.bg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Palette.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: Palette.text,
    fontSize: 14,
  },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 4 },
  cancelBtn: { paddingHorizontal: 14, paddingVertical: 8 },
  cancelText: { color: Palette.textSecondary, fontSize: 14 },
  confirmBtn: {
    backgroundColor: Palette.accent,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
  },
  confirmText: { color: Palette.bg, fontWeight: '700', fontSize: 14 },
});
