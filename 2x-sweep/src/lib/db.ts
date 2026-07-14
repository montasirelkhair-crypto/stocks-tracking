import * as SQLite from 'expo-sqlite';

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

export function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) dbPromise = openAndMigrate();
  return dbPromise;
}

async function openAndMigrate(): Promise<SQLite.SQLiteDatabase> {
  const db = await SQLite.openDatabaseAsync('twoxsweep.db');
  await db.execAsync(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS kv (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS http_cache (
      cache_key TEXT PRIMARY KEY,
      url TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sweeps (
      id TEXT PRIMARY KEY,
      started_at INTEGER NOT NULL,
      finished_at INTEGER NOT NULL,
      warnings TEXT NOT NULL,
      fear_greed TEXT,
      btc_price REAL,
      spy_price REAL
    );
    CREATE TABLE IF NOT EXISTS picks (
      id TEXT PRIMARY KEY,
      sweep_id TEXT NOT NULL,
      asset TEXT NOT NULL,
      symbol TEXT NOT NULL,
      name TEXT NOT NULL,
      ref_id TEXT NOT NULL,
      rank INTEGER NOT NULL,
      score REAL NOT NULL,
      entry_price REAL NOT NULL,
      currency TEXT NOT NULL,
      picked_at INTEGER NOT NULL,
      streak INTEGER NOT NULL DEFAULT 1,
      payload TEXT NOT NULL,
      r7 REAL,
      r30 REAL,
      r_max REAL,
      bench7 REAL,
      bench30 REAL,
      last_price REAL,
      last_price_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_picks_sweep ON picks (sweep_id);
    CREATE INDEX IF NOT EXISTS idx_picks_asset_time ON picks (asset, picked_at);
    CREATE INDEX IF NOT EXISTS idx_cache_created ON http_cache (created_at);
  `);
  return db;
}

export async function kvGet(key: string): Promise<string | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM kv WHERE key = ?',
    [key],
  );
  return row ? row.value : null;
}

export async function kvSet(key: string, value: string): Promise<void> {
  const db = await getDb();
  await db.runAsync('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', [key, value]);
}

export async function kvGetJson<T>(key: string): Promise<T | null> {
  try {
    const raw = await kvGet(key);
    return raw == null ? null : (JSON.parse(raw) as T);
  } catch {
    return null;
  }
}

export async function kvSetJson(key: string, value: unknown): Promise<void> {
  await kvSet(key, JSON.stringify(value));
}
