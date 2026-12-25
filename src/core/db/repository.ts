import type { SQLiteDatabase } from 'expo-sqlite';

import type { DspConfigPayload } from '../../../modules/viper-audio/src';
import type {
  CustomSourceItem,
  DspPresetItem,
  IrsFileItem,
  PlaylistItem,
  QualityType,
  RouteBindingItem,
  TrackItem,
} from '../types';
import { FAVORITES_PLAYLIST_ID } from './schema';

interface TrackRow {
  id: string;
  source: string;
  source_id: string;
  title: string;
  artist: string;
  album: string;
  duration_ms: number;
  cover_url: string | null;
  lyric: string | null;
  direct_url: string | null;
  headers_json: string | null;
  extra_meta_json: string | null;
  local_path: string | null;
  qualities_json: string | null;
  created_at: number;
}

function mapTrackRow(row: TrackRow): TrackItem {
  let headers: Record<string, string> | undefined;
  let extraMeta: Record<string, string> | undefined;
  let qualities: QualityType[] | undefined;
  if (row.headers_json) {
    try {
      headers = JSON.parse(row.headers_json) as Record<string, string>;
    } catch {
      headers = undefined;
    }
  }
  if (row.extra_meta_json) {
    try {
      extraMeta = JSON.parse(row.extra_meta_json) as Record<string, string>;
    } catch {
      extraMeta = undefined;
    }
  }
  if (row.qualities_json) {
    try {
      qualities = JSON.parse(row.qualities_json) as QualityType[];
    } catch {
      qualities = undefined;
    }
  }
  return {
    id: row.id,
    source: row.source,
    sourceId: row.source_id,
    title: row.title,
    artist: row.artist,
    album: row.album,
    durationMs: row.duration_ms,
    coverUrl: row.cover_url ?? undefined,
    lyric: row.lyric ?? undefined,
    directUrl: row.direct_url ?? undefined,
    headers,
    extraMeta,
    localPath: row.local_path ?? undefined,
    qualities,
    createdAt: row.created_at,
  };
}

export async function upsertTrack(db: SQLiteDatabase, track: TrackItem): Promise<void> {
  const now = track.createdAt ?? Date.now();
  await db.runAsync(
    `INSERT INTO tracks (
      id, source, source_id, title, artist, album, duration_ms,
      cover_url, lyric, direct_url, headers_json, extra_meta_json, local_path, qualities_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      artist = excluded.artist,
      album = excluded.album,
      duration_ms = CASE WHEN excluded.duration_ms > 0 THEN excluded.duration_ms ELSE tracks.duration_ms END,
      cover_url = COALESCE(excluded.cover_url, tracks.cover_url),
      lyric = COALESCE(excluded.lyric, tracks.lyric),
      direct_url = COALESCE(excluded.direct_url, tracks.direct_url),
      headers_json = COALESCE(excluded.headers_json, tracks.headers_json),
      extra_meta_json = COALESCE(excluded.extra_meta_json, tracks.extra_meta_json),
      local_path = COALESCE(excluded.local_path, tracks.local_path),
      qualities_json = COALESCE(excluded.qualities_json, tracks.qualities_json)`,
    track.id,
    track.source,
    track.sourceId,
    track.title,
    track.artist,
    track.album || '',
    track.durationMs || 0,
    track.coverUrl ?? null,
    track.lyric ?? null,
    track.directUrl ?? null,
    track.headers ? JSON.stringify(track.headers) : null,
    track.extraMeta ? JSON.stringify(track.extraMeta) : null,
    track.localPath ?? null,
    track.qualities ? JSON.stringify(track.qualities) : null,
    now
  );
}

export async function getPlaylists(db: SQLiteDatabase): Promise<PlaylistItem[]> {
  const rows = await db.getAllAsync<{
    id: string;
    name: string;
    description: string;
    cover_url: string | null;
    is_system_favorite: number;
    updated_at: number;
    track_count: number;
  }>(`
    SELECT p.id, p.name, p.description,
      COALESCE(p.cover_url, (
        SELECT t.cover_url FROM playlist_tracks pt
        JOIN tracks t ON t.id = pt.track_id
        WHERE pt.playlist_id = p.id AND t.cover_url IS NOT NULL
        ORDER BY pt.added_at DESC LIMIT 1
      )) AS cover_url,
      p.is_system_favorite, p.updated_at,
      (SELECT COUNT(*) FROM playlist_tracks pt2 WHERE pt2.playlist_id = p.id) AS track_count
    FROM playlists p
    ORDER BY p.is_system_favorite DESC, p.sort_order ASC, p.updated_at DESC
  `);

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    coverUrl: r.cover_url ?? undefined,
    isSystemFavorite: r.is_system_favorite === 1,
    trackCount: r.track_count,
    updatedAt: r.updated_at,
  }));
}

