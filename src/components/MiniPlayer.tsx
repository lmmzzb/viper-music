import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { Palette } from '@/constants/theme';
import { useLibraryStore } from '@/stores/useLibraryStore';
import { usePlayerStore } from '@/stores/usePlayerStore';

export function MiniPlayer() {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const playbackState = usePlayerStore((s) => s.playbackState);
  const positionMs = usePlayerStore((s) => s.positionMs);
  const durationMs = usePlayerStore((s) => s.durationMs);
  const resolvingTrackTitle = usePlayerStore((s) => s.resolvingTrackTitle);
  const errorMessage = usePlayerStore((s) => s.errorMessage);
  const togglePlayPause = usePlayerStore((s) => s.togglePlayPause);
  const playNext = usePlayerStore((s) => s.playNext);
  const clearError = usePlayerStore((s) => s.clearError);
  const favoriteIds = useLibraryStore((s) => s.favoriteIds);
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);

  if (!currentTrack) return null;

  const progress = durationMs > 0 ? Math.min(1, positionMs / durationMs) : 0;
  const isFav = favoriteIds.has(currentTrack.id);

  return (
    <Pressable onPress={() => router.push('/player')} style={styles.container}>
      <View style={styles.progressTrack}>
        <View style={[styles.progressFill, { width: `${progress * 100}%` }]} />
      </View>

      <View style={styles.content}>
        {currentTrack.coverUrl ? (
          <Image source={{ uri: currentTrack.coverUrl }} style={styles.artwork} />
        ) : (
          <View style={[styles.artwork, styles.artworkPlaceholder]}>
            <Ionicons name="disc" size={20} color={Palette.accent} />
          </View>
        )}

        <View style={styles.meta}>
          <Text numberOfLines={1} style={styles.title}>
            {currentTrack.title}
          </Text>
          {resolvingTrackTitle ? (
            <Text numberOfLines={1} style={[styles.artist, { color: Palette.cyan }]}>
              正在解析: {resolvingTrackTitle}...
            </Text>
          ) : errorMessage ? (
            <Pressable
              onPress={(e) => {
                e.stopPropagation();
                clearError();
              }}>
              <Text numberOfLines={1} style={[styles.artist, { color: Palette.danger }]}>
                {errorMessage}
              </Text>
            </Pressable>
          ) : (
            <Text numberOfLines={1} style={styles.artist}>
              {playbackState === 'loading' ? '正在加载缓冲...' : currentTrack.artist}
            </Text>
          )}
        </View>

        <Pressable
          hitSlop={10}
          onPress={(e) => {
            e.stopPropagation();
            void toggleFavorite(currentTrack);
          }}
          style={styles.btn}>
          <Ionicons
            name={isFav ? 'heart' : 'heart-outline'}
            size={20}
            color={isFav ? Palette.danger : Palette.textSecondary}
          />
        </Pressable>

        <Pressable
          hitSlop={10}
          onPress={(e) => {
            e.stopPropagation();
            togglePlayPause();
          }}
          style={styles.playBtn}>
          <Ionicons
            name={playbackState === 'playing' ? 'pause' : 'play'}
            size={20}
            color={Palette.bg}
          />
        </Pressable>

        <Pressable
          hitSlop={10}
          onPress={(e) => {
            e.stopPropagation();
            void playNext(false);
          }}
          style={styles.btn}>
          <Ionicons name="play-skip-forward" size={20} color={Palette.text} />
        </Pressable>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    marginHorizontal: 10,
    marginBottom: 8,
    borderRadius: 14,
    backgroundColor: Palette.surfaceElevated,
    borderWidth: 1,
    borderColor: Palette.border,
    overflow: 'hidden',
  },
  progressTrack: {
    height: 2,
    backgroundColor: Palette.border,
  },
  progressFill: {
    height: 2,
    backgroundColor: Palette.accent,
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 10,
  },
  artwork: {
    width: 40,
    height: 40,
    borderRadius: 8,
  },
  artworkPlaceholder: {
    backgroundColor: Palette.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  meta: { flex: 1, gap: 2 },
  title: { color: Palette.text, fontSize: 14, fontWeight: '600' },
  artist: { color: Palette.textSecondary, fontSize: 12 },
  btn: { padding: 6 },
  playBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: Palette.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
