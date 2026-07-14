import { getDb } from './db';

/** SQLite-backed HTTP response cache. Failures are swallowed — the cache is
 * an optimization, never a source of sweep errors. */

export async function cacheGet(key: string, ttlMs: number): Promise<string | null> {
  try {
    const db = await getDb();
    const row = await db.getFirstAsync<{ body: string; created_at: number }>(
      'SELECT body, created_at FROM http_cache WHERE cache_key = ?',
      [key],
    );
    if (!row) return null;
    if (Date.now() - row.created_at > ttlMs) return null;
    return row.body;
  } catch {
    return null;
  }
}

export async function cacheSet(key: string, url: string, body: string): Promise<void> {
  try {
    const db = await getDb();
    await db.runAsync(
      'INSERT OR REPLACE INTO http_cache (cache_key, url, body, created_at) VALUES (?, ?, ?, ?)',
      [key, url, body, Date.now()],
    );
  } catch {
    // ignore
  }
}

/** Drop entries older than maxAgeMs (called at boot). */
export async function pruneCache(maxAgeMs: number): Promise<void> {
  try {
    const db = await getDb();
    await db.runAsync('DELETE FROM http_cache WHERE created_at < ?', [Date.now() - maxAgeMs]);
  } catch {
    // ignore
  }
}

export async function clearCache(): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM http_cache');
}

export async function cacheStats(): Promise<{ entries: number; bytes: number }> {
  try {
    const db = await getDb();
    const row = await db.getFirstAsync<{ n: number; b: number | null }>(
      'SELECT COUNT(*) AS n, SUM(LENGTH(body)) AS b FROM http_cache',
    );
    return { entries: row?.n ?? 0, bytes: row?.b ?? 0 };
  } catch {
    return { entries: 0, bytes: 0 };
  }
}
