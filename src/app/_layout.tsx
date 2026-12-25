import { DarkTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { SQLiteProvider, useSQLiteContext } from 'expo-sqlite';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { Palette } from '@/constants/theme';
import { initializeDatabase } from '@/core/db/schema';
import { useDspStore } from '@/stores/useDspStore';
import { useLibraryStore } from '@/stores/useLibraryStore';
import { usePlayerStore } from '@/stores/usePlayerStore';

void SplashScreen.preventAutoHideAsync();

const ViperDarkTheme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: Palette.bg,
    card: Palette.surface,
    text: Palette.text,
    border: Palette.border,
    primary: Palette.accent,
  },
};

function AppHydrator({ children }: { children: React.ReactNode }) {
  const db = useSQLiteContext();
  const hydrateLibrary = useLibraryStore((s) => s.hydrate);
  const hydrateDsp = useDspStore((s) => s.hydrate);
  const initListeners = usePlayerStore((s) => s.initListeners);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        initListeners();
        await Promise.all([hydrateLibrary(db), hydrateDsp(db)]);
      } finally {
        if (mounted) {
          await SplashScreen.hideAsync().catch(() => {});
        }
      }
    })();
    return () => {
      mounted = false;
    };
  }, [db, hydrateDsp, hydrateLibrary, initListeners]);

  return <>{children}</>;
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: Palette.bg }}>
      <ThemeProvider value={ViperDarkTheme}>
        <StatusBar style="light" />
        <SQLiteProvider databaseName="viper_music.db" onInit={initializeDatabase}>
          <AppHydrator>
            <Stack
              screenOptions={{
                headerStyle: { backgroundColor: Palette.bg },
                headerTintColor: Palette.text,
                contentStyle: { backgroundColor: Palette.bg },
              }}>
              <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
              <Stack.Screen
                name="playlist/[id]"
                options={{ title: '歌单详情', headerBackTitle: '返回' }}
              />
              <Stack.Screen
                name="player"
                options={{
                  headerShown: false,
                  presentation: 'modal',
                  animation: 'slide_from_bottom',
                }}
              />
            </Stack>
          </AppHydrator>
        </SQLiteProvider>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}
