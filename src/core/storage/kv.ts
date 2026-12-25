import { Platform } from 'react-native';

interface KvAdapter {
  getString: (key: string) => string | undefined;
  set: (key: string, value: string) => void;
  remove: (key: string) => void;
}

const memoryFallback = new Map<string, string>();

function createKvStore(): KvAdapter {
  if (Platform.OS === 'web') {
    return {
      getString(key) {
        try {
          if (typeof window !== 'undefined' && window.localStorage) {
            return window.localStorage.getItem(key) ?? undefined;
          }
        } catch {
          // ignore
        }
        return memoryFallback.get(key);
      },
      set(key, value) {
        memoryFallback.set(key, value);
        try {
          if (typeof window !== 'undefined' && window.localStorage) {
            window.localStorage.setItem(key, value);
          }
        } catch {
          // ignore
        }
      },
      remove(key) {
        memoryFallback.delete(key);
        try {
          if (typeof window !== 'undefined' && window.localStorage) {
            window.localStorage.removeItem(key);
          }
        } catch {
          // ignore
        }
      },
    };
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createMMKV } = require('react-native-mmkv') as typeof import('react-native-mmkv');
    const instance = createMMKV({ id: 'viper-music-kv' });
    return {
      getString: (key) => instance.getString(key),
      set: (key, value) => instance.set(key, value),
      remove: (key) => {
        instance.remove(key);
      },
    };
  } catch {
    return {
      getString: (key) => memoryFallback.get(key),
      set: (key, value) => {
        memoryFallback.set(key, value);
      },
      remove: (key) => {
        memoryFallback.delete(key);
      },
    };
  }
}

export const kvStore = createKvStore();

export function readJsonKv<T>(key: string, fallback: T): T {
  const raw = kvStore.getString(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeJsonKv<T>(key: string, value: T): void {
  kvStore.set(key, JSON.stringify(value));
}
