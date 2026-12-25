import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import type { SQLiteDatabase } from 'expo-sqlite';
import { Platform } from 'react-native';
import { create } from 'zustand';

import {
  type AudioRouteInfo,
  type DspConfigPayload,
  ViperAudio,
} from '../../modules/viper-audio/src';
import * as repo from '../core/db/repository';
import { DEFAULT_DSP_CONFIG } from '../core/dsp/presets';
import { readJsonKv, writeJsonKv } from '../core/storage/kv';
import type { DspPresetItem, IrsFileItem, RouteBindingItem } from '../core/types';

const DSP_CONFIG_KV_KEY = 'viper_dsp_active_cfg_v1';
const DSP_PRESET_ID_KV_KEY = 'viper_dsp_active_preset_id_v1';
const DSP_ACTIVE_IRS_KV_KEY = 'viper_dsp_active_irs_id_v1';

interface DspState {
  db: SQLiteDatabase | null;
  config: DspConfigPayload;
  bypassed: boolean;
  activePresetId: string | null;
  activeIrsId: string | null;
  presets: DspPresetItem[];
  irsFiles: IrsFileItem[];
  routeBindings: RouteBindingItem[];
  currentRoute: AudioRouteInfo;
  backendName: string;

  hydrate: (db: SQLiteDatabase) => Promise<void>;
  pushConfigToNative: (cfg?: DspConfigPayload, forceBypass?: boolean) => void;
  updateConfig: (partial: Partial<DspConfigPayload>) => void;
  updateEqBand: (index: number, dbValue: number) => void;
  toggleBypass: () => void;
  applyPreset: (preset: DspPresetItem) => Promise<void>;
  saveCurrentAsPreset: (name: string, description?: string) => Promise<DspPresetItem>;
  deletePreset: (id: string) => Promise<void>;
  importIrsFile: () => Promise<IrsFileItem | null>;
  selectIrsFile: (item: IrsFileItem | null) => Promise<void>;
  deleteIrsFile: (id: string) => Promise<void>;
  bindCurrentRouteToPreset: (presetId: string) => Promise<void>;
  unbindRoute: (routeKey: string) => Promise<void>;
  exportPresetJson: (preset: DspPresetItem) => string;
  importPresetJson: (rawJson: string) => Promise<DspPresetItem>;
  handleRouteChange: (route: AudioRouteInfo) => Promise<void>;
}

