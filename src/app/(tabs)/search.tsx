import { Ionicons } from '@expo/vector-icons';
import { FlashList } from '@shopify/flash-list';
import React, { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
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
import { searchTracks } from '@/core/source/sourceEngine';
import type { TrackItem } from '@/core/types';
import { useLibraryStore } from '@/stores/useLibraryStore';
import { usePlayerStore } from '@/stores/usePlayerStore';

export default function SearchScreen() {
  const customSources = useLibraryStore((s) => s.customSources);
  const backendConfig = useLibraryStore((s) => s.backendConfig);
  const navidromeConfig = useLibraryStore((s) => s.navidromeConfig);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const playbackError = usePlayerStore((s) => s.errorMessage);
  const clearError = usePlayerStore((s) => s.clearError);

  const [query, setQuery] = useState('');
  const [selectedSource, setSelectedSource] = useState<string>('all');
  const [loading, setLoading] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [results, setResults] = useState<TrackItem[]>([]);
  const [addingTrack, setAddingTrack] = useState<TrackItem | null>(null);
  const searchSeqRef = useRef(0);

  const availableSourceTabs = useMemo(() => {
    const tabs: { key: string; label: string }[] = [
      { key: 'all', label: '聚合 (自动切源)' },
      { key: 'itunes', label: 'Apple 试听 (稳定)' },
      { key: 'audius', label: 'Audius 开放库 (整首)' },
    ];
    for (const s of customSources) {
      if (!s.enabled) continue;
      try {
        const parsed = JSON.parse(s.sourcesJson) as {
          sources?: Record<string, { name?: string }>;
        };
        for (const [key, meta] of Object.entries(parsed.sources ?? {})) {
          if (!tabs.some((t) => t.key === key)) {
            tabs.push({ key, label: meta.name || key.toUpperCase() });
          }
        }
      } catch {
        // ignore
      }
    }
    if (navidromeConfig.enabled && navidromeConfig.serverUrl.trim()) {
      tabs.push({
        key: 'navidrome',
        label: navidromeConfig.name || 'Navidrome 曲库',
      });
    }
    if (backendConfig.enabled && !tabs.some((t) => t.key === 'backend')) {
      tabs.push({ key: 'backend', label: backendConfig.name || '自建后端' });
    }
    if (!tabs.some((t) => t.key === 'wy')) {
      tabs.push(
        { key: 'wy', label: '网易云 (WY)' },
        { key: 'kw', label: '酷我 (KW)' },
        { key: 'tx', label: 'QQ (TX)' },
        { key: 'kg', label: '酷狗 (KG)' }
      );
    }
    return tabs;
  }, [
    backendConfig.enabled,
    backendConfig.name,
    customSources,
    navidromeConfig.enabled,
    navidromeConfig.name,
    navidromeConfig.serverUrl,
  ]);

  const handleSearch = async (sourceOverride?: string) => {
    const q = query.trim();
    if (!q) return;
    const activeSource = sourceOverride ?? selectedSource;
    const seq = ++searchSeqRef.current;
    setLoading(true);
    setErrorText(null);
    setResults([]);
    clearError();
    try {
      const list = await searchTracks(
        q,
        activeSource,
        customSources,
        backendConfig,
        navidromeConfig
      );
      if (seq !== searchSeqRef.current) return;
      setResults(list);
      if (list.length === 0) {
        setErrorText('没有搜到相关歌曲，请换个关键词或切换顶部音源平台（WY / KW / KG / TX）重试。');
      }
    } catch (err) {
      if (seq !== searchSeqRef.current) return;
      setErrorText(err instanceof Error ? err.message : '搜索失败');
    } finally {
      if (seq === searchSeqRef.current) {
        setLoading(false);
      }
    }
  };

  return (
    <SafeAreaView edges={['top']} style={styles.container}>
      <View style={styles.topArea}>
        <Text style={styles.heading}>音源搜索</Text>

        <View style={styles.searchBar}>
          <Ionicons name="search" size={18} color={Palette.textMuted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={() => void handleSearch()}
            placeholder="搜索歌曲、歌手或专辑..."
            placeholderTextColor={Palette.textMuted}
            returnKeyType="search"
            style={styles.input}
          />
          {query.length > 0 && (
            <Pressable onPress={() => setQuery('')}>
              <Ionicons name="close-circle" size={18} color={Palette.textMuted} />
            </Pressable>
          )}
          <Pressable onPress={() => void handleSearch()} style={styles.searchBtn}>
            <Text style={styles.searchBtnText}>搜索</Text>
          </Pressable>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabsRow}>
          {availableSourceTabs.map((tab) => {
            const active = selectedSource === tab.key;
            return (
              <Pressable
                key={tab.key}
                onPress={() => {
                  setSelectedSource(tab.key);
                  if (query.trim()) {
                    void handleSearch(tab.key);
                  }
                }}
                style={[styles.sourceChip, active && styles.sourceChipActive]}>
                <Text style={[styles.sourceChipText, active && styles.sourceChipTextActive]}>
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {playbackError && (
          <Pressable onPress={clearError} style={styles.playErrBanner}>
            <Text style={styles.playErrText}>{playbackError}（点此关闭）</Text>
          </Pressable>
        )}
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={Palette.accent} />
          <Text style={styles.hint}>正在请求音源接口...</Text>
        </View>
      ) : errorText ? (
        <View style={styles.center}>
          <Ionicons name="cloud-offline-outline" size={34} color={Palette.textMuted} />
          <Text style={styles.hint}>{errorText}</Text>
        </View>
      ) : results.length === 0 ? (
        <View style={styles.center}>
          <Ionicons name="musical-notes-outline" size={36} color={Palette.textMuted} />
          <Text style={styles.hint}>
            支持兼容 LX-Music 的自定义 JS 源脚本以及你自己的后端 API 接口
          </Text>
        </View>
      ) : (
        <FlashList
          data={results}
          keyExtractor={(item) => item.id}
          renderItem={({ item, index }) => (
            <TrackRow
              track={item}
              index={index}
              onPress={() => void playTrack(item, results)}
              onAddToPlaylist={() => setAddingTrack(item)}
            />
          )}
          contentContainerStyle={{ paddingBottom: 24 }}
        />
      )}

      <AddToPlaylistModal track={addingTrack} onClose={() => setAddingTrack(null)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Palette.bg },
  topArea: { padding: 16, gap: 12 },
  heading: { color: Palette.text, fontSize: 22, fontWeight: '800' },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Palette.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Palette.border,
    paddingLeft: 12,
    paddingRight: 6,
    paddingVertical: 6,
    gap: 8,
  },
  input: { flex: 1, color: Palette.text, fontSize: 15, paddingVertical: 6 },
  searchBtn: {
    backgroundColor: Palette.accent,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
  },
  searchBtnText: { color: Palette.bg, fontWeight: '700', fontSize: 13 },
  tabsRow: { gap: 8 },
  sourceChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: Palette.surface,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  sourceChipActive: {
    backgroundColor: Palette.accentDim,
    borderColor: Palette.accent,
  },
  sourceChipText: { color: Palette.textSecondary, fontSize: 12, fontWeight: '600' },
  sourceChipTextActive: { color: Palette.accent },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 10 },
  hint: { color: Palette.textSecondary, fontSize: 13, textAlign: 'center', lineHeight: 20 },
  playErrBanner: {
    backgroundColor: 'rgba(255, 92, 122, 0.14)',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: Palette.danger,
  },
  playErrText: { color: Palette.danger, fontSize: 12, lineHeight: 17 },
});
