import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MiniPlayer } from '@/components/MiniPlayer';
import { Palette } from '@/constants/theme';

const TAB_META: Record<string, { label: string; icon: keyof typeof Ionicons.glyphMap }> = {
  index: { label: '曲库', icon: 'library' },
  search: { label: '搜索', icon: 'search' },
  dsp: { label: '音效台', icon: 'options' },
  settings: { label: '音源/设置', icon: 'hardware-chip' },
};

export default function TabsLayout() {
  const insets = useSafeAreaInsets();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: Palette.bg },
      }}
      tabBar={({ state, navigateToTab }) => (
        <View style={[styles.dockWrapper, { paddingBottom: Math.max(insets.bottom, 6) }]}>
          <MiniPlayer />
          <View style={styles.tabBar}>
            {state.routes.map((route, idx) => {
              const focused = state.index === idx;
              const meta = TAB_META[route.name] ?? { label: route.name, icon: 'ellipse' };
              return (
                <Pressable
                  key={route.key}
                  onPress={() => navigateToTab(route.key)}
                  style={styles.tabItem}>
                  <Ionicons
                    name={meta.icon}
                    size={21}
                    color={focused ? Palette.accent : Palette.textMuted}
                  />
                  <Text style={[styles.tabLabel, focused && styles.tabLabelActive]}>
                    {meta.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      )}>
      <Tabs.Screen name="index" />
      <Tabs.Screen name="search" />
      <Tabs.Screen name="dsp" />
      <Tabs.Screen name="settings" />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  dockWrapper: {
    backgroundColor: Palette.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: Palette.border,
  },
  tabBar: {
    flexDirection: 'row',
    height: 54,
    alignItems: 'center',
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  tabLabel: {
    fontSize: 10,
    color: Palette.textMuted,
    fontWeight: '600',
  },
  tabLabelActive: {
    color: Palette.accent,
  },
});
