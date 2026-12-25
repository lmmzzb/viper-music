import type { SQLiteDatabase } from 'expo-sqlite';

import { BUILTIN_DSP_PRESETS } from '../dsp/presets';

export const FAVORITES_PLAYLIST_ID = 'favorites';

export async function initializeDatabase(db: SQLiteDatabase): Promise<void> {
  try {
    await db.execAsync('PRAGMA journal_mode = WAL;');
  } catch {
    // Web wa-sqlite may not support WAL mode depending on VFS
  }
  await db.execAsync('PRAGMA foreign_keys = ON;');

  const versionRow = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  if (!versionRow) {
    throw new Error('Could not read SQLite user_version');
  }
  if (versionRow.user_version >= 4) {
    return;
  }

  await db.withTransactionAsync(async () => {
    if (versionRow.user_version < 1) {
      await db.execAsync(`
      CREATE TABLE IF NOT EXISTS tracks (
        id TEXT PRIMARY KEY NOT NULL,
        source TEXT NOT NULL,
        source_id TEXT NOT NULL,
        title TEXT NOT NULL,
        artist TEXT NOT NULL,
        album TEXT NOT NULL DEFAULT '',
        duration_ms INTEGER NOT NULL DEFAULT 0,
        cover_url TEXT,
        lyric TEXT,
        direct_url TEXT,
        headers_json TEXT,
        extra_meta_json TEXT,
        local_path TEXT,
        qualities_json TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS playlists (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        cover_url TEXT,
        is_system_favorite INTEGER NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS playlist_tracks (
        playlist_id TEXT NOT NULL,
        track_id TEXT NOT NULL,
        position INTEGER NOT NULL DEFAULT 0,
        added_at INTEGER NOT NULL,
        PRIMARY KEY (playlist_id, track_id),
        FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE,
        FOREIGN KEY (track_id) REFERENCES tracks(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS dsp_presets (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        config_json TEXT NOT NULL,
        irs_file_id TEXT,
        is_builtin INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS irs_files (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        file_path TEXT NOT NULL,
        added_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS route_bindings (
        route_key TEXT PRIMARY KEY NOT NULL,
        display_name TEXT NOT NULL,
        preset_id TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS play_history (
        track_id TEXT PRIMARY KEY NOT NULL,
        played_at INTEGER NOT NULL,
        play_count INTEGER NOT NULL DEFAULT 1,
        FOREIGN KEY (track_id) REFERENCES tracks(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS custom_sources (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        version TEXT NOT NULL DEFAULT '1.0.0',
        description TEXT NOT NULL DEFAULT '',
        script_code TEXT NOT NULL,
        source_url TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        priority INTEGER NOT NULL DEFAULT 0,
        sources_json TEXT NOT NULL DEFAULT '{}',
        updated_at INTEGER NOT NULL
      );
    `);

      const now = Date.now();
      await db.runAsync(
        `INSERT OR IGNORE INTO playlists (id, name, description, is_system_favorite, sort_order, updated_at)
         VALUES (?, ?, ?, 1, 0, ?)`,
        FAVORITES_PLAYLIST_ID,
        '我喜欢',
        '红心收藏的高品质曲目',
        now
      );

      for (const preset of BUILTIN_DSP_PRESETS) {
        await db.runAsync(
          `INSERT OR IGNORE INTO dsp_presets (id, name, description, config_json, is_builtin, updated_at)
           VALUES (?, ?, ?, ?, 1, ?)`,
          preset.id,
          preset.name,
          preset.description,
          JSON.stringify(preset.config),
          preset.updatedAt
        );
      }
    }

    if (versionRow.user_version === 1) {
      await db.execAsync('ALTER TABLE tracks ADD COLUMN extra_meta_json TEXT');
    }

    if (versionRow.user_version >= 1 && versionRow.user_version < 3) {
      await db.execAsync(
        'ALTER TABLE custom_sources ADD COLUMN priority INTEGER NOT NULL DEFAULT 0'
      );
    }

    if (versionRow.user_version >= 1 && versionRow.user_version < 4) {
      await db.execAsync('ALTER TABLE custom_sources ADD COLUMN source_url TEXT');
    }

    await db.execAsync('PRAGMA user_version = 4');
  });
}
