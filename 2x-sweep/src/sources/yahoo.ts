import { YAHOO } from '../constants/yahoo';
import { fetchJson, fetchText, isAbort } from '../lib/http';
import type { DailySeries, SourceContext } from '../types';

export interface YahooQuote {
  symbol: string;
  shortName?: string;
  longName?: string;
  regularMarketPrice?: number;
  regularMarketChangePercent?: number;
  regularMarketVolume?: number;
  averageDailyVolume3Month?: number;
  marketCap?: number;
  currency?: string;
  fullExchangeName?: string;
  quoteType?: string;
  earningsTimestamp?: number; // seconds
  earningsTimestampStart?: number; // seconds
  firstTradeDateMilliseconds?: number;
  sharesOutstanding?: number;
}

interface ScreenerResponse {
  finance?: { result?: { quotes?: YahooQuote[] }[] };
}

interface ChartResponse {
  chart?: {
    result?: {
      meta?: {
        currency?: string;
        regularMarketPrice?: number;
        firstTradeDate?: number; // seconds
        exchangeName?: string;
      };
      timestamp?: number[];
      indicators?: {
        quote?: { open?: (number | null)[]; high?: (number | null)[]; low?: (number | null)[]; close?: (number | null)[]; volume?: (number | null)[] }[];
      };
    }[];
    error?: unknown;
  };
}

interface QuoteResponse {
  quoteResponse?: { result?: YahooQuote[] };
}

/** Predefined screener (day_gainers / most_actives). */
export async function getScreener(
  scrId: string,
  ctx: SourceContext,
  count = YAHOO.screenerCount,
): Promise<YahooQuote[]> {
  const data = await fetchJson<ScreenerResponse>(YAHOO.screenerUrl(scrId, count), {
    source: YAHOO.source,
    headers: YAHOO.headers,
    signal: ctx.signal,
  });
  const quotes = data.finance?.result?.[0]?.quotes ?? [];
  return quotes.filter((q) => typeof q.symbol === 'string' && q.symbol.length > 0);
}

export interface ChartResult {
  series: DailySeries;
  currency: string;
  lastPrice: number | null;
  firstTradeTs: number | null;
}

/** Daily OHLCV history via the v8 chart API (no crumb needed). */
export async function getChart(
  symbol: string,
  range: '3mo' | '6mo' | '1y',
  ctx: SourceContext,
): Promise<ChartResult | null> {
  const data = await fetchJson<ChartResponse>(YAHOO.chartUrl(symbol, range), {
    source: YAHOO.source,
    headers: YAHOO.headers,
    signal: ctx.signal,
  });
  const result = data.chart?.result?.[0];
  if (!result?.timestamp || !result.indicators?.quote?.[0]) return null;
  const q = result.indicators.quote[0];
  const t: number[] = [];
  const c: number[] = [];
  const h: number[] = [];
  const l: number[] = [];
  const v: number[] = [];
  result.timestamp.forEach((ts, i) => {
    const close = q.close?.[i];
    if (close == null) return;
    t.push(ts * 1000);
    c.push(close);
    h.push(q.high?.[i] ?? close);
    l.push(q.low?.[i] ?? close);
    v.push(q.volume?.[i] ?? 0);
  });
  if (c.length === 0) return null;
  return {
    series: { t, c, h, l, v },
    currency: result.meta?.currency ?? 'USD',
    lastPrice: result.meta?.regularMarketPrice ?? (c[c.length - 1] as number),
    firstTradeTs: result.meta?.firstTradeDate ? result.meta.firstTradeDate * 1000 : null,
  };
}

// ---------------------------------------------------------------------------
// v7 quote API needs a cookie+crumb pair. Acquired best-effort once per
// session; every consumer degrades gracefully when it is unavailable.
// ---------------------------------------------------------------------------

let crumbCache: { crumb: string | null; fetchedAt: number } | null = null;
const CRUMB_TTL_MS = 30 * 60 * 1000;

async function ensureCrumb(ctx: SourceContext): Promise<string | null> {
  if (crumbCache && Date.now() - crumbCache.fetchedAt < CRUMB_TTL_MS) return crumbCache.crumb;
  let crumb: string | null = null;
  try {
    // Seed cookies (endpoint 404s by design; RN stores the Set-Cookie natively).
    await fetchText(YAHOO.cookieSeedUrl, {
      source: YAHOO.source,
      headers: YAHOO.headers,
      ttlMs: 0,
      retries: 0,
      timeoutMs: 8000,
      signal: ctx.signal,
    }).catch((e) => {
      if (isAbort(e)) throw e;
    });
    const text = await fetchText(YAHOO.crumbUrl, {
      source: YAHOO.source,
      headers: YAHOO.headers,
      ttlMs: 0,
      retries: 1,
      timeoutMs: 8000,
      signal: ctx.signal,
    });
    const candidate = text.trim();
    if (candidate.length > 0 && candidate.length < 24 && !candidate.includes('<')) {
      crumb = candidate;
    }
  } catch (e) {
    if (isAbort(e)) throw e;
    crumb = null;
  }
  crumbCache = { crumb, fetchedAt: Date.now() };
  return crumb;
}

/** Batch quotes (market cap, volume, earnings date). Returns {} when the
 * crumb handshake fails — callers must treat every field as optional. */
export async function getQuotes(
  symbols: string[],
  ctx: SourceContext,
): Promise<Record<string, YahooQuote>> {
  const out: Record<string, YahooQuote> = {};
  if (symbols.length === 0) return out;
  const crumb = await ensureCrumb(ctx);
  if (!crumb) {
    ctx.log?.('warn', 'Quote API unavailable (no crumb) — mcap/earnings may be missing', 'yahoo');
    return out;
  }
  for (let i = 0; i < symbols.length; i += YAHOO.quoteBatch) {
    const batch = symbols.slice(i, i + YAHOO.quoteBatch);
    try {
      const data = await fetchJson<QuoteResponse>(YAHOO.quoteUrl(batch, crumb), {
        source: YAHOO.source,
        headers: YAHOO.headers,
        signal: ctx.signal,
      });
      for (const q of data.quoteResponse?.result ?? []) {
        if (q.symbol) out[q.symbol.toUpperCase()] = q;
      }
    } catch (e) {
      if (isAbort(e)) throw e;
      crumbCache = null; // crumb likely expired; next sweep re-acquires
      ctx.log?.('warn', `Quote batch failed (${batch.length} symbols)`, 'yahoo');
    }
  }
  return out;
}
