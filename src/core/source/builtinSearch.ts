import { Platform } from 'react-native';

import type { QualityType, TrackItem } from '../types';

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\\+u([0-9a-fA-F]{4})/g, (_, hex: string) =>
      String.fromCharCode(parseInt(hex, 16))
    )
    .trim();
}

function buildSearchUrl(targetUrl: string): string {
  if (Platform.OS === 'web') {
    return `/__music_proxy?url=${encodeURIComponent(targetUrl)}`;
  }
  return targetUrl;
}

function commonHeaders(referer?: string): Record<string, string> {
  if (Platform.OS === 'web') {
    return { Accept: 'application/json, text/plain, */*' };
  }
  const h: Record<string, string> = {
    'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
    Accept: 'application/json, text/plain, */*',
  };
  if (referer) h.Referer = referer;
  return h;
}

async function searchNetease(keyword: string): Promise<TrackItem[]> {
  const url = `https://music.163.com/api/search/get/web?s=${encodeURIComponent(keyword)}&type=1&limit=25`;
  const resp = await fetch(buildSearchUrl(url), {
    headers: commonHeaders('https://music.163.com/'),
  });
  if (!resp.ok) throw new Error(`网易云搜索返回 HTTP ${resp.status}`);
  const data = (await resp.json()) as {
    result?: {
      songs?: {
        id: number;
        name: string;
        duration?: number;
        artists?: { name: string }[];
        album?: { name?: string };
      }[];
    };
  };
  const songs = data.result?.songs ?? [];
  return songs.map((s) => ({
    id: `wy:${s.id}`,
    source: 'wy',
    sourceId: String(s.id),
    title: s.name || '未知曲目',
    artist: (s.artists ?? []).map((a) => a.name).join(' / ') || '未知歌手',
    album: s.album?.name ?? '',
    durationMs: s.duration ?? 0,
    qualities: ['128k', '320k', 'flac', 'flac24bit'] as QualityType[],
  }));
}

async function searchKugou(keyword: string): Promise<TrackItem[]> {
  const url = `https://songsearch.kugou.com/song_search_v2?keyword=${encodeURIComponent(keyword)}&page=1&pagesize=25&platform=WebFilter`;
  const resp = await fetch(buildSearchUrl(url), {
    headers: commonHeaders('https://www.kugou.com/'),
  });
  if (!resp.ok) throw new Error(`酷狗搜索返回 HTTP ${resp.status}`);
  const data = (await resp.json()) as {
    data?: {
      lists?: {
        SongName?: string;
        SingerName?: string;
        AlbumName?: string;
        Duration?: number;
        FileHash?: string;
        HQFileHash?: string;
        SQFileHash?: string;
        Image?: string;
      }[];
    };
  };
  const lists = data.data?.lists ?? [];
  return lists
    .filter((item) => item.FileHash || item.HQFileHash || item.SQFileHash)
    .map((item) => {
      const primaryHash = item.FileHash || item.HQFileHash || item.SQFileHash || '';
      const coverUrl = item.Image ? item.Image.replace('{size}', '400') : undefined;
      return {
        id: `kg:${primaryHash}`,
        source: 'kg',
        sourceId: primaryHash,
        title: decodeHtmlEntities(item.SongName || '未知曲目'),
        artist: decodeHtmlEntities(item.SingerName || '未知歌手'),
        album: decodeHtmlEntities(item.AlbumName || ''),
        durationMs: (item.Duration ?? 0) * 1000,
        coverUrl,
        qualities: ['128k', '320k', 'flac', 'flac24bit'] as QualityType[],
        extraMeta: {
          hash: primaryHash,
          ...(item.FileHash ? { FileHash: item.FileHash } : {}),
          ...(item.HQFileHash ? { HQFileHash: item.HQFileHash } : {}),
          ...(item.SQFileHash ? { SQFileHash: item.SQFileHash } : {}),
        },
      };
    });
}

async function searchQQ(keyword: string): Promise<TrackItem[]> {
  const url = `https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?key=${encodeURIComponent(keyword)}&format=json`;
  const resp = await fetch(buildSearchUrl(url), {
    headers: commonHeaders('https://y.qq.com/'),
  });
  if (!resp.ok) throw new Error(`QQ音乐搜索返回 HTTP ${resp.status}`);
  const data = (await resp.json()) as {
    data?: {
      song?: {
        itemlist?: {
          id?: string;
          mid?: string;
          name?: string;
          singer?: string;
        }[];
      };
    };
  };
  const items = data.data?.song?.itemlist ?? [];
  return items
    .filter((it) => it.mid || it.id)
    .map((it) => {
      const mid = it.mid || it.id || '';
      return {
        id: `tx:${mid}`,
        source: 'tx',
        sourceId: mid,
        title: decodeHtmlEntities(it.name || '未知曲目'),
        artist: decodeHtmlEntities(it.singer || '未知歌手'),
        album: '',
        durationMs: 0,
        qualities: ['128k', '320k', 'flac', 'flac24bit'] as QualityType[],
        extraMeta: {
          songmid: mid,
          ...(it.id ? { songid: it.id } : {}),
        },
      };
    });
}

