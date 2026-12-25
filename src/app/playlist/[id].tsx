import { Ionicons } from '@expo/vector-icons';
import { FlashList } from '@shopify/flash-list';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { AddToPlaylistModal } from '@/components/AddToPlaylistModal';
import { TrackRow } from '@/components/TrackRow';
import { Palette } from '@/constants/theme';
import { getPlaylistTracks } from '@/core/db/repository';
import { FAVORITES_PLAYLIST_ID } from '@/core/db/schema';
import type { TrackItem } from '@/core/types';
import { confirmAction, showNotice } from '@/core/ui/notify';
import { useLibraryStore } from '@/stores/useLibraryStore';
import { usePlayerStore } from '@/stores/usePlayerStore';

type SortKey = 'default' | 'title' | 'artist' | 'duration';

const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  { key: 'default', label: '默认' },
  { key: 'title', label: '歌名' },
  { key: 'artist', label: '歌手' },
  { key: 'duration', label: '时长' },
];

function formatTotalDuration(totalMs: number): string {
  const totalSec = Math.max(0, Math.floor(totalMs / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) {
    return `${h}小时${m}分`;
  }
  return `${m}分${String(s).padStart(2, '0')}秒`;
}

export default function PlaylistDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useSQLiteContext();
  const playlists = useLibraryStore((s) => s.playlists);
  const localTracks = useLibraryStore((s) => s.localTracks);
  const removeTrackFromPlaylist = useLibraryStore((s) => s.removeTrackFromPlaylist);
  const deleteLocalTrack = useLibraryStore((s) => s.deleteLocalTrack);
  const importLocalAudioFiles = useLibraryStore((s) => s.importLocalAudioFiles);
  const renamePlaylist = useLibraryStore((s) => s.renamePlaylist);
  const deletePlaylist = useLibraryStore((s) => s.deletePlaylist);
  const playTrack = usePlayerStore((s) => s.playTrack);

  const isLocal = id === 'local';
  const isFavorite = id === FAVORITES_PLAYLIST_ID;
  const isCustom = Boolean(id && !isLocal && !isFavorite);

  const [playlistTracks, setPlaylistTracks] = useState<TrackItem[]>([]);
  const [filter, setFilter] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('default');
  const [addingTrack, setAddingTrack] = useState<TrackItem | null>(null);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameText, setRenameText] = useState('');

  const playlist = playlists.find((p) => p.id === id);
  const displayTitle = isLocal ? '本地音乐' : (playlist?.name ?? '歌单详情');
  const sourceTracks = isLocal ? localTracks : playlistTracks;

  const reloadTracks = useCallback(async () => {
    if (!id || isLocal) return;
    const rows = await getPlaylistTracks(db, id);
    setPlaylistTracks(rows);
  }, [db, id, isLocal]);

  useEffect(() => {
    if (!id || isLocal) return;
    let active = true;
    void getPlaylistTracks(db, id).then((rows) => {
      if (active) setPlaylistTracks(rows);
    });
    return () => {
      active = false;
    };
  }, [db, id, isLocal, playlists]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const base = q
      ? sourceTracks.filter(
          (t) =>
            t.title.toLowerCase().includes(q) ||
            t.artist.toLowerCase().includes(q) ||
            (t.album ?? '').toLowerCase().includes(q)
        )
      : [...sourceTracks];

    if (sortKey === 'title') {
      base.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
    } else if (sortKey === 'artist') {
      base.sort((a, b) => a.artist.localeCompare(b.artist, 'zh-CN'));
    } else if (sortKey === 'duration') {
      base.sort((a, b) => (b.durationMs || 0) - (a.durationMs || 0));
    }
    return base;
  }, [filter, sortKey, sourceTracks]);

  const totalDurationMs = useMemo(
    () => filtered.reduce((acc, t) => acc + (t.durationMs || 0), 0),
    [filtered]
  );

  const handleDeletePlaylist = () => {
    if (!id || !isCustom) return;
    confirmAction(
      '删除歌单',
      `确定删除「${playlist?.name ?? ''}」吗？`,
      async () => {
        await deletePlaylist(id);
        router.back();
      },
      '删除'
    );
  };

  const handleOpenRename = () => {
    if (!playlist) return;
    setRenameText(playlist.name);
    setRenameOpen(true);
  };

  const handleConfirmRename = async () => {
    if (!id || !isCustom) return;
    const trimmed = renameText.trim();
    if (!trimmed) return;
    await renamePlaylist(id, trimmed);
    setRenameOpen(false);
  };

  const handleImportLocal = async () => {
    try {
      const imported = await importLocalAudioFiles();
      if (imported.length > 0) {
        showNotice('导入成功', `已导入 ${imported.length} 首本地音频`);
      }
    } catch (err) {
      showNotice('导入失败', err instanceof Error ? err.message : String(err));
    }
  };

  const handleShufflePlay = () => {
    if (filtered.length === 0) return;
    const shuffled = [...filtered];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    void playTrack(shuffled[0], shuffled);
  };

  const handleRemoveItem = (track: TrackItem) => {
    if (isLocal) {
      confirmAction(
        '删除本地记录',
        `确定从本地曲库移除「${track.title}」吗？`,
        () => deleteLocalTrack(track.id),
        '移除'
      );
      return;
    }
    if (!id) return;
    void removeTrackFromPlaylist(id, track.id).then(reloadTracks);
  };

  return (
    <View style={styles.container}>
      <Stack.Screen
        options={{
          title: displayTitle,
          headerRight: isCustom
            ? () => (
                <View style={styles.headerActions}>
                  <Pressable onPress={handleOpenRename} hitSlop={8}>
                    <Ionicons name="create-outline" size={20} color={Palette.textSecondary} />
                  </Pressable>
                  <Pressable onPress={handleDeletePlaylist} hitSlop={8}>
                    <Ionicons name="trash-outline" size={20} color={Palette.danger} />
                  </Pressable>
                </View>
              )
            : isLocal
              ? () => (
                  <Pressable onPress={() => void handleImportLocal()} hitSlop={8}>
                    <Ionicons name="add-circle-outline" size={22} color={Palette.accent} />
                  </Pressable>
                )
              : undefined,
        }}
      />

      <View style={styles.hero}>
        <View style={styles.heroTop}>
          {playlist?.coverUrl && !isLocal ? (
            <Image source={{ uri: playlist.coverUrl }} style={styles.coverBox} />
          ) : (
            <View style={styles.coverBox}>
              <Ionicons
                name={isFavorite ? 'heart' : isLocal ? 'disc' : 'musical-notes'}
                size={30}
                color={isFavorite ? Palette.danger : isLocal ? Palette.cyan : Palette.accent}
              />
            </View>
          )}
          <View style={{ flex: 1, gap: 4 }}>
            <Text numberOfLines={1} style={styles.plName}>
              {displayTitle}
            </Text>
            <Text style={styles.plMeta}>
              {filtered.length} 首歌曲
              {totalDurationMs > 0 ? ` | 总时长 ${formatTotalDuration(totalDurationMs)}` : ''}
            </Text>
          </View>
        </View>

        {filtered.length > 0 && (
          <View style={styles.actionBar}>
            <Pressable
              onPress={() => void playTrack(filtered[0], filtered)}
              style={styles.playAllBtn}>
              <Ionicons name="play" size={16} color={Palette.bg} />
              <Text style={styles.playAllText}>播放全部</Text>
            </Pressable>
            <Pressable onPress={handleShufflePlay} style={styles.shuffleBtn}>
              <Ionicons name="shuffle" size={16} color={Palette.cyan} />
              <Text style={styles.shuffleText}>随机播放</Text>
            </Pressable>
          </View>
        )}

        <TextInput
          value={filter}
          onChangeText={setFilter}
          placeholder="筛选歌名、歌手或专辑..."
          placeholderTextColor={Palette.textMuted}
          style={styles.filterInput}
        />

        <View style={styles.sortRow}>
          <Text style={styles.sortLabel}>排序:</Text>
          {SORT_OPTIONS.map((opt) => {
            const active = sortKey === opt.key;
            return (
              <Pressable
                key={opt.key}
                onPress={() => setSortKey(opt.key)}
                style={[styles.sortChip, active && styles.sortChipActive]}>
                <Text style={[styles.sortChipText, active && styles.sortChipTextActive]}>
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {filtered.length === 0 ? (
        <View style={styles.empty}>
          <Ionicons
            name={isLocal ? 'folder-open-outline' : 'musical-notes-outline'}
            size={38}
            color={Palette.textMuted}
          />
          <Text style={styles.emptyText}>
            {filter.trim()
              ? '没有匹配的曲目'
              : isLocal
                ? '还没有导入本地音频文件'
                : '歌单暂无曲目'}
          </Text>
          {!filter.trim() && (
            <Pressable
              onPress={() => {
                if (isLocal) {
                  void handleImportLocal();
                } else {
                  router.push('/(tabs)/search');
                }
              }}
              style={styles.emptyCta}>
              <Text style={styles.emptyCtaText}>
                {isLocal ? '导入本地音频' : '去搜索歌曲'}
              </Text>
            </Pressable>
          )}
        </View>
      ) : (
        <FlashList
          data={filtered}
          keyExtractor={(item) => item.id}
          renderItem={({ item, index }) => (
            <TrackRow
              track={item}
              index={index}
              onPress={() => void playTrack(item, filtered)}
              onAddToPlaylist={() => setAddingTrack(item)}
              onRemove={() => handleRemoveItem(item)}
            />
          )}
          contentContainerStyle={{ paddingBottom: 24 }}
        />
      )}

      <Modal
        visible={renameOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setRenameOpen(false)}>
        <View style={styles.modalMask}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>重命名歌单</Text>
            <TextInput
              value={renameText}
              onChangeText={setRenameText}
              placeholder="输入新名称"
              placeholderTextColor={Palette.textMuted}
              style={styles.modalInput}
              autoFocus
            />
            <View style={styles.modalActions}>
              <Pressable onPress={() => setRenameOpen(false)} style={styles.cancelBtn}>
                <Text style={styles.cancelText}>取消</Text>
              </Pressable>
              <Pressable onPress={() => void handleConfirmRename()} style={styles.confirmBtn}>
                <Text style={styles.confirmText}>保存</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <AddToPlaylistModal track={addingTrack} onClose={() => setAddingTrack(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Palette.bg },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  hero: {
    padding: 16,
    gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: Palette.border,
  },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  coverBox: {
    width: 60,
    height: 60,
    borderRadius: 14,
    backgroundColor: Palette.surface,
    borderWidth: 1,
    borderColor: Palette.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  plName: { color: Palette.text, fontSize: 18, fontWeight: '800' },
  plMeta: { color: Palette.textSecondary, fontSize: 12 },
  actionBar: { flexDirection: 'row', gap: 10 },
  playAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Palette.accent,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 99,
  },
  playAllText: { color: Palette.bg, fontSize: 13, fontWeight: '700' },
  shuffleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Palette.surface,
    borderWidth: 1,
    borderColor: Palette.border,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 99,
  },
  shuffleText: { color: Palette.cyan, fontSize: 13, fontWeight: '600' },
  filterInput: {
    backgroundColor: Palette.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Palette.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: Palette.text,
    fontSize: 13,
  },
  sortRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sortLabel: { color: Palette.textMuted, fontSize: 11, marginRight: 2 },
  sortChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: Palette.surface,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  sortChipActive: { backgroundColor: Palette.accentDim, borderColor: Palette.accent },
  sortChipText: { color: Palette.textSecondary, fontSize: 11, fontWeight: '600' },
  sortChipTextActive: { color: Palette.accent },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  emptyText: { color: Palette.textSecondary, fontSize: 14 },
  emptyCta: {
    backgroundColor: Palette.accent,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 99,
  },
  emptyCtaText: { color: Palette.bg, fontSize: 13, fontWeight: '700' },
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
  modalInput: {
    backgroundColor: Palette.bg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Palette.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: Palette.text,
    fontSize: 14,
  },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10 },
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
