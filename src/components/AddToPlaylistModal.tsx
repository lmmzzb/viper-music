import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { Palette } from '@/constants/theme';
import type { TrackItem } from '@/core/types';
import { useLibraryStore } from '@/stores/useLibraryStore';

interface Props {
  track: TrackItem | null;
  onClose: () => void;
}

export function AddToPlaylistModal({ track, onClose }: Props) {
  const playlists = useLibraryStore((s) => s.playlists);
  const addTrackToPlaylist = useLibraryStore((s) => s.addTrackToPlaylist);
  const createPlaylist = useLibraryStore((s) => s.createPlaylist);
  const [newName, setNewName] = useState('');

  if (!track) return null;

  const handleSelect = async (playlistId: string) => {
    await addTrackToPlaylist(playlistId, track);
    onClose();
  };

  const handleCreateAndAdd = async () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    const pl = await createPlaylist(trimmed);
    await addTrackToPlaylist(pl.id, track);
    setNewName('');
    onClose();
  };

  return (
    <Modal visible={Boolean(track)} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation()}>
          <View style={styles.header}>
            <Text style={styles.title}>添加到歌单</Text>
            <Pressable onPress={onClose}>
              <Ionicons name="close" size={22} color={Palette.textSecondary} />
            </Pressable>
          </View>
          <Text numberOfLines={1} style={styles.trackSub}>
            {track.title} · {track.artist}
          </Text>

          <View style={styles.createRow}>
            <TextInput
              value={newName}
              onChangeText={setNewName}
              placeholder="新建歌单名称..."
              placeholderTextColor={Palette.textMuted}
              style={styles.input}
            />
            <Pressable onPress={() => void handleCreateAndAdd()} style={styles.createBtn}>
              <Text style={styles.createBtnText}>新建并添加</Text>
            </Pressable>
          </View>

          <ScrollView style={styles.list}>
            {playlists.map((pl) => (
              <Pressable
                key={pl.id}
                onPress={() => void handleSelect(pl.id)}
                style={styles.plRow}>
                <Ionicons
                  name={pl.isSystemFavorite ? 'heart' : 'musical-notes'}
                  size={20}
                  color={pl.isSystemFavorite ? Palette.danger : Palette.accent}
                />
                <View style={styles.plMeta}>
                  <Text style={styles.plName}>{pl.name}</Text>
                  <Text style={styles.plCount}>{pl.trackCount} 首</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={Palette.textMuted} />
              </Pressable>
            ))}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: Palette.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    maxHeight: '72%',
    gap: 12,
    borderTopWidth: 1,
    borderColor: Palette.border,
  },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { color: Palette.text, fontSize: 17, fontWeight: '700' },
  trackSub: { color: Palette.textSecondary, fontSize: 13 },
  createRow: { flexDirection: 'row', gap: 8 },
  input: {
    flex: 1,
    backgroundColor: Palette.bg,
    borderWidth: 1,
    borderColor: Palette.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: Palette.text,
    fontSize: 14,
  },
  createBtn: {
    backgroundColor: Palette.accent,
    borderRadius: 10,
    paddingHorizontal: 14,
    justifyContent: 'center',
  },
  createBtnText: { color: Palette.bg, fontWeight: '700', fontSize: 13 },
  list: { maxHeight: 300 },
  plRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: Palette.border,
  },
  plMeta: { flex: 1 },
  plName: { color: Palette.text, fontSize: 15, fontWeight: '600' },
  plCount: { color: Palette.textSecondary, fontSize: 12 },
});