function parseKuwoResponse(raw: string): TrackItem[] {
  const listStart = raw.indexOf("'abslist':[");
  const slice = listStart >= 0 ? raw.slice(listStart) : raw;
  const blocks = slice.split("{'AARTIST':").slice(1);
  const results: TrackItem[] = [];

  const grab = (block: string, key: string) => {
    const m = block.match(new RegExp(`'${key}':'([^']*)'`));
    return m ? decodeHtmlEntities(m[1]) : '';
  };

  for (const b of blocks) {
    const rawRid = grab(b, 'MUSICRID') || grab(b, 'DC_TARGETID');
    const rid = rawRid.replace(/^MUSIC_/, '').trim();
    if (!rid) continue;
    const title = grab(b, 'SONGNAME') || grab(b, 'NAME') || '未知曲目';
    const artist = grab(b, 'ARTIST') || '未知歌手';
    const album = grab(b, 'ALBUM');
    const durSec = Number(grab(b, 'DURATION') || 0);
    results.push({
      id: `kw:${rid}`,
      source: 'kw',
      sourceId: rid,
      title,
      artist,
      album,
      durationMs: Number.isFinite(durSec) ? durSec * 1000 : 0,
      qualities: ['128k', '320k', 'flac', 'flac24bit'] as QualityType[],
      extraMeta: { rid },
    });
  }
  return results;
}

async function searchKuwo(keyword: string): Promise<TrackItem[]> {
  const url = `https://search.kuwo.cn/r.s?all=${encodeURIComponent(keyword)}&ft=music&itemset=web_2013&client=kt&pn=0&rn=25&rformat=json&encoding=utf8`;
  const resp = await fetch(buildSearchUrl(url), {
    headers: commonHeaders('https://www.kuwo.cn/'),
  });
  if (!resp.ok) throw new Error(`酷我搜索返回 HTTP ${resp.status}`);
  const text = await resp.text();
  return parseKuwoResponse(text);
}

async function searchItunes(keyword: string): Promise<TrackItem[]> {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(keyword)}&media=music&entity=song&limit=25&country=hk`;
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`iTunes 搜索返回 HTTP ${resp.status}`);
  const data = (await resp.json()) as {
    results?: {
      trackId: number;
      trackName?: string;
      artistName?: string;
      collectionName?: string;
      artworkUrl100?: string;
      previewUrl?: string;
      trackTimeMillis?: number;
    }[];
  };
  return (data.results ?? [])
    .filter((it) => Boolean(it.previewUrl))
    .map((it) => ({
      id: `itunes:${it.trackId}`,
      source: 'itunes',
      sourceId: String(it.trackId),
      title: it.trackName || '未知曲目',
      artist: it.artistName || '未知歌手',
      album: it.collectionName ? `${it.collectionName} (30s 试听)` : 'Apple 30s 试听',
      durationMs: 30_000,
      coverUrl: it.artworkUrl100?.replace('100x100bb', '600x600bb'),
      directUrl: it.previewUrl,
      qualities: ['128k', '320k'] as QualityType[],
    }));
}

async function searchAudius(keyword: string): Promise<TrackItem[]> {
  const url = `https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(keyword)}&app_name=viper_music`;
  const resp = await fetch(buildSearchUrl(url), {
    headers: commonHeaders(),
  });
  if (!resp.ok) throw new Error(`Audius 搜索返回 HTTP ${resp.status}`);
  const data = (await resp.json()) as {
    data?: {
      id: string;
      title?: string;
      duration?: number;
      user?: { name?: string };
      artwork?: { '480x480'?: string; '150x150'?: string };
    }[];
  };
  return (data.data ?? []).map((it) => ({
    id: `audius:${it.id}`,
    source: 'audius',
    sourceId: it.id,
    title: it.title || '未知曲目',
    artist: it.user?.name || 'Audius Artist',
    album: 'Audius 开放曲库 (整首)',
    durationMs: (it.duration ?? 0) * 1000,
    coverUrl: it.artwork?.['480x480'] ?? it.artwork?.['150x150'],
    directUrl: `https://api.audius.co/v1/tracks/${encodeURIComponent(it.id)}/stream?app_name=viper_music`,
    qualities: ['128k', '320k'] as QualityType[],
  }));
}

export async function builtinSearchTracks(
  keyword: string,
  sourceKey: string
): Promise<TrackItem[]> {
  switch (sourceKey) {
    case 'itunes':
      return searchItunes(keyword);
    case 'audius':
      return searchAudius(keyword);
    case 'wy':
      return searchNetease(keyword);
    case 'kg':
      return searchKugou(keyword);
    case 'tx':
      return searchQQ(keyword);
    case 'kw':
      return searchKuwo(keyword);
    default:
      return searchItunes(keyword);
  }
}

export async function builtinFetchLyric(
  track: TrackItem
): Promise<{ lyric: string; tlyric?: string }> {
  if (track.source !== 'wy') return { lyric: '' };
  const url = `https://music.163.com/api/song/lyric?id=${encodeURIComponent(track.sourceId)}&lv=1&tv=-1`;
  try {
    const resp = await fetch(buildSearchUrl(url), {
      headers: commonHeaders('https://music.163.com/'),
    });
    if (!resp.ok) return { lyric: '' };
    const data = (await resp.json()) as {
      lrc?: { lyric?: string };
      tlyric?: { lyric?: string };
    };
    return {
      lyric: data.lrc?.lyric ?? '',
      tlyric: data.tlyric?.lyric,
    };
  } catch {
    return { lyric: '' };
  }
}
