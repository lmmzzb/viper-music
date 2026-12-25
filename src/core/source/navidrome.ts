import { lxCryptoUtils } from './lxUtils';
import type { NavidromeConfig, QualityType, TrackItem } from '../types';

interface SubsonicSong {
  id: string;
  title: string;
  artist?: string;
  album?: string;
  duration?: number;
  coverArt?: string;
  suffix?: string;
  bitRate?: number;
  contentType?: string;
}

export interface NavidromePlaylistSummary {
  id: string;
  name: string;
  comment?: string;
  songCount: number;
  coverArt?: string;
}

function buildAuthParams(cfg: NavidromeConfig): string {
  const salt = Array.from(lxCryptoUtils.randomBytes(6))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const token = lxCryptoUtils.md5(`${cfg.password}${salt}`);
  const params = new URLSearchParams({
    u: cfg.username.trim(),
    t: token,
    s: salt,
    v: '1.16.1',
    c: 'viper-music',
    f: 'json',
  });
  return params.toString();
}

function baseUrl(cfg: NavidromeConfig): string {
  return cfg.serverUrl.trim().replace(/\/+$/, '');
}

function buildRestUrl(cfg: NavidromeConfig, endpoint: string, extra?: Record<string, string>): string {
  const base = `${baseUrl(cfg)}/rest/${endpoint}?${buildAuthParams(cfg)}`;
  if (!extra) return base;
  const q = new URLSearchParams(extra).toString();
  return `${base}&${q}`;
}

function assertSubsonicOk<
  T extends { status?: string; error?: { code?: number; message?: string } },
>(json: { 'subsonic-response'?: T }): T {
  const sr = json['subsonic-response'];
  if (!sr) throw new Error('响应不是有效的 Subsonic/Navidrome JSON');
  if (sr.status !== 'ok') {
    throw new Error(sr.error?.message || `Subsonic 错误 (code: ${sr.error?.code ?? 'unknown'})`);
  }
  return sr;
}

function mapSong(cfg: NavidromeConfig, song: SubsonicSong): TrackItem {
  const coverUrl = song.coverArt
    ? buildRestUrl(cfg, 'getCoverArt', { id: song.coverArt, size: '600' })
    : undefined;
  const streamUrl = buildRestUrl(cfg, 'stream', { id: song.id });
  const isLossless =
    song.suffix?.toLowerCase() === 'flac' ||
    song.suffix?.toLowerCase() === 'alac' ||
    song.suffix?.toLowerCase() === 'wav';

  return {
    id: `navidrome:${song.id}`,
    source: 'navidrome',
    sourceId: song.id,
    title: song.title || '未知曲目',
    artist: song.artist || '未知歌手',
    album: song.album || (song.suffix ? song.suffix.toUpperCase() : 'Navidrome'),
    durationMs: (song.duration ?? 0) * 1000,
    coverUrl,
    directUrl: streamUrl,
    qualities: isLossless
      ? (['128k', '320k', 'flac', 'flac24bit'] as QualityType[])
      : (['128k', '320k'] as QualityType[]),
    extraMeta: {
      suffix: song.suffix ?? '',
      bitRate: String(song.bitRate ?? 0),
    },
  };
}

export async function testNavidromeConnection(cfg: NavidromeConfig): Promise<string> {
  if (!cfg.serverUrl.trim() || !cfg.username.trim()) {
    throw new Error('请填写 Navidrome 服务器地址与用户名');
  }
  const resp = await fetch(buildRestUrl(cfg, 'ping'));
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const data = (await resp.json()) as {
    'subsonic-response'?: {
      status?: string;
      type?: string;
      serverVersion?: string;
      error?: { code?: number; message?: string };
    };
  };
  const sr = assertSubsonicOk(data);
  return `${sr.type || 'Subsonic'} ${sr.serverVersion || ''}`.trim();
}

