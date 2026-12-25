import { LxSourceSandbox, isNativeSandboxAvailable } from '../../../modules/viper-audio/src';
import type {
  BackendApiConfig,
  CustomSourceItem,
  NavidromeConfig,
  QualityType,
  TrackCandidate,
  TrackItem,
} from '../types';
import { builtinFetchLyric, builtinSearchTracks } from './builtinSearch';
import {
  callFallbackRequest,
  disposeFallbackScript,
  loadFallbackScript,
} from './jsFallbackSandbox';
import {
  buildNavidromeStreamUrl,
  fetchNavidromeLyric,
  searchNavidromeTracks,
} from './navidrome';

export interface ResolvedStream {
  url: string;
  headers?: Record<string, string>;
  resolvedBy?: string;
  attemptKey?: string;
  qualityUsed?: QualityType;
}

const AGGREGATE_PLATFORM_ORDER = ['wy', 'kg', 'kw', 'tx'] as const;
const SCRIPT_TIMEOUT_MS = 8000;

export function parseScriptMetadata(scriptCode: string): {
  name: string;
  version: string;
  description: string;
} {
  const matchTag = (tag: string) => {
    const m = scriptCode.match(new RegExp(`@${tag}\\s+(.+)`, 'i'));
    return m ? m[1].trim() : '';
  };
  return {
    name: matchTag('name') || '未命名自定义源',
    version: matchTag('version') || '1.0.0',
    description: matchTag('description') || 'LX-Music v2 兼容自定义音源脚本',
  };
}

export function getDeclaredSourceKeys(script: CustomSourceItem): string[] {
  try {
    const parsed = JSON.parse(script.sourcesJson) as {
      sources?: Record<string, unknown>;
    };
    return Object.keys(parsed.sources ?? {});
  } catch {
    return [];
  }
}

const activeSandboxMode = new Map<string, 'fallback' | 'native'>();

export async function activateSandboxScript(item: CustomSourceItem): Promise<string> {
  // Prefer JS/Hermes sandbox first (full CryptoJS/AES/Buffer/TextEncoder + zero-CORS native fetch on iOS)
  try {
    const res = await loadFallbackScript(item.id, item.scriptCode);
    activeSandboxMode.set(item.id, 'fallback');
    if (__DEV__) {
      console.log(`[ViPER Sandbox] 激活 ${item.name} -> Hermes JS (${res.slice(0, 120)})`);
    }
    return res;
  } catch (fallbackErr) {
    if (__DEV__) {
      console.warn(
        `[ViPER Sandbox] Hermes 激活失败 (${item.name}):`,
        fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr)
      );
    }
    if (isNativeSandboxAvailable) {
      const res = await LxSourceSandbox.loadScript(item.id, item.scriptCode);
      activeSandboxMode.set(item.id, 'native');
      return res;
    }
    throw fallbackErr;
  }
}

export function deactivateSandboxScript(scriptId: string): void {
  const mode = activeSandboxMode.get(scriptId);
  activeSandboxMode.delete(scriptId);
  if (mode === 'native' && isNativeSandboxAvailable) {
    LxSourceSandbox.disposeScript(scriptId);
  } else {
    disposeFallbackScript(scriptId);
    if (isNativeSandboxAvailable) {
      LxSourceSandbox.disposeScript(scriptId);
    }
  }
}

