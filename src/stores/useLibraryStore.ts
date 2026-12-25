import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import type { SQLiteDatabase } from 'expo-sqlite';
import { Platform } from 'react-native';
import { create } from 'zustand';

import { LxSourceSandbox, isNativeSandboxAvailable } from '../../modules/viper-audio/src';
import * as repo from '../core/db/repository';
import { FAVORITES_PLAYLIST_ID } from '../core/db/schema';
import { addFallbackSandboxLogListener } from '../core/source/jsFallbackSandbox';
import {
  getNavidromePlaylists,
  getNavidromePlaylistTracks,
} from '../core/source/navidrome';
import {
  activateSandboxScript,
  deactivateSandboxScript,
  parseScriptMetadata,
} from '../core/source/sourceEngine';
import { readJsonKv, writeJsonKv } from '../core/storage/kv';
import { downloadBackupFromWebDav, uploadBackupToWebDav } from '../core/sync/webdav';
import type {
  BackendApiConfig,
  CustomSourceItem,
  NavidromeConfig,
  PlaylistItem,
  TrackItem,
  WebDavConfig,
} from '../core/types';

const BACKEND_KV_KEY = 'viper_backend_api_v1';
const NAVIDROME_KV_KEY = 'viper_navidrome_cfg_v1';
const WEBDAV_KV_KEY = 'viper_webdav_cfg_v1';

const DEFAULT_NAVIDROME_CONFIG: NavidromeConfig = {
  enabled: false,
  name: 'Navidrome',
  serverUrl: '',
  username: '',
  password: '',
};

const DEFAULT_BACKEND_CONFIG: BackendApiConfig = {
  enabled: false,
  name: '自建解析服务',
  baseUrl: '',
  apiKey: '',
  apiKeyHeader: 'X-Request-Key',
  defaultSourceKey: 'wy',
};

const DEFAULT_WEBDAV_CONFIG: WebDavConfig = {
  enabled: false,
  serverUrl: '',
  username: '',
  password: '',
  remoteDir: 'viper-music',
};

export interface SandboxLogEntry {
  id: string;
  time: string;
  scriptId: string;
  message: string;
}

interface LibraryState {
  db: SQLiteDatabase | null;
  ready: boolean;
  playlists: PlaylistItem[];
  favoriteIds: Set<string>;
  recentHistory: TrackItem[];
  localTracks: TrackItem[];
  customSources: CustomSourceItem[];
  backendConfig: BackendApiConfig;
  navidromeConfig: NavidromeConfig;
  webDavConfig: WebDavConfig;
  sandboxLogs: SandboxLogEntry[];

  hydrate: (db: SQLiteDatabase) => Promise<void>;
  refreshPlaylists: () => Promise<void>;
  refreshHistory: () => Promise<void>;
  refreshLocalTracks: () => Promise<void>;
  clearHistory: () => Promise<void>;
  deleteLocalTrack: (trackId: string) => Promise<void>;
  isFavorite: (trackId: string) => boolean;
  toggleFavorite: (track: TrackItem) => Promise<boolean>;
  createPlaylist: (name: string, description?: string) => Promise<PlaylistItem>;
  renamePlaylist: (id: string, name: string) => Promise<void>;
  deletePlaylist: (id: string) => Promise<void>;
  addTrackToPlaylist: (playlistId: string, track: TrackItem) => Promise<void>;
  removeTrackFromPlaylist: (playlistId: string, trackId: string) => Promise<void>;
  recordHistory: (track: TrackItem) => Promise<void>;
  importLocalAudioFiles: () => Promise<TrackItem[]>;

