import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { Palette } from '@/constants/theme';
import type { TrackItem } from '@/core/types';
import { useLibraryStore } from '@/stores/useLibraryStore';
import { usePlayerStore } from '@/stores/usePlayerStore';

interface TrackRowProps {
  track: TrackItem;
  index?: number;
  onPress: () => void;
  onAddToPlaylist?: () => void;
  onRemove?: () => void;
}

export function TrackRow({
  track,
  index,
  onPress,
  onAddToPlaylist,
  onRemove,
}: TrackRowProps) {
  const currentId = usePlayerStore((s) => s.currentTrack?.id);
  const isPlaying = currentId === track.id;
  const favoriteIds = useLibraryStore((s) => s.favoriteIds);
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);
  const isFav = favoriteIds.has(track.id);

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        isPlaying && styles.activeRow,
        pressed && styles.pressed,
      ]}>
      {typeof index === 'number' && (
        <Text style={[styles.index, isPlaying && styles.activeText]}>{index + 1}</Text>
      )}
      {track.coverUrl ? (
        <Image source={{ uri: track.coverUrl }} style={styles.cover} />
      ) : (
        <View style={[styles.cover, styles.coverPlaceholder]}>
          <Ionicons
            name="musical-note"
            size={18}
            color={isPlaying ? Palette.accent : Palette.textMuted}
          />
        </View>
      )}

      <View style={styles.info}>
        <Text numberOfLines={1} style={[styles.title, isPlaying && styles.activeText]}>
          {track.title}
        </Text>
        <View style={styles.subRow}>
          <View style={styles.badge}>
            <Text style={styles.badgeText}>
              {track.source.toUpperCase()}
              {track.alternateCandidates && track.alternateCandidates.length > 0
                ? `+${track.alternateCandidates.length}`
                : ''}
            </Text>
          </View>
          <Text numberOfLines={1} style={styles.artist}>
            {track.artist}
            {track.album ? ` · ${track.album}` : ''}
          </Text>
        </View>
      </View>

      <Pressable
        hitSlop={10}
        onPress={() => void toggleFavorite(track)}
        style={styles.iconBtn}>
        <Ionicons
          name={isFav ? 'heart' : 'heart-outline'}
          size={20}
          color={isFav ? Palette.danger : Palette.textSecondary}
        />
      </Pressable>

      {onAddToPlaylist && (
        <Pressable hitSlop={10} onPress={onAddToPlaylist} style={styles.iconBtn}>
          <Ionicons name="add-circle-outline" size={21} color={Palette.textSecondary} />
        </Pressable>
      )}

      {onRemove && (
        <Pressable hitSlop={10} onPress={onRemove} style={styles.iconBtn}>
          <Ionicons name="trash-outline" size={18} color={Palette.textMuted} />
        </Pressable>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 14,
    gap: 12,
    borderRadius: 12,
  },
  activeRow: {
    backgroundColor: Palette.accentDim,
  },
  pressed: { opacity: 0.72 },
  index: {
    width: 24,
    textAlign: 'center',
    color: Palette.textMuted,
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  cover: {
    width: 44,
    height: 44,
    borderRadius: 8,
  },
  coverPlaceholder: {
    backgroundColor: Palette.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  info: { flex: 1, gap: 3 },
  title: { color: Palette.text, fontSize: 15, fontWeight: '600' },
  activeText: { color: Palette.accent },
  subRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  badge: {
    backgroundColor: Palette.surfaceElevated,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  badgeText: { color: Palette.cyan, fontSize: 9, fontWeight: '700' },
  artist: { color: Palette.textSecondary, fontSize: 12, flex: 1 },
  iconBtn: { padding: 4 },
});
