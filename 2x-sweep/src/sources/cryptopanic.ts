import { CRYPTOPANIC } from '../constants/cryptopanic';
import { fetchJson, isAbort } from '../lib/http';
import type { SourceContext } from '../types';

interface PanicResponse {
  results?: {
    title?: string;
    published_at?: string;
    currencies?: { code?: string }[] | null;
  }[];
}

export interface PanicSentiment {
  hot: number;
  rising: number;
  latestTitle: string | null;
  latestAt: number | null;
}

/** Hot + rising headline counts per currency code. Returns null when no
 * token is configured (source skipped, warning badge shown). */
export async function getPanicSentiment(
  token: string,
  ctx: SourceContext,
): Promise<Map<string, PanicSentiment> | null> {
  if (!token.trim()) return null;
  const out = new Map<string, PanicSentiment>();

  const ingest = (rows: PanicResponse['results'], kind: 'hot' | 'rising') => {
    for (const post of rows ?? []) {
      const publishedAt = post.published_at ? Date.parse(post.published_at) : NaN;
      for (const cur of post.currencies ?? []) {
        const code = (cur.code ?? '').toUpperCase();
        if (!code) continue;
        const entry = out.get(code) ?? { hot: 0, rising: 0, latestTitle: null, latestAt: null };
        entry[kind]++;
        if (post.title && (!entry.latestAt || (Number.isFinite(publishedAt) && publishedAt > entry.latestAt))) {
          entry.latestTitle = post.title;
          entry.latestAt = Number.isFinite(publishedAt) ? publishedAt : entry.latestAt;
        }
        out.set(code, entry);
      }
    }
  };

  let anyOk = false;
  for (const filter of ['hot', 'rising'] as const) {
    try {
      const data = await fetchJson<PanicResponse>(CRYPTOPANIC.postsUrl(token, filter), {
        source: CRYPTOPANIC.source,
        headers: CRYPTOPANIC.headers,
        signal: ctx.signal,
      });
      ingest(data.results, filter);
      anyOk = true;
    } catch (e) {
      if (isAbort(e)) throw e;
      ctx.log?.('warn', `${filter} feed failed`, 'cryptopanic');
    }
  }
  if (!anyOk) throw new Error('all CryptoPanic feeds failed');
  return out;
}