export async function createPlaylist(
  db: SQLiteDatabase,
  name: string,
  description = ''
): Promise<PlaylistItem> {
  const id = `pl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const now = Date.now();
  await db.runAsync(
    `INSERT INTO playlists (id, name, description, is_system_favorite, sort_order, updated_at)
     VALUES (?, ?, ?, 0, 10, ?)`,
    id,
    name.trim(),
    description.trim(),
    now
  );
  return {
    id,
    name: name.trim(),
    description: description.trim(),
    isSystemFavorite: false,
    trackCount: 0,
    updatedAt: now,
  };
}

export async function renamePlaylist(db: SQLiteDatabase, id: string, name: string): Promise<void> {
  await db.runAsync(
    'UPDATE playlists SET name = ?, updated_at = ? WHERE id = ? AND is_system_favorite = 0',
    name.trim(),
    Date.now(),
    id
  );
}

export async function deletePlaylist(db: SQLiteDatabase, id: string): Promise<void> {
  await db.runAsync('DELETE FROM playlists WHERE id = ? AND is_system_favorite = 0', id);
}

export async function getPlaylistTracks(db: SQLiteDatabase, playlistId: string): Promise<TrackItem[]> {
  const rows = await db.getAllAsync<TrackRow>(
    `SELECT t.* FROM playlist_tracks pt
     JOIN tracks t ON t.id = pt.track_id
     WHERE pt.playlist_id = ?
     ORDER BY pt.position ASC, pt.added_at DESC`,
    playlistId
  );
  return rows.map(mapTrackRow);
}

export async function addTrackToPlaylist(
  db: SQLiteDatabase,
  playlistId: string,
  track: TrackItem
): Promise<void> {
  await db.withTransactionAsync(async () => {
    await upsertTrack(db, track);
    const maxPos = await db.getFirstAsync<{ m: number | null }>(
      'SELECT MAX(position) AS m FROM playlist_tracks WHERE playlist_id = ?',
      playlistId
    );
    const nextPos = (maxPos?.m ?? 0) + 1;
    await db.runAsync(
      `INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_id, position, added_at)
       VALUES (?, ?, ?, ?)`,
      playlistId,
      track.id,
      nextPos,
      Date.now()
    );
    await db.runAsync('UPDATE playlists SET updated_at = ? WHERE id = ?', Date.now(), playlistId);
  });
}

export async function removeTrackFromPlaylist(
  db: SQLiteDatabase,
  playlistId: string,
  trackId: string
): Promise<void> {
  await db.runAsync(
    'DELETE FROM playlist_tracks WHERE playlist_id = ? AND track_id = ?',
    playlistId,
    trackId
  );
  await db.runAsync('UPDATE playlists SET updated_at = ? WHERE id = ?', Date.now(), playlistId);
}

export async function getFavoriteTrackIds(db: SQLiteDatabase): Promise<string[]> {
  const rows = await db.getAllAsync<{ track_id: string }>(
    'SELECT track_id FROM playlist_tracks WHERE playlist_id = ?',
    FAVORITES_PLAYLIST_ID
  );
  return rows.map((r) => r.track_id);
}

export async function recordPlayHistory(db: SQLiteDatabase, track: TrackItem): Promise<void> {
  await upsertTrack(db, track);
  await db.runAsync(
    `INSERT INTO play_history (track_id, played_at, play_count)
     VALUES (?, ?, 1)
     ON CONFLICT(track_id) DO UPDATE SET
       played_at = excluded.played_at,
       play_count = play_history.play_count + 1`,
    track.id,
    Date.now()
  );
}

export async function getRecentHistory(db: SQLiteDatabase, limit = 30): Promise<TrackItem[]> {
  const rows = await db.getAllAsync<TrackRow>(
    `SELECT t.* FROM play_history h
     JOIN tracks t ON t.id = h.track_id
     ORDER BY h.played_at DESC
     LIMIT ?`,
    limit
  );
  return rows.map(mapTrackRow);
}

export async function clearPlayHistory(db: SQLiteDatabase): Promise<void> {
  await db.runAsync('DELETE FROM play_history');
}

export async function getLocalTracks(db: SQLiteDatabase): Promise<TrackItem[]> {
  const rows = await db.getAllAsync<TrackRow>(
    `SELECT * FROM tracks WHERE source = 'local' ORDER BY created_at DESC`
  );
  return rows.map(mapTrackRow);
}

export async function deleteLocalTrack(db: SQLiteDatabase, trackId: string): Promise<void> {
  await db.runAsync('DELETE FROM tracks WHERE id = ? AND source = ?', trackId, 'local');
}

export async function getDspPresets(db: SQLiteDatabase): Promise<DspPresetItem[]> {
  const rows = await db.getAllAsync<{
    id: string;
    name: string;
    description: string;
    config_json: string;
    irs_file_id: string | null;
    is_builtin: number;
    updated_at: number;
  }>('SELECT * FROM dsp_presets ORDER BY is_builtin DESC, updated_at DESC');

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    config: JSON.parse(r.config_json) as DspConfigPayload,
    irsFileId: r.irs_file_id,
    isBuiltin: r.is_builtin === 1,
    updatedAt: r.updated_at,
  }));
}

export async function saveDspPreset(
  db: SQLiteDatabase,
  preset: Omit<DspPresetItem, 'id' | 'updatedAt'> & { id?: string }
): Promise<DspPresetItem> {
  const id = preset.id ?? `preset_${Date.now()}`;
  const now = Date.now();
  await db.runAsync(
    `INSERT INTO dsp_presets (id, name, description, config_json, irs_file_id, is_builtin, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       description = excluded.description,
       config_json = excluded.config_json,
       irs_file_id = excluded.irs_file_id,
       updated_at = excluded.updated_at`,
    id,
    preset.name,
    preset.description,
    JSON.stringify(preset.config),
    preset.irsFileId ?? null,
    preset.isBuiltin ? 1 : 0,
    now
  );
  return {
    id,
    name: preset.name,
    description: preset.description,
    config: preset.config,
    irsFileId: preset.irsFileId,
    isBuiltin: preset.isBuiltin,
    updatedAt: now,
  };
}

export async function deleteDspPreset(db: SQLiteDatabase, id: string): Promise<void> {
  await db.runAsync('DELETE FROM dsp_presets WHERE id = ? AND is_builtin = 0', id);
}

export async function getIrsFiles(db: SQLiteDatabase): Promise<IrsFileItem[]> {
  const rows = await db.getAllAsync<{
    id: string;
    name: string;
    file_path: string;
    added_at: number;
  }>('SELECT * FROM irs_files ORDER BY added_at DESC');
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    filePath: r.file_path,
    addedAt: r.added_at,
  }));
}

export async function addIrsFile(db: SQLiteDatabase, item: IrsFileItem): Promise<void> {
  await db.runAsync(
    `INSERT OR REPLACE INTO irs_files (id, name, file_path, added_at) VALUES (?, ?, ?, ?)`,
    item.id,
    item.name,
    item.filePath,
    item.addedAt
  );
}

export async function deleteIrsFile(db: SQLiteDatabase, id: string): Promise<void> {
  await db.runAsync('DELETE FROM irs_files WHERE id = ?', id);
}

export async function getRouteBindings(db: SQLiteDatabase): Promise<RouteBindingItem[]> {
  const rows = await db.getAllAsync<{
    route_key: string;
    display_name: string;
    preset_id: string;
  }>('SELECT * FROM route_bindings');
  return rows.map((r) => ({
    routeKey: r.route_key,
    displayName: r.display_name,
    presetId: r.preset_id,
  }));
}

export async function upsertRouteBinding(
  db: SQLiteDatabase,
  binding: RouteBindingItem
): Promise<void> {
  await db.runAsync(
    `INSERT OR REPLACE INTO route_bindings (route_key, display_name, preset_id) VALUES (?, ?, ?)`,
    binding.routeKey,
    binding.displayName,
    binding.presetId
  );
}

export async function deleteRouteBinding(db: SQLiteDatabase, routeKey: string): Promise<void> {
  await db.runAsync('DELETE FROM route_bindings WHERE route_key = ?', routeKey);
}

export async function getCustomSources(db: SQLiteDatabase): Promise<CustomSourceItem[]> {
  const rows = await db.getAllAsync<{
    id: string;
    name: string;
    version: string;
    description: string;
    script_code: string;
    source_url: string | null;
    enabled: number;
    priority: number;
    sources_json: string;
    updated_at: number;
  }>('SELECT * FROM custom_sources ORDER BY priority ASC, updated_at DESC');

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    version: r.version,
    description: r.description,
    scriptCode: r.script_code,
    sourceUrl: r.source_url ?? undefined,
    enabled: r.enabled === 1,
    priority: r.priority ?? 0,
    sourcesJson: r.sources_json,
    updatedAt: r.updated_at,
  }));
}

export async function saveCustomSource(db: SQLiteDatabase, src: CustomSourceItem): Promise<void> {
  await db.runAsync(
    `INSERT OR REPLACE INTO custom_sources (id, name, version, description, script_code, source_url, enabled, priority, sources_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    src.id,
    src.name,
    src.version,
    src.description,
    src.scriptCode,
    src.sourceUrl ?? null,
    src.enabled ? 1 : 0,
    src.priority ?? 0,
    src.sourcesJson,
    src.updatedAt
  );
}