  saveCustomSourceScript: (
    scriptCode: string,
    existingId?: string,
    sourceUrl?: string
  ) => Promise<CustomSourceItem>;
  importCustomSourceFromUrl: (url: string, existingId?: string) => Promise<CustomSourceItem>;
  importCustomSourceFiles: () => Promise<{ imported: CustomSourceItem[]; failed: string[] }>;
  scanDocumentsSources: () => Promise<{
    imported: number;
    updated: number;
    skipped: number;
    failed: string[];
  }>;
  moveCustomSourcePriority: (id: string, direction: 'up' | 'down') => Promise<void>;
  setAllCustomSourcesEnabled: (enabled: boolean) => Promise<void>;
  toggleCustomSource: (id: string) => Promise<void>;
  deleteCustomSource: (id: string) => Promise<void>;
  setBackendConfig: (cfg: BackendApiConfig) => void;
  setNavidromeConfig: (cfg: NavidromeConfig) => void;
  syncNavidromePlaylists: () => Promise<{ playlistCount: number; trackCount: number }>;
  setWebDavConfig: (cfg: WebDavConfig) => void;
  exportLocalBackupJson: () => Promise<string>;
  importLocalBackupJson: (rawJson: string) => Promise<void>;
  importBackupFromFile: () => Promise<boolean>;
  backupToWebDav: () => Promise<void>;
  restoreFromWebDav: () => Promise<void>;
  appendSandboxLog: (scriptId: string, message: string) => void;
  clearSandboxLogs: () => void;
}

let sandboxLogListenerSubscribed = false;