async function callSandboxRequest(
  scriptId: string,
  source: string,
  action: string,
  info: Record<string, unknown>
): Promise<string> {
  const useNative = activeSandboxMode.get(scriptId) === 'native' && isNativeSandboxAvailable;
  const exec = useNative
    ? LxSourceSandbox.callRequest(scriptId, source, action, info)
    : callFallbackRequest(scriptId, source, action, info);

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      exec,
      new Promise<string>((_, reject) => {
        timer = setTimeout(() => reject(new Error('请求超时')), SCRIPT_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function buildBackendHeaders(cfg: BackendApiConfig): Record<string, string> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (cfg.apiKey.trim()) {
    headers[cfg.apiKeyHeader.trim() || 'X-Request-Key'] = cfg.apiKey.trim();
  }
  return headers;
}

function normalizeBackendBase(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '');
}

function normalizeMatchKey(title: string, artist: string): string {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[\s()（）[\]【】·\-_/.,，。'"`!?！？]/g, '');
  return `${norm(title)}__${norm(artist)}`;
}

/**
 * Merges search results from multiple platforms into unified TrackItems,
 * keeping cross-platform alternate candidates for automatic fallback resolution.
 */
export function mergeAggregateTracks(lists: TrackItem[][]): TrackItem[] {
  const merged = new Map<string, TrackItem>();
  const orderedKeys: string[] = [];

  // Interleave rows so top results from each platform surface evenly
  const maxLen = lists.reduce((m, l) => Math.max(m, l.length), 0);
  for (let i = 0; i < maxLen; i++) {
    for (const list of lists) {
      const track = list[i];
      if (!track) continue;
      const key = normalizeMatchKey(track.title, track.artist);
      const existing = merged.get(key);
      if (!existing) {
        merged.set(key, {
          ...track,
          alternateCandidates: [],
        });
        orderedKeys.push(key);
        continue;
      }

      const alreadyHasSource =
        existing.source === track.source ||
        (existing.alternateCandidates ?? []).some((c) => c.source === track.source);
      if (!alreadyHasSource) {
        existing.alternateCandidates = [
          ...(existing.alternateCandidates ?? []),
          {
            source: track.source,
            sourceId: track.sourceId,
            extraMeta: track.extraMeta,
          },
        ];
      }
      if (!existing.coverUrl && track.coverUrl) existing.coverUrl = track.coverUrl;
      if (!existing.durationMs && track.durationMs) existing.durationMs = track.durationMs;
      if (!existing.album && track.album) existing.album = track.album;
    }
  }

  return orderedKeys.map((k) => merged.get(k)!);
}

async function searchSingleSource(
  keyword: string,
  sourceKey: string,
  activeScripts: CustomSourceItem[],
  backend: BackendApiConfig,
  navidrome?: NavidromeConfig
): Promise<TrackItem[]> {
  if (sourceKey === 'navidrome' && navidrome?.enabled && navidrome.serverUrl.trim()) {
    return searchNavidromeTracks(navidrome, keyword);
  }

  // 1. Try custom JS script search action if script declares 'search'
  if (sourceKey !== 'backend') {
    for (const script of activeScripts) {
      if (!script.enabled) continue;
      let declared: Record<string, { actions?: string[] }> = {};
      try {
        const parsed = JSON.parse(script.sourcesJson) as {
          sources?: Record<string, { actions?: string[] }>;
        };
        declared = parsed.sources ?? {};
      } catch {
        declared = {};
      }
      const sourceInfo = declared[sourceKey];
      if (sourceInfo?.actions?.includes('search')) {
        try {
          const resStr = await callSandboxRequest(script.id, sourceKey, 'search', {
            keyword,
            page: 1,
            limit: 25,
          });
          const parsed = JSON.parse(resStr) as unknown;
          const list = Array.isArray(parsed)
            ? parsed
            : Array.isArray((parsed as { list?: unknown[] })?.list)
              ? (parsed as { list: unknown[] }).list
              : [];
          if (list.length > 0) {
            return list.map((raw) => normalizeTrackResult(raw as Record<string, unknown>, sourceKey));
          }
        } catch {
          // fall through to backend / builtin
        }
      }
    }
  }

  // 2. Try self-hosted backend API search
  if (backend.enabled && backend.baseUrl.trim() && sourceKey === 'backend') {
    const base = normalizeBackendBase(backend.baseUrl);
    const targetSrc = backend.defaultSourceKey || 'wy';
    const url = `${base}/search?source=${encodeURIComponent(targetSrc)}&keyword=${encodeURIComponent(keyword)}`;
    const resp = await fetch(url, { headers: buildBackendHeaders(backend) });
    if (!resp.ok) {
      throw new Error(`后端搜索接口返回 HTTP ${resp.status}`);
    }
    const json = (await resp.json()) as unknown;
    const list = Array.isArray(json)
      ? json
      : Array.isArray((json as { data?: unknown[] })?.data)
        ? (json as { data: unknown[] }).data
        : Array.isArray((json as { list?: unknown[] })?.list)
          ? (json as { list: unknown[] }).list
          : [];
    return list.map((raw) => normalizeTrackResult(raw as Record<string, unknown>, targetSrc));
  }

  // 3. Built-in music metadata search
  return builtinSearchTracks(keyword, sourceKey);
}

export async function searchTracks(
  keyword: string,
  sourceKey: string,
  activeScripts: CustomSourceItem[],
  backend: BackendApiConfig,
  navidrome?: NavidromeConfig
): Promise<TrackItem[]> {
  const q = keyword.trim();
  if (!q) return [];

  if (sourceKey !== 'all') {
    return searchSingleSource(q, sourceKey, activeScripts, backend, navidrome);
  }

  // Aggregate across enabled script platforms + Navidrome (if enabled)
  const platformSet = new Set<string>(AGGREGATE_PLATFORM_ORDER);
  if (navidrome?.enabled && navidrome.serverUrl.trim()) {
    platformSet.add('navidrome');
  }
  for (const script of activeScripts) {
    if (!script.enabled) continue;
    for (const k of getDeclaredSourceKeys(script)) {
      if (k !== 'itunes' && k !== 'audius') platformSet.add(k);
    }
  }
  const platforms = Array.from(platformSet);
  const settled = await Promise.allSettled(
    platforms.map((p) => searchSingleSource(q, p, activeScripts, backend, navidrome))
  );
  const successLists: TrackItem[][] = [];
  for (const res of settled) {
    if (res.status === 'fulfilled' && res.value.length > 0) {
      successLists.push(res.value);
    }
  }
  return mergeAggregateTracks(successLists);
}

const QUALITY_FALLBACK_ORDER: QualityType[] = ['flac24bit', 'flac', '320k', '128k'];

function buildQualitySequence(preferred: QualityType, allowDowngrade: boolean): QualityType[] {
  if (!allowDowngrade) return [preferred];
  const idx = QUALITY_FALLBACK_ORDER.indexOf(preferred);
  if (idx < 0) return [preferred, '320k', '128k'];
  const lower = QUALITY_FALLBACK_ORDER.slice(idx);
  return lower.length > 0 ? lower : [preferred];
}

export async function resolvePlayableStream(
  track: TrackItem,
  quality: QualityType,
  activeScripts: CustomSourceItem[],
  backend: BackendApiConfig,
  onAttemptLog?: (message: string) => void,
  navidrome?: NavidromeConfig,
  skipAttemptKeys?: Set<string>
): Promise<ResolvedStream> {
  if (track.localPath) {
    return { url: track.localPath, resolvedBy: '本地无损文件' };
  }
  if (track.source === 'navidrome' && navidrome?.enabled && navidrome.serverUrl.trim()) {
    return {
      url: buildNavidromeStreamUrl(navidrome, track.sourceId, quality),
      resolvedBy: navidrome.name || 'Navidrome',
    };
  }
  if (
    (track.source === 'direct' || track.source === 'itunes' || track.source === 'audius') &&
    track.directUrl
  ) {
    return { url: track.directUrl, headers: track.headers, resolvedBy: track.source.toUpperCase() };
  }

  const orderedScripts = [...activeScripts]
    .filter((s) => s.enabled)
    .sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0));

  const candidates: TrackCandidate[] = [
    { source: track.source, sourceId: track.sourceId, extraMeta: track.extraMeta },
    ...(track.alternateCandidates ?? []),
  ];

  const isRetryFailover = Boolean(skipAttemptKeys && skipAttemptKeys.size > 0);
  const qualitiesToTry = buildQualitySequence(quality, isRetryFailover);
  const failureReasons: string[] = [];

  for (const targetQuality of qualitiesToTry) {
    for (const candidate of candidates) {
      for (const script of orderedScripts) {
        const attemptKey = `${script.id}:${candidate.source}:${targetQuality}`;
        if (skipAttemptKeys?.has(attemptKey)) {
          continue;
        }
        const declaredKeys = getDeclaredSourceKeys(script);
        if (declaredKeys.length > 0 && !declaredKeys.includes(candidate.source)) {
          continue;
        }

        try {
          const rawRes = await callSandboxRequest(script.id, candidate.source, 'musicUrl', {
            type: targetQuality,
            musicInfo: {
              id: candidate.sourceId,
              songmid: candidate.sourceId,
              rid: candidate.sourceId,
              hash: candidate.sourceId,
              ...(candidate.extraMeta ?? {}),
              name: track.title,
              singer: track.artist,
              albumName: track.album,
              interval: Math.round((track.durationMs || 0) / 1000),
              meta: {
                songId: candidate.sourceId,
                albumName: track.album,
              },
            },
          });
          const parsed = JSON.parse(rawRes) as
            | string
            | { url?: string; headers?: Record<string, string> };
          if (typeof parsed === 'string' && parsed.startsWith('http')) {
            const via = `${script.name} (${candidate.source.toUpperCase()} · ${targetQuality})`;
            onAttemptLog?.(`解析成功 -> ${via}`);
            return { url: parsed, resolvedBy: via, attemptKey, qualityUsed: targetQuality };
          }
          if (parsed && typeof parsed === 'object' && parsed.url) {
            const via = `${script.name} (${candidate.source.toUpperCase()} · ${targetQuality})`;
            onAttemptLog?.(`解析成功 -> ${via}`);
            return {
              url: parsed.url,
              headers: parsed.headers,
              resolvedBy: via,
              attemptKey,
              qualityUsed: targetQuality,
            };
          }
          const reason = `${script.name}[${candidate.source}/${targetQuality}]: 未返回有效链接`;
          failureReasons.push(reason);
          onAttemptLog?.(`跳过 ${reason}`);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const reason = `${script.name}[${candidate.source}/${targetQuality}]: ${msg}`;
          failureReasons.push(reason);
          onAttemptLog?.(`失败 ${reason}`);
        }
      }
    }
  }

  // Fallback to self-hosted backend API if configured
  if (backend.enabled && backend.baseUrl.trim()) {
    const base = normalizeBackendBase(backend.baseUrl);
    for (const candidate of candidates) {
      try {
        const srcKey = candidate.source === 'backend' ? backend.defaultSourceKey || 'wy' : candidate.source;
        const url = `${base}/link/${encodeURIComponent(srcKey)}/${encodeURIComponent(candidate.sourceId)}/${encodeURIComponent(quality)}`;
        const resp = await fetch(url, { headers: buildBackendHeaders(backend) });
        if (!resp.ok) {
          failureReasons.push(`自建后端[${srcKey}]: HTTP ${resp.status}`);
          continue;
        }
        const data = (await resp.json()) as {
          url?: string;
          data?: { url?: string; headers?: Record<string, string> };
          headers?: Record<string, string>;
        };
        const resolvedUrl = data.url ?? data.data?.url;
        const resolvedHeaders = data.headers ?? data.data?.headers;
        if (resolvedUrl) {
          const via = `自建后端 (${srcKey.toUpperCase()})`;
          onAttemptLog?.(`解析成功 -> ${via}`);
          return { url: resolvedUrl, headers: resolvedHeaders, resolvedBy: via };
        }
      } catch (err) {
        failureReasons.push(`自建后端: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  if (track.directUrl) {
    return { url: track.directUrl, headers: track.headers, resolvedBy: '直链备用' };
  }

  const summary =
    failureReasons.length > 0
      ? `已尝试 ${failureReasons.length} 个音源候选均失败。首条错误: ${failureReasons[0]}`
      : '未能解析到有效音频地址，请确认已启用自定义音源脚本或自建后端';
  throw new Error(summary);
}

export async function resolveTrackLyric(
  track: TrackItem,
  activeScripts: CustomSourceItem[],
  backend: BackendApiConfig,
  navidrome?: NavidromeConfig
): Promise<{ lyric: string; tlyric?: string }> {
  if (track.lyric) {
    return { lyric: track.lyric };
  }

  if (track.source === 'navidrome' && navidrome?.enabled && navidrome.serverUrl.trim()) {
    const res = await fetchNavidromeLyric(navidrome, track);
    if (res.lyric) return res;
  }

  const orderedScripts = [...activeScripts]
    .filter((s) => s.enabled)
    .sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0));

  for (const script of orderedScripts) {
    try {
      const res = await callSandboxRequest(script.id, track.source, 'lyric', {
        musicInfo: {
          id: track.sourceId,
          songmid: track.sourceId,
          name: track.title,
          singer: track.artist,
        },
      });
      const parsed = JSON.parse(res) as string | { lyric?: string; tlyric?: string };
      if (typeof parsed === 'string' && parsed.trim()) {
        return { lyric: parsed };
      }
      if (parsed && typeof parsed === 'object' && parsed.lyric) {
        return { lyric: parsed.lyric, tlyric: parsed.tlyric };
      }
    } catch {
      // ignore
    }
  }

  if (backend.enabled && backend.baseUrl.trim() && track.source !== 'local' && track.source !== 'direct') {
    const base = normalizeBackendBase(backend.baseUrl);
    const srcKey = track.source === 'backend' ? backend.defaultSourceKey || 'wy' : track.source;
    try {
      const resp = await fetch(
        `${base}/lyric/${encodeURIComponent(srcKey)}/${encodeURIComponent(track.sourceId)}`,
        { headers: buildBackendHeaders(backend) }
      );
      if (resp.ok) {
        const data = (await resp.json()) as { lyric?: string; tlyric?: string; lrc?: string };
        if (data.lyric || data.lrc) {
          return { lyric: data.lyric ?? data.lrc ?? '', tlyric: data.tlyric };
        }
      }
    } catch {
      // ignore
    }
  }

  return builtinFetchLyric(track);
}

function normalizeTrackResult(raw: Record<string, unknown>, defaultSource: string): TrackItem {
  const source = String(raw.source || defaultSource);
  const sourceId = String(raw.songmid ?? raw.id ?? raw.mid ?? raw.hash ?? Math.random().toString(36).slice(2));
  const title = String(raw.name ?? raw.title ?? '未知曲目');
  const artist = String(raw.singer ?? raw.artist ?? '未知歌手');
  const album = String(raw.albumName ?? raw.album ?? '');
  const durationMs =
    typeof raw.durationMs === 'number'
      ? raw.durationMs
      : typeof raw.duration === 'number'
        ? raw.duration * 1000
        : 0;
  const coverUrl = (raw.img ?? raw.pic ?? raw.coverUrl) as string | undefined;
  const directUrl = (raw.url ?? raw.directUrl) as string | undefined;
  const qualities = Array.isArray(raw.qualities)
    ? (raw.qualities as QualityType[])
    : (['128k', '320k', 'flac'] as QualityType[]);

  return {
    id: `${source}:${sourceId}`,
    source,
    sourceId,
    title,
    artist,
    album,
    durationMs,
    coverUrl,
    directUrl,
    qualities,
  };
}
