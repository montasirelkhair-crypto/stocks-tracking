import { AMBIGUOUS_CRYPTO, REDDIT, TICKER_BLACKLIST } from '../constants/reddit';
import { kvGetJson, kvSetJson } from '../lib/db';
import { fetchJson, isAbort } from '../lib/http';
import type { SourceContext } from '../types';

interface RedditListing {
  data?: {
    children?: {
      data?: { title?: string; selftext?: string; score?: number; created_utc?: number };
    }[];
  };
}

export interface MentionStats {
  /** Recency+score weighted mention count across subs. */
  count: number;
  posts: number;
  /** Count vs stored baseline snapshot; null on the first sweep. */
  velocity: number | null;
}

interface Baseline {
  ts: number;
  counts: Record<string, number>;
}

interface Post {
  title: string;
  selftext: string;
  score: number;
  createdMs: number;
}

async function fetchSub(sub: string, ctx: SourceContext): Promise<Post[]> {
  const data = await fetchJson<RedditListing>(REDDIT.hotUrl(sub, REDDIT.postsPerSub), {
    source: REDDIT.source,
    headers: REDDIT.headers,
    signal: ctx.signal,
  });
  const posts: Post[] = [];
  for (const child of data.data?.children ?? []) {
    const d = child.data;
    if (!d?.title) continue;
    posts.push({
      title: d.title,
      selftext: (d.selftext ?? '').slice(0, 600),
      score: d.score ?? 0,
      createdMs: (d.created_utc ?? 0) * 1000,
    });
  }
  return posts;
}

function postWeight(p: Post): number {
  const ageH = Math.max(1, (Date.now() - p.createdMs) / 3_600_000);
  const recency = ageH < 12 ? 1.5 : ageH < 24 ? 1.2 : 1;
  return recency * (1 + Math.min(3, Math.log10(1 + Math.max(0, p.score))));
}

/** Extract stock tickers from post text: $TAGS always count; bare uppercase
 * words 2-5 chars count unless blacklisted. */
function extractStockSymbols(text: string): Set<string> {
  const found = new Set<string>();
  const dollarRe = /\$([A-Za-z]{1,5})\b/g;
  let m: RegExpExecArray | null;
  while ((m = dollarRe.exec(text)) !== null) {
    const sym = (m[1] as string).toUpperCase();
    if (!TICKER_BLACKLIST.has(sym)) found.add(sym);
  }
  const bareRe = /\b([A-Z]{2,5})\b/g;
  while ((m = bareRe.exec(text)) !== null) {
    const sym = m[1] as string;
    if (!TICKER_BLACKLIST.has(sym)) found.add(sym);
  }
  return found;
}

async function applyBaseline(
  kind: 'stocks' | 'crypto',
  counts: Map<string, number>,
): Promise<Map<string, MentionStats & { raw: number }>> {
  const key = `reddit_baseline_${kind}`;
  const baseline = await kvGetJson<Baseline>(key);
  const now = Date.now();
  const usable = baseline != null && now - baseline.ts >= REDDIT.baselineMinAgeMs;

  const out = new Map<string, MentionStats & { raw: number }>();
  counts.forEach((count, sym) => {
    let velocity: number | null = null;
    if (usable && baseline) {
      const prev = baseline.counts[sym] ?? 0;
      velocity = count / Math.max(0.5, prev);
    }
    out.set(sym, { count, posts: 0, velocity, raw: count });
  });

  if (!baseline || now - baseline.ts >= REDDIT.baselineRefreshMs) {
    const snapshot: Baseline = { ts: now, counts: {} };
    counts.forEach((c, s) => {
      snapshot.counts[s] = c;
    });
    await kvSetJson(key, snapshot).catch(() => undefined);
  }
  return out;
}

/** Weighted stock mentions across r/wallstreetbets, r/stocks, r/pennystocks. */
export async function getStockMentions(ctx: SourceContext): Promise<Map<string, MentionStats>> {
  const counts = new Map<string, number>();
  const postHits = new Map<string, number>();
  let subsOk = 0;
  for (const sub of REDDIT.stockSubs) {
    try {
      const posts = await fetchSub(sub, ctx);
      subsOk++;
      for (const p of posts) {
        const syms = extractStockSymbols(`${p.title} ${p.selftext}`);
        const w = postWeight(p);
        syms.forEach((s) => {
          counts.set(s, (counts.get(s) ?? 0) + w);
          postHits.set(s, (postHits.get(s) ?? 0) + 1);
        });
      }
      ctx.log?.('info', `r/${sub}: ${posts.length} hot posts scanned`, 'reddit');
    } catch (e) {
      if (isAbort(e)) throw e;
      ctx.log?.('warn', `r/${sub} failed — skipping`, 'reddit');
    }
  }
  if (subsOk === 0) throw new Error('all stock subreddits failed');

  // Bare-word noise control: require >=2 distinct posts.
  const filtered = new Map<string, number>();
  counts.forEach((c, s) => {
    if ((postHits.get(s) ?? 0) >= 2) filtered.set(s, c);
  });
  const withVelocity = await applyBaseline('stocks', filtered);
  const result = new Map<string, MentionStats>();
  withVelocity.forEach((v, s) => {
    result.set(s, { count: v.count, posts: postHits.get(s) ?? 0, velocity: v.velocity });
  });
  return result;
}

/** Crypto mentions matched against a vocabulary of known coin symbols.
 * Ambiguous symbols (ONE, GAS, …) require a $ prefix. */
export async function getCryptoMentions(
  knownSymbols: Set<string>,
  ctx: SourceContext,
): Promise<Map<string, MentionStats>> {
  const counts = new Map<string, number>();
  const postHits = new Map<string, number>();
  let subsOk = 0;
  for (const sub of REDDIT.cryptoSubs) {
    try {
      const posts = await fetchSub(sub, ctx);
      subsOk++;
      for (const p of posts) {
        const text = `${p.title} ${p.selftext}`;
        const found = new Set<string>();
        const tokenRe = /(\$)?\b([A-Za-z][A-Za-z0-9]{1,11})\b/g;
        let m: RegExpExecArray | null;
        while ((m = tokenRe.exec(text)) !== null) {
          const hasDollar = m[1] === '$';
          const sym = (m[2] as string).toUpperCase();
          if (!knownSymbols.has(sym)) continue;
          if (!hasDollar) {
            if (sym.length < 3) continue;
            if (AMBIGUOUS_CRYPTO.has(sym)) continue;
            // bare matches must be written in caps in the post
            if ((m[2] as string) !== sym) continue;
          }
          found.add(sym);
        }
        const w = postWeight(p);
        found.forEach((s) => {
          counts.set(s, (counts.get(s) ?? 0) + w);
          postHits.set(s, (postHits.get(s) ?? 0) + 1);
        });
      }
      ctx.log?.('info', `r/${sub}: ${posts.length} hot posts scanned`, 'reddit');
    } catch (e) {
      if (isAbort(e)) throw e;
      ctx.log?.('warn', `r/${sub} failed — skipping`, 'reddit');
    }
  }
  if (subsOk === 0) throw new Error('all crypto subreddits failed');

  const withVelocity = await applyBaseline('crypto', counts);
  const result = new Map<string, MentionStats>();
  withVelocity.forEach((v, s) => {
    result.set(s, { count: v.count, posts: postHits.get(s) ?? 0, velocity: v.velocity });
  });
  return result;
}
