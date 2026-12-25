import type { DspConfigPayload } from '../../modules/viper-audio/src';

export type QualityType = '128k' | '320k' | 'flac' | 'flac24bit';

export type PlayMode = 'sequence' | 'loop' | 'single' | 'shuffle';

export interface TrackCandidate {
  source: string;
  sourceId: string;
  extraMeta?: Record<string, string>;
}

export interface TrackItem {
  id: string;
  source: string;
  sourceId: string;
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  coverUrl?: string;
  lyric?: string;
  directUrl?: string;
  headers?: Record<string, string>;
  extraMeta?: Record<string, string>;
  alternateCandidates?: TrackCandidate[];
  localPath?: string;
  qualities?: QualityType[];
  createdAt?: number;
}

export interface PlaylistItem {
  id: string;
  name: string;
  description: string;
  coverUrl?: string;
  isSystemFavorite: boolean;
  trackCount: number;
  updatedAt: number;
}

export interface DspPresetItem {
  id: string;
  name: string;
  description: string;
  config: DspConfigPayload;
  irsFileId?: string | null;
  isBuiltin: boolean;
  updatedAt: number;
}

export interface IrsFileItem {
  id: string;
  name: string;
  filePath: string;
  addedAt: number;
}

export interface RouteBindingItem {
  routeKey: string;
  displayName: string;
  presetId: string;
}

export interface CustomSourceItem {
  id: string;
  name: string;
  version: string;
  description: string;
  scriptCode: string;
  sourceUrl?: string;
  enabled: boolean;
  priority: number;
  sourcesJson: string;
  updatedAt: number;
}

export interface BackendApiConfig {
  enabled: boolean;
  name: string;
  baseUrl: string;
  apiKey: string;
  apiKeyHeader: string;
  defaultSourceKey: string;
}

export interface NavidromeConfig {
  enabled: boolean;
  name: string;
  serverUrl: string;
  username: string;
  password: string;
}

export interface WebDavConfig {
  enabled: boolean;
  serverUrl: string;
  username: string;
  password: string;
  remoteDir: string;
  lastSyncedAt?: number;
}

export interface LrcLine {
  timeMs: number;
  text: string;
  translation?: string;
}
