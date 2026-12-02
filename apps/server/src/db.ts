import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { logger } from './logger';

export type DB = Database.Database;

interface Migration {
  version: number;
  name: string;
  sql: string;
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'init',
    sql: `
CREATE TABLE IF NOT EXISTS app_meta (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash   TEXT PRIMARY KEY,
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  ip           TEXT,
  user_agent   TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS library_roots (
  id         TEXT PRIMARY KEY,
  label      TEXT NOT NULL,
  path       TEXT NOT NULL UNIQUE,
  writable   INTEGER NOT NULL DEFAULT 0,
  enabled    INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS categories (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL UNIQUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS library_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  source_key  TEXT NOT NULL,
  comic_id    TEXT NOT NULL,
  title       TEXT NOT NULL,
  subtitle    TEXT NOT NULL DEFAULT '',
  cover       TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  tags        TEXT NOT NULL DEFAULT '[]',
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  added_at    INTEGER NOT NULL,
  last_read_at INTEGER,
  UNIQUE (source_key, comic_id)
);
CREATE INDEX IF NOT EXISTS idx_library_category ON library_items(category_id, sort_order, id);
CREATE INDEX IF NOT EXISTS idx_library_added    ON library_items(added_at DESC);

CREATE TABLE IF NOT EXISTS local_comics (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  root_id        TEXT NOT NULL REFERENCES library_roots(id) ON DELETE CASCADE,
  rel_path       TEXT NOT NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('dir','archive')),
  archive_format TEXT CHECK (archive_format IN ('zip','cbz','7z','cb7') OR archive_format IS NULL),
  title          TEXT NOT NULL,
  subtitle       TEXT NOT NULL DEFAULT '',
  tags           TEXT NOT NULL DEFAULT '[]',
  cover_rel      TEXT NOT NULL DEFAULT '',
  has_chapters   INTEGER NOT NULL DEFAULT 0,
  page_count     INTEGER,
  size_bytes     INTEGER NOT NULL DEFAULT 0,
  mtime          INTEGER NOT NULL,
  fingerprint    TEXT,
  source_key     TEXT,
  comic_id       TEXT,
  scanned_at     INTEGER NOT NULL,
  missing        INTEGER NOT NULL DEFAULT 0,
  UNIQUE (root_id, rel_path)
);
CREATE INDEX IF NOT EXISTS idx_local_root   ON local_comics(root_id, title);
CREATE INDEX IF NOT EXISTS idx_local_source ON local_comics(source_key, comic_id);
CREATE INDEX IF NOT EXISTS idx_local_mtime  ON local_comics(mtime DESC);

CREATE TABLE IF NOT EXISTS local_chapters (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  local_comic_id INTEGER NOT NULL REFERENCES local_comics(id) ON DELETE CASCADE,
  chapter_key    TEXT NOT NULL,
  title          TEXT NOT NULL,
  rel_path       TEXT NOT NULL DEFAULT '',
  sort_index     INTEGER NOT NULL,
  page_count     INTEGER,
  mtime          INTEGER,
  UNIQUE (local_comic_id, chapter_key)
);
CREATE INDEX IF NOT EXISTS idx_local_chapters ON local_chapters(local_comic_id, sort_index);

CREATE TABLE IF NOT EXISTS reading_progress (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  source_key    TEXT NOT NULL,
  comic_id      TEXT NOT NULL,
  title         TEXT NOT NULL,
  subtitle      TEXT NOT NULL DEFAULT '',
  cover         TEXT NOT NULL DEFAULT '',
  chapter_id    TEXT,
  chapter_index INTEGER,
  page          INTEGER NOT NULL DEFAULT 1,
  total_pages   INTEGER,
  read_chapters TEXT NOT NULL DEFAULT '[]',
  updated_at    INTEGER NOT NULL,
  UNIQUE (source_key, comic_id)
);
CREATE INDEX IF NOT EXISTS idx_progress_updated ON reading_progress(updated_at DESC);

CREATE TABLE IF NOT EXISTS download_tasks (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  source_key      TEXT NOT NULL,
  comic_id        TEXT NOT NULL,
  comic_title     TEXT NOT NULL,
  cover_url       TEXT,
  root_id         TEXT NOT NULL REFERENCES library_roots(id),
  target_rel_path TEXT,
  status          TEXT NOT NULL CHECK (status IN ('queued','running','paused','error','done','canceled')),
  priority        INTEGER NOT NULL DEFAULT 0,
  chapters_total  INTEGER NOT NULL DEFAULT 0,
  chapters_done   INTEGER NOT NULL DEFAULT 0,
  pages_total     INTEGER NOT NULL DEFAULT 0,
  pages_done      INTEGER NOT NULL DEFAULT 0,
  error           TEXT,
  created_at      INTEGER NOT NULL,
  started_at      INTEGER,
  finished_at     INTEGER,
  updated_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_queue ON download_tasks(status, priority DESC, created_at);
CREATE INDEX IF NOT EXISTS idx_tasks_comic ON download_tasks(source_key, comic_id);

CREATE TABLE IF NOT EXISTS download_chapters (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id       INTEGER NOT NULL REFERENCES download_tasks(id) ON DELETE CASCADE,
  chapter_id    TEXT NOT NULL,
  chapter_title TEXT NOT NULL,
  sort_index    INTEGER NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('pending','running','done','error','skipped')),
  pages_total   INTEGER,
  pages_done    INTEGER NOT NULL DEFAULT 0,
  error         TEXT,
  updated_at    INTEGER NOT NULL,
  UNIQUE (task_id, chapter_id)
);

CREATE TABLE IF NOT EXISTS sources (
  key         TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  version     TEXT NOT NULL,
  url         TEXT NOT NULL DEFAULT '',
  file_name   TEXT NOT NULL,
  enabled     INTEGER NOT NULL DEFAULT 1,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  imported_at INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  last_error  TEXT
);
`,
  },
];

export function openDatabase(dbFile: string): DB {
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  const db = new Database(dbFile);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('temp_store = MEMORY');
  migrate(db);
  return db;
}

export function migrate(db: DB): void {
  const current = Number(db.pragma('user_version', { simple: true }) ?? 0);
  const pending = MIGRATIONS.filter((m) => m.version > current).sort((a, b) => a.version - b.version);
  for (const m of pending) {
    const run = db.transaction(() => {
      db.exec(m.sql);
      db.pragma(`user_version = ${m.version}`);
    });
    run();
    logger.info('db', `迁移 ${m.version} (${m.name}) 完成`);
  }
}

export function getMeta(db: DB, key: string): string | null {
  const row = db.prepare('SELECT value FROM app_meta WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? row.value : null;
}

export function setMeta(db: DB, key: string, value: string): void {
  db.prepare(
    'INSERT INTO app_meta(key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
  ).run(key, value, Date.now());
}