export async function updateCustomSourcePriorities(
  db: SQLiteDatabase,
  orderedIds: string[]
): Promise<void> {
  await db.withTransactionAsync(async () => {
    for (let i = 0; i < orderedIds.length; i++) {
      await db.runAsync(
        'UPDATE custom_sources SET priority = ? WHERE id = ?',
        i,
        orderedIds[i]
      );
    }
  });
}

export async function deleteCustomSource(db: SQLiteDatabase, id: string): Promise<void> {
  await db.runAsync('DELETE FROM custom_sources WHERE id = ?', id);
}

export async function exportFullBackupJson(db: SQLiteDatabase): Promise<string> {
  const playlists = await getPlaylists(db);
  const playlistEntries: Record<string, TrackItem[]> = {};
  for (const pl of playlists) {
    playlistEntries[pl.id] = await getPlaylistTracks(db, pl.id);
  }
  const presets = (await getDspPresets(db)).filter((p) => !p.isBuiltin);
  const routeBindings = await getRouteBindings(db);
  return JSON.stringify(
    {
      schemaVersion: 1,
      exportedAt: Date.now(),
      playlists,
      playlistTracks: playlistEntries,
      customPresets: presets,
      routeBindings,
    },
    null,
    2
  );
}

export async function importFullBackupJson(db: SQLiteDatabase, rawJson: string): Promise<void> {
  const data = JSON.parse(rawJson) as {
    playlists?: PlaylistItem[];
    playlistTracks?: Record<string, TrackItem[]>;
    customPresets?: DspPresetItem[];
    routeBindings?: RouteBindingItem[];
  };

  await db.withTransactionAsync(async () => {
    for (const pl of data.playlists ?? []) {
      await db.runAsync(
        `INSERT INTO playlists (id, name, description, cover_url, is_system_favorite, sort_order, updated_at)
         VALUES (?, ?, ?, ?, ?, 10, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, updated_at = excluded.updated_at`,
        pl.id,
        pl.name,
        pl.description ?? '',
        pl.coverUrl ?? null,
        pl.isSystemFavorite ? 1 : 0,
        pl.updatedAt ?? Date.now()
      );
    }

    for (const [playlistId, tracks] of Object.entries(data.playlistTracks ?? {})) {
      let pos = 1;
      for (const track of tracks) {
        await upsertTrack(db, track);
        await db.runAsync(
          `INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_id, position, added_at)
           VALUES (?, ?, ?, ?)`,
          playlistId,
          track.id,
          pos++,
          Date.now()
        );
      }
    }

    for (const preset of data.customPresets ?? []) {
      await db.runAsync(
        `INSERT OR REPLACE INTO dsp_presets (id, name, description, config_json, irs_file_id, is_builtin, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, ?)`,
        preset.id,
        preset.name,
        preset.description ?? '',
        JSON.stringify(preset.config),
        preset.irsFileId ?? null,
        preset.updatedAt ?? Date.now()
      );
    }

    for (const rb of data.routeBindings ?? []) {
      await db.runAsync(
        `INSERT OR REPLACE INTO route_bindings (route_key, display_name, preset_id) VALUES (?, ?, ?)`,
        rb.routeKey,
        rb.displayName,
        rb.presetId
      );
    }
  });
}