export async function searchNavidromeTracks(
  cfg: NavidromeConfig,
  keyword: string
): Promise<TrackItem[]> {
  if (!cfg.enabled || !cfg.serverUrl.trim()) return [];
  const url = buildRestUrl(cfg, 'search3', {
    query: keyword,
    songCount: '30',
    albumCount: '0',
    artistCount: '0',
  });
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`Navidrome 搜索返回 HTTP ${resp.status}`);
  const data = (await resp.json()) as {
    'subsonic-response'?: {
      status?: string;
      searchResult3?: { song?: SubsonicSong[] };
      error?: { code?: number; message?: string };
    };
  };
  const sr = assertSubsonicOk(data);
  return (sr.searchResult3?.song ?? []).map((s) => mapSong(cfg, s));
}

export async function getNavidromePlaylists(
  cfg: NavidromeConfig
): Promise<NavidromePlaylistSummary[]> {
  const url = buildRestUrl(cfg, 'getPlaylists');
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`获取 Navidrome 歌单失败: HTTP ${resp.status}`);
  const data = (await resp.json()) as {
    'subsonic-response'?: {
      status?: string;
      playlists?: { playlist?: NavidromePlaylistSummary[] };
      error?: { code?: number; message?: string };
    };
  };
  const sr = assertSubsonicOk(data);
  return sr.playlists?.playlist ?? [];
}

export async function getNavidromePlaylistTracks(
  cfg: NavidromeConfig,
  playlistId: string
): Promise<TrackItem[]> {
  const url = buildRestUrl(cfg, 'getPlaylist', { id: playlistId });
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`读取 Navidrome 歌单详情失败: HTTP ${resp.status}`);
  const data = (await resp.json()) as {
    'subsonic-response'?: {
      status?: string;
      playlist?: { entry?: SubsonicSong[] };
      error?: { code?: number; message?: string };
    };
  };
  const sr = assertSubsonicOk(data);
  return (sr.playlist?.entry ?? []).map((s) => mapSong(cfg, s));
}

export function buildNavidromeStreamUrl(
  cfg: NavidromeConfig,
  songId: string,
  quality: QualityType
): string {
  const extra: Record<string, string> = { id: songId };
  if (quality === '128k') {
    extra.maxBitRate = '128';
  } else if (quality === '320k') {
    extra.maxBitRate = '320';
  }
  return buildRestUrl(cfg, 'stream', extra);
}

export async function fetchNavidromeLyric(
  cfg: NavidromeConfig,
  track: TrackItem
): Promise<{ lyric: string; tlyric?: string }> {
  if (!cfg.enabled || !cfg.serverUrl.trim()) return { lyric: '' };
  // Try OpenSubsonic structured lyrics first, fall back to classic getLyrics
  try {
    const resp = await fetch(buildRestUrl(cfg, 'getLyricsBySongId', { id: track.sourceId }));
    if (resp.ok) {
      const data = (await resp.json()) as {
        'subsonic-response'?: {
          status?: string;
          lyricsList?: {
            structuredLyrics?: {
              synced?: boolean;
              line?: { start?: number; value?: string }[];
            }[];
          };
        };
      };
      const sl = data['subsonic-response']?.lyricsList?.structuredLyrics?.[0];
      if (sl?.line?.length) {
        const lrc = sl.line
          .map((l) => {
            const ms = l.start ?? 0;
            const m = Math.floor(ms / 60_000);
            const s = Math.floor((ms % 60_000) / 1000);
            const cs = Math.floor((ms % 1000) / 10);
            return `[${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}]${l.value ?? ''}`;
          })
          .join('\n');
        return { lyric: lrc };
      }
    }
  } catch {
    // fallback below
  }

  try {
    const resp = await fetch(
      buildRestUrl(cfg, 'getLyrics', { artist: track.artist, title: track.title })
    );
    if (resp.ok) {
      const data = (await resp.json()) as {
        'subsonic-response'?: {
          lyrics?: { value?: string };
        };
      };
      const val = data['subsonic-response']?.lyrics?.value;
      if (val) return { lyric: val };
    }
  } catch {
    // ignore
  }
  return { lyric: '' };
}