export const useLibraryStore = create<LibraryState>((set, get) => ({
  db: null,
  ready: false,
  playlists: [],
  favoriteIds: new Set<string>(),
  recentHistory: [],
  localTracks: [],
  customSources: [],
  backendConfig: readJsonKv(BACKEND_KV_KEY, DEFAULT_BACKEND_CONFIG),
  navidromeConfig: readJsonKv(NAVIDROME_KV_KEY, DEFAULT_NAVIDROME_CONFIG),
  webDavConfig: readJsonKv(WEBDAV_KV_KEY, DEFAULT_WEBDAV_CONFIG),
  sandboxLogs: [],

  async hydrate(db) {
    if (!sandboxLogListenerSubscribed) {
      sandboxLogListenerSubscribed = true;
      const logHandler = ({ scriptId, message }: { scriptId: string; message: string }) => {
        get().appendSandboxLog(scriptId, message);
      };
      if (isNativeSandboxAvailable) {
        LxSourceSandbox.addLogListener(logHandler);
      }
      addFallbackSandboxLogListener(logHandler);
    }

    const [playlists, favIds, recentHistory, localTracks, customSources] = await Promise.all([
      repo.getPlaylists(db),
      repo.getFavoriteTrackIds(db),
      repo.getRecentHistory(db, 30),
      repo.getLocalTracks(db),
      repo.getCustomSources(db),
    ]);

    set({
      db,
      ready: true,
      playlists,
      favoriteIds: new Set(favIds),
      recentHistory,
      localTracks,
      customSources,
    });

    let sourcesUpdated = false;
    for (const src of customSources) {
      if (src.enabled) {
        try {
          const initJson = await activateSandboxScript(src);
          if (initJson && initJson !== src.sourcesJson) {
            const updated = { ...src, sourcesJson: initJson };
            await repo.saveCustomSource(db, updated);
            sourcesUpdated = true;
          }
        } catch (err) {
          get().appendSandboxLog(
            src.id,
            `加载失败: ${err instanceof Error ? err.message : String(err)}`
          );
        }
      }
    }
    if (sourcesUpdated) {
      set({ customSources: await repo.getCustomSources(db) });
    }

    if (Platform.OS !== 'web') {
      try {
        const res = await get().scanDocumentsSources();
        if (res.imported > 0 || res.updated > 0) {
          get().appendSandboxLog(
            'documents',
            `已自动挂载 Documents/sources: 新增 ${res.imported} 个, 更新 ${res.updated} 个`
          );
        }
        res.failed.forEach((f) => get().appendSandboxLog('documents', f));
      } catch (err) {
        get().appendSandboxLog(
          'documents',
          `扫描目录失败: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  },

  async refreshPlaylists() {
    const db = get().db;
    if (!db) return;
    const [playlists, favIds] = await Promise.all([
      repo.getPlaylists(db),
      repo.getFavoriteTrackIds(db),
    ]);
    set({ playlists, favoriteIds: new Set(favIds) });
  },

  async refreshHistory() {
    const db = get().db;
    if (!db) return;
    const recentHistory = await repo.getRecentHistory(db, 30);
    set({ recentHistory });
  },

  async refreshLocalTracks() {
    const db = get().db;
    if (!db) return;
    const localTracks = await repo.getLocalTracks(db);
    set({ localTracks });
  },

  async clearHistory() {
    const db = get().db;
    if (!db) return;
    await repo.clearPlayHistory(db);
    set({ recentHistory: [] });
  },

  async deleteLocalTrack(trackId) {
    const db = get().db;
    if (!db) return;
    await repo.deleteLocalTrack(db, trackId);
    await Promise.all([get().refreshLocalTracks(), get().refreshPlaylists(), get().refreshHistory()]);
  },

  isFavorite(trackId) {
    return get().favoriteIds.has(trackId);
  },

  async toggleFavorite(track) {
    const db = get().db;
    if (!db) return false;
    const currentlyFav = get().favoriteIds.has(track.id);
    if (currentlyFav) {
      await repo.removeTrackFromPlaylist(db, FAVORITES_PLAYLIST_ID, track.id);
    } else {
      await repo.addTrackToPlaylist(db, FAVORITES_PLAYLIST_ID, track);
    }
    await get().refreshPlaylists();
    return !currentlyFav;
  },

  async createPlaylist(name, description = '') {
    const db = get().db;
    if (!db) throw new Error('Database not ready');
    const created = await repo.createPlaylist(db, name, description);
    await get().refreshPlaylists();
    return created;
  },

  async renamePlaylist(id, name) {
    const db = get().db;
    if (!db) return;
    await repo.renamePlaylist(db, id, name);
    await get().refreshPlaylists();
  },

  async deletePlaylist(id) {
    const db = get().db;
    if (!db) return;
    await repo.deletePlaylist(db, id);
    await get().refreshPlaylists();
  },

  async addTrackToPlaylist(playlistId, track) {
    const db = get().db;
    if (!db) return;
    await repo.addTrackToPlaylist(db, playlistId, track);
    await get().refreshPlaylists();
  },

  async removeTrackFromPlaylist(playlistId, trackId) {
    const db = get().db;
    if (!db) return;
    await repo.removeTrackFromPlaylist(db, playlistId, trackId);
    await get().refreshPlaylists();
  },

  async recordHistory(track) {
    const db = get().db;
    if (!db) return;
    await repo.recordPlayHistory(db, track);
    await get().refreshHistory();
  },

  async importLocalAudioFiles() {
    const db = get().db;
    if (!db) return [];
    const picked = await DocumentPicker.getDocumentAsync({
      type: ['audio/*', 'public.audio'],
      multiple: true,
      copyToCacheDirectory: true,
    });
    if (picked.canceled || !picked.assets?.length) {
      return [];
    }

    const imported: TrackItem[] = [];
    if (Platform.OS === 'web') {
      for (const asset of picked.assets) {
        const dotIdx = asset.name.lastIndexOf('.');
        const baseTitle = dotIdx > 0 ? asset.name.slice(0, dotIdx) : asset.name;
        const track: TrackItem = {
          id: `local:${Date.now()}_${asset.name}`,
          source: 'local',
          sourceId: asset.name,
          title: baseTitle,
          artist: '本地音频文件',
          album: '浏览器本地文件',
          durationMs: 0,
          localPath: asset.uri,
          qualities: ['flac'],
        };
        await repo.upsertTrack(db, track);
        imported.push(track);
      }
      await get().refreshLocalTracks();
      return imported;
    }

    const localDir = new Directory(Paths.document, 'viper-local-audio');
    if (!localDir.exists) {
      localDir.create({ intermediates: true, idempotent: true });
    }

    for (const asset of picked.assets) {
      const safeName = asset.name.replace(/[^a-zA-Z0-9._-\u4e00-\u9fa5]/g, '_');
      const targetName = `${Date.now()}_${safeName}`;
      const srcFile = new File(asset.uri);
      const destFile = new File(localDir, targetName);
      await srcFile.copy(destFile);

      const dotIdx = asset.name.lastIndexOf('.');
      const baseTitle = dotIdx > 0 ? asset.name.slice(0, dotIdx) : asset.name;
      const track: TrackItem = {
        id: `local:${targetName}`,
        source: 'local',
        sourceId: targetName,
        title: baseTitle,
        artist: '本地音频文件',
        album: '本机导入',
        durationMs: 0,
        localPath: destFile.uri,
        qualities: ['flac'],
      };
      await repo.upsertTrack(db, track);
      imported.push(track);
    }
    await get().refreshLocalTracks();
    return imported;
  },

  async saveCustomSourceScript(scriptCode, existingId, sourceUrl) {
    const db = get().db;
    if (!db) throw new Error('数据库尚未初始化完成，请稍等片刻再试');
    const meta = parseScriptMetadata(scriptCode);
    const existing = existingId ? get().customSources.find((s) => s.id === existingId) : undefined;
    const id = existingId ?? `src_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const nextPriority =
      existing?.priority ??
      get().customSources.reduce((m, s) => Math.max(m, s.priority ?? 0), -1) + 1;
    const item: CustomSourceItem = {
      id,
      name: meta.name,
      version: meta.version,
      description: meta.description,
      scriptCode,
      sourceUrl: sourceUrl ?? existing?.sourceUrl,
      enabled: existing?.enabled ?? true,
      priority: nextPriority,
      sourcesJson: '{}',
      updatedAt: Date.now(),
    };

    item.sourcesJson = await activateSandboxScript(item);

    await repo.saveCustomSource(db, item);
    const customSources = await repo.getCustomSources(db);
    set({ customSources });
    return item;
  },

  async importCustomSourceFromUrl(rawUrl, existingId) {
    const url = rawUrl.trim();
    if (!/^https?:\/\/\S+$/i.test(url)) {
      throw new Error('请输入有效的 http:// 或 https:// 脚本直链地址');
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 15_000) : undefined;

    let code = '';
    try {
      const resp = await fetch(url, {
        headers: {
          Accept: 'text/javascript, application/javascript, text/plain, */*',
        },
        signal: controller?.signal,
      });
      if (!resp.ok) {
        throw new Error(`远端返回 HTTP ${resp.status}`);
      }
      code = await resp.text();
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error('拉取脚本超时（15 秒），请检查网络或代理地址');
      }
      if (
        Platform.OS === 'web' &&
        err instanceof Error &&
        /failed to fetch/i.test(err.message)
      ) {
        throw new Error(
          '浏览器跨域拦截 (CORS) 无法直接拉取该链接，请在 iPhone 真机导入，或下载为 .js 文件后批量导入'
        );
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }

    const trimmed = code.trim();
    if (!trimmed) {
      throw new Error('链接返回内容为空');
    }
    if (/^<!doctype\s+html|^<html[\s>]/i.test(trimmed)) {
      throw new Error('链接返回的是网页 HTML 而非 .js 脚本内容，请确认填写的是 Raw 直链地址');
    }

    const matchedByUrl = existingId
      ? get().customSources.find((s) => s.id === existingId)
      : get().customSources.find((s) => s.sourceUrl === url);

    return get().saveCustomSourceScript(code, matchedByUrl?.id ?? existingId, url);
  },

  async importCustomSourceFiles() {
    const picked = await DocumentPicker.getDocumentAsync({
      type: Platform.OS === 'web' ? ['application/javascript', 'text/javascript', 'text/plain', '.js'] : '*/*',
      multiple: true,
      copyToCacheDirectory: true,
    });
    if (picked.canceled || !picked.assets?.length) {
      return { imported: [], failed: [] };
    }

    const imported: CustomSourceItem[] = [];
    const failed: string[] = [];

    for (const asset of picked.assets) {
      try {
        let code = '';
        if (Platform.OS === 'web') {
          const webFile = (asset as { file?: { text?: () => Promise<string> } }).file;
          if (webFile && typeof webFile.text === 'function') {
            code = await webFile.text();
          } else {
            const resp = await fetch(asset.uri);
            code = await resp.text();
          }
        } else {
          const file = new File(asset.uri);
          code = await file.text();
        }
        if (!code.trim()) {
          failed.push(`${asset.name}: 文件内容为空`);
          continue;
        }
        const saved = await get().saveCustomSourceScript(code);
        imported.push(saved);
      } catch (err) {
        failed.push(`${asset.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { imported, failed };
  },

  async scanDocumentsSources() {
    if (Platform.OS === 'web') {
      return { imported: 0, updated: 0, skipped: 0, failed: [] };
    }
    const db = get().db;
    if (!db) {
      return { imported: 0, updated: 0, skipped: 0, failed: ['数据库尚未就绪'] };
    }

    const sourcesDir = new Directory(Paths.document, 'sources');
    if (!sourcesDir.exists) {
      sourcesDir.create({ intermediates: true, idempotent: true });
      return { imported: 0, updated: 0, skipped: 0, failed: [] };
    }

    const entries = sourcesDir.list();
    let imported = 0;
    let updated = 0;
    let skipped = 0;
    const failed: string[] = [];

    for (const entry of entries) {
      if (!(entry instanceof File)) continue;
      if (!entry.name.toLowerCase().endsWith('.js')) continue;

      try {
        const safeKey = entry.name.replace(/[^a-zA-Z0-9._-\u4e00-\u9fa5]/g, '_');
        const id = `docsrc_${safeKey}`;
        const code = await entry.text();
        if (!code.trim()) {
          failed.push(`${entry.name}: 文件内容为空`);
          continue;
        }
        const existing = get().customSources.find((s) => s.id === id);
        if (existing && existing.scriptCode === code) {
          skipped++;
          continue;
        }
        await get().saveCustomSourceScript(code, id);
        if (existing) {
          updated++;
        } else {
          imported++;
        }
      } catch (err) {
        failed.push(`${entry.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    return { imported, updated, skipped, failed };
  },

  async moveCustomSourcePriority(id, direction) {
    const db = get().db;
    if (!db) return;
    const list = [...get().customSources];
    const idx = list.findIndex((s) => s.id === id);
    if (idx < 0) return;
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= list.length) return;
    const [item] = list.splice(idx, 1);
    list.splice(targetIdx, 0, item);
    await repo.updateCustomSourcePriorities(
      db,
      list.map((s) => s.id)
    );
    const customSources = await repo.getCustomSources(db);
    set({ customSources });
  },

  async setAllCustomSourcesEnabled(enabled) {
    const db = get().db;
    if (!db) return;
    for (const src of get().customSources) {
      if (src.enabled === enabled) continue;
      const next = { ...src, enabled, updatedAt: Date.now() };
      if (!enabled) {
        deactivateSandboxScript(src.id);
      } else {
        try {
          next.sourcesJson = await activateSandboxScript(next);
        } catch (err) {
          get().appendSandboxLog(
            src.id,
            `启用失败: ${err instanceof Error ? err.message : String(err)}`
          );
        }
      }
      await repo.saveCustomSource(db, next);
    }
    set({ customSources: await repo.getCustomSources(db) });
  },

  async toggleCustomSource(id) {
    const db = get().db;
    if (!db) return;
    const target = get().customSources.find((s) => s.id === id);
    if (!target) return;

    const next = { ...target, enabled: !target.enabled, updatedAt: Date.now() };
    if (next.enabled) {
      try {
        next.sourcesJson = await activateSandboxScript(next);
      } catch (err) {
        get().appendSandboxLog(
          id,
          `激活脚本失败: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    } else {
      deactivateSandboxScript(id);
    }

    await repo.saveCustomSource(db, next);
    const customSources = await repo.getCustomSources(db);
    set({ customSources });
  },

  async deleteCustomSource(id) {
    const db = get().db;
    if (!db) return;
    deactivateSandboxScript(id);
    await repo.deleteCustomSource(db, id);
    const customSources = await repo.getCustomSources(db);
    set({ customSources });
  },

  setBackendConfig(cfg) {
    writeJsonKv(BACKEND_KV_KEY, cfg);
    set({ backendConfig: cfg });
  },

  setNavidromeConfig(cfg) {
    writeJsonKv(NAVIDROME_KV_KEY, cfg);
    set({ navidromeConfig: cfg });
  },

  async syncNavidromePlaylists() {
    const db = get().db;
    const cfg = get().navidromeConfig;
    if (!db) throw new Error('数据库尚未初始化');
    if (!cfg.serverUrl.trim()) throw new Error('请先填写 Navidrome 服务器地址');

    const remotePls = await getNavidromePlaylists(cfg);
    let trackCount = 0;
    for (const rpl of remotePls) {
      const tracks = await getNavidromePlaylistTracks(cfg, rpl.id);
      const localPl = await repo.createPlaylist(
        db,
        `[Navidrome] ${rpl.name}`,
        rpl.comment || '从 Navidrome 同步导入'
      );
      for (const tr of tracks) {
        await repo.addTrackToPlaylist(db, localPl.id, tr);
        trackCount++;
      }
    }
    await get().refreshPlaylists();
    return { playlistCount: remotePls.length, trackCount };
  },

  setWebDavConfig(cfg) {
    writeJsonKv(WEBDAV_KV_KEY, cfg);
    set({ webDavConfig: cfg });
  },

  async exportLocalBackupJson() {
    const db = get().db;
    if (!db) throw new Error('数据库尚未初始化');
    return repo.exportFullBackupJson(db);
  },

  async importLocalBackupJson(rawJson) {
    const db = get().db;
    if (!db) throw new Error('数据库尚未初始化');
    await repo.importFullBackupJson(db, rawJson);
    await Promise.all([get().refreshPlaylists(), get().refreshHistory(), get().refreshLocalTracks()]);
  },

  async importBackupFromFile() {
    const picked = await DocumentPicker.getDocumentAsync({
      type: Platform.OS === 'web' ? ['application/json', 'text/plain', '.json'] : '*/*',
      multiple: false,
      copyToCacheDirectory: true,
    });
    if (picked.canceled || !picked.assets?.[0]) return false;
    const asset = picked.assets[0];
    let raw = '';
    if (Platform.OS === 'web') {
      const webFile = (asset as { file?: { text?: () => Promise<string> } }).file;
      if (webFile && typeof webFile.text === 'function') {
        raw = await webFile.text();
      } else {
        raw = await (await fetch(asset.uri)).text();
      }
    } else {
      raw = await new File(asset.uri).text();
    }
    if (!raw.trim()) {
      throw new Error('备份文件内容为空');
    }
    await get().importLocalBackupJson(raw);
    return true;
  },

  async backupToWebDav() {
    const db = get().db;
    if (!db) throw new Error('Database not ready');
    const json = await repo.exportFullBackupJson(db);
    await uploadBackupToWebDav(get().webDavConfig, json);
    const nextCfg = { ...get().webDavConfig, lastSyncedAt: Date.now() };
    writeJsonKv(WEBDAV_KV_KEY, nextCfg);
    set({ webDavConfig: nextCfg });
  },

  async restoreFromWebDav() {
    const db = get().db;
    if (!db) throw new Error('Database not ready');
    const raw = await downloadBackupFromWebDav(get().webDavConfig);
    await repo.importFullBackupJson(db, raw);
    await get().refreshPlaylists();
  },

  appendSandboxLog(scriptId, message) {
    if (__DEV__) {
      console.log(`[ViPER:${scriptId}] ${message}`);
    }
    const now = new Date();
    const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
    const entry: SandboxLogEntry = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      time,
      scriptId,
      message,
    };
    set((state) => ({
      sandboxLogs: [entry, ...state.sandboxLogs].slice(0, 80),
    }));
  },

  clearSandboxLogs() {
    set({ sandboxLogs: [] });
  },
}));