export const useDspStore = create<DspState>((set, get) => ({
  db: null,
  config: readJsonKv<DspConfigPayload>(DSP_CONFIG_KV_KEY, DEFAULT_DSP_CONFIG),
  bypassed: false,
  activePresetId: readJsonKv<string | null>(DSP_PRESET_ID_KV_KEY, 'builtin-viper-vocal'),
  activeIrsId: readJsonKv<string | null>(DSP_ACTIVE_IRS_KV_KEY, null),
  presets: [],
  irsFiles: [],
  routeBindings: [],
  currentRoute: ViperAudio.getCurrentRoute(),
  backendName: ViperAudio.getEngineBackendName(),

  async hydrate(db) {
    const [presets, irsFiles, routeBindings] = await Promise.all([
      repo.getDspPresets(db),
      repo.getIrsFiles(db),
      repo.getRouteBindings(db),
    ]);

    const currentRoute = ViperAudio.getCurrentRoute();
    const backendName = ViperAudio.getEngineBackendName();
    set({ db, presets, irsFiles, routeBindings, currentRoute, backendName });

    // Restore IRS if previously selected
    const activeIrsId = get().activeIrsId;
    if (activeIrsId) {
      const found = irsFiles.find((f) => f.id === activeIrsId);
      if (found) {
        await ViperAudio.loadIrsFile(found.filePath);
      }
    }

    get().pushConfigToNative();
    await get().handleRouteChange(currentRoute);
  },

  pushConfigToNative(cfg, forceBypass) {
    const targetCfg = cfg ?? get().config;
    const isBypassed = forceBypass ?? get().bypassed;
    ViperAudio.setDspConfig(isBypassed ? { ...targetCfg, enabled: false } : targetCfg);
  },

  updateConfig(partial) {
    const next: DspConfigPayload = { ...get().config, ...partial };
    writeJsonKv(DSP_CONFIG_KV_KEY, next);
    writeJsonKv(DSP_PRESET_ID_KV_KEY, null);
    set({ config: next, activePresetId: null });
    get().pushConfigToNative(next);
  },

  updateEqBand(index, dbValue) {
    const clamped = Math.max(-12, Math.min(12, Math.round(dbValue * 10) / 10));
    const bands = [...get().config.eqBandsDb];
    bands[index] = clamped;
    get().updateConfig({ eqBandsDb: bands });
  },

  toggleBypass() {
    const nextBypass = !get().bypassed;
    set({ bypassed: nextBypass });
    get().pushConfigToNative(get().config, nextBypass);
  },

  async applyPreset(preset) {
    const nextConfig: DspConfigPayload = {
      ...DEFAULT_DSP_CONFIG,
      ...preset.config,
      eqBandsDb: [...preset.config.eqBandsDb],
    };
    writeJsonKv(DSP_CONFIG_KV_KEY, nextConfig);
    writeJsonKv(DSP_PRESET_ID_KV_KEY, preset.id);

    if (preset.irsFileId) {
      const irs = get().irsFiles.find((f) => f.id === preset.irsFileId);
      if (irs) {
        await ViperAudio.loadIrsFile(irs.filePath);
        writeJsonKv(DSP_ACTIVE_IRS_KV_KEY, irs.id);
        set({ activeIrsId: irs.id });
      }
    }

    set({ config: nextConfig, activePresetId: preset.id, bypassed: false });
    get().pushConfigToNative(nextConfig, false);
  },

  async saveCurrentAsPreset(name, description = '自定义蝰蛇调音预设') {
    const db = get().db;
    if (!db) throw new Error('Database not ready');
    const saved = await repo.saveDspPreset(db, {
      name: name.trim(),
      description: description.trim(),
      config: get().config,
      irsFileId: get().activeIrsId,
      isBuiltin: false,
    });
    const presets = await repo.getDspPresets(db);
    writeJsonKv(DSP_PRESET_ID_KV_KEY, saved.id);
    set({ presets, activePresetId: saved.id });
    return saved;
  },

  async deletePreset(id) {
    const db = get().db;
    if (!db) return;
    await repo.deleteDspPreset(db, id);
    const presets = await repo.getDspPresets(db);
    set({ presets, activePresetId: get().activePresetId === id ? null : get().activePresetId });
  },

  async importIrsFile() {
    if (Platform.OS === 'web') {
      throw new Error('浏览器预览不支持加载原生 .irs 卷积文件，请在 iPhone 真机使用');
    }
    const db = get().db;
    if (!db) return null;
    const picked = await DocumentPicker.getDocumentAsync({
      type: ['audio/wav', 'audio/x-wav', 'application/octet-stream', '*/*'],
      multiple: false,
      copyToCacheDirectory: true,
    });
    if (picked.canceled || !picked.assets?.[0]) return null;

    const asset = picked.assets[0];
    const irsDir = new Directory(Paths.document, 'viper-irs');
    if (!irsDir.exists) {
      irsDir.create({ intermediates: true, idempotent: true });
    }
    const safeName = asset.name.replace(/[^a-zA-Z0-9._-\u4e00-\u9fa5]/g, '_');
    const destName = `${Date.now()}_${safeName}`;
    const srcFile = new File(asset.uri);
    const destFile = new File(irsDir, destName);
    await srcFile.copy(destFile);

    const item: IrsFileItem = {
      id: `irs_${Date.now()}`,
      name: asset.name,
      filePath: destFile.uri,
      addedAt: Date.now(),
    };
    await repo.addIrsFile(db, item);
    const irsFiles = await repo.getIrsFiles(db);
    set({ irsFiles });

    await get().selectIrsFile(item);
    return item;
  },

  async selectIrsFile(item) {
    if (!item) {
      ViperAudio.unloadIrs();
      writeJsonKv(DSP_ACTIVE_IRS_KV_KEY, null);
      set({ activeIrsId: null });
      get().updateConfig({ convolverEnabled: false });
      return;
    }
    const loaded = await ViperAudio.loadIrsFile(item.filePath);
    if (loaded) {
      writeJsonKv(DSP_ACTIVE_IRS_KV_KEY, item.id);
      set({ activeIrsId: item.id });
      get().updateConfig({ convolverEnabled: true });
    }
  },

  async deleteIrsFile(id) {
    const db = get().db;
    if (!db) return;
    if (get().activeIrsId === id) {
      await get().selectIrsFile(null);
    }
    await repo.deleteIrsFile(db, id);
    const irsFiles = await repo.getIrsFiles(db);
    set({ irsFiles });
  },

  async bindCurrentRouteToPreset(presetId) {
    const db = get().db;
    if (!db) return;
    const route = get().currentRoute;
    const key = `device:${route.deviceName}`;
    await repo.upsertRouteBinding(db, {
      routeKey: key,
      displayName: route.deviceName,
      presetId,
    });
    const routeBindings = await repo.getRouteBindings(db);
    set({ routeBindings });
  },

  async unbindRoute(routeKey) {
    const db = get().db;
    if (!db) return;
    await repo.deleteRouteBinding(db, routeKey);
    const routeBindings = await repo.getRouteBindings(db);
    set({ routeBindings });
  },

  exportPresetJson(preset) {
    return JSON.stringify(
      {
        schema: 'viper-music-preset-v2',
        name: preset.name,
        description: preset.description,
        config: preset.config,
      },
      null,
      2
    );
  },

  async importPresetJson(rawJson) {
    const db = get().db;
    if (!db) throw new Error('Database not ready');
    const parsed = JSON.parse(rawJson) as {
      name?: string;
      description?: string;
      config?: Partial<DspConfigPayload>;
    };
    if (!parsed.config || typeof parsed.config !== 'object') {
      throw new Error('预设 JSON 格式不正确，缺少 config 字段');
    }
    const merged: DspConfigPayload = {
      ...DEFAULT_DSP_CONFIG,
      ...parsed.config,
      eqBandsDb:
        Array.isArray(parsed.config.eqBandsDb) && parsed.config.eqBandsDb.length === 10
          ? parsed.config.eqBandsDb.map((v) => Math.max(-12, Math.min(12, Number(v) || 0)))
          : [...DEFAULT_DSP_CONFIG.eqBandsDb],
    };
    const saved = await repo.saveDspPreset(db, {
      name: (parsed.name || '导入预设').trim(),
      description: (parsed.description || '从 JSON 导入的音效预设').trim(),
      config: merged,
      isBuiltin: false,
    });
    const presets = await repo.getDspPresets(db);
    set({ presets });
    return saved;
  },

  async handleRouteChange(route) {
    set({ currentRoute: route });
    const bindings = get().routeBindings;
    const exactMatch = bindings.find((b) => b.routeKey === `device:${route.deviceName}`);
    const typeMatch = bindings.find((b) => b.routeKey === `type:${route.routeType}`);
    const targetBinding = exactMatch ?? typeMatch;
    if (!targetBinding) return;

    const preset = get().presets.find((p) => p.id === targetBinding.presetId);
    if (preset && get().activePresetId !== preset.id) {
      await get().applyPreset(preset);
    }
  },
}));
