import { STOCKTWITS } from '../constants/stocktwits';
import { fetchJson } from '../lib/http';
import type { SourceContext } from '../types';

interface TrendingResponse {
  symbols?: { symbol?: string; title?: string; watchlist_count?: number }[];
}

interface StreamResponse {
  messages?: {
    created_at?: string;
    entities?: { sentiment?: { basic?: string } | null };
  }[];
}

export interface TrendingSymbol {
  symbol: string;
  title: string;
  watchlistCount: number;
}

export interface StreamStats {
  messages: number;
  spanHours: number;
  perHour: number;
  /** % of sentiment-tagged messages that are bullish (0-100), null if too few tags. */
  bullPct: number | null;
  /** Newer-half bull% minus older-half bull%, in points. Proxy for shift. */
  bullShiftPts: number | null;
}

/** Trending equities (StockTwits marks crypto as e.g. BTC.X — those are dropped). */
export async function getTrendingStocks(ctx: SourceContext): Promise<TrendingSymbol[]> {
  const data = await fetchJson<TrendingResponse>(STOCKTWITS.trendingUrl, {
    source: STOCKTWITS.source,
    headers: STOCKTWITS.headers,
    signal: ctx.signal,
  });
  const out: TrendingSymbol[] = [];
  for (const s of data.symbols ?? []) {
    const symbol = (s.symbol ?? '').toUpperCase();
    if (!symbol || symbol.endsWith('.X') || symbol.includes(':')) continue;
    out.push({ symbol, title: s.title ?? symbol, watchlistCount: s.watchlist_count ?? 0 });
    if (out.length >= STOCKTWITS.trendingTake) break;
  }
  return out;
}

/** Message velocity + sentiment for one symbol, from its latest 30 messages. */
export async function getStream(symbol: string, ctx: SourceContext): Promise<StreamStats | null> {
  const data = await fetchJson<StreamResponse>(STOCKTWITS.streamUrl(symbol), {
    source: STOCKTWITS.source,
    headers: STOCKTWITS.headers,
    signal: ctx.signal,
  });
  const msgs = data.messages ?? [];
  if (msgs.length === 0) return null;

  const times: number[] = [];
  let bull = 0;
  let bear = 0;
  const halves: { bull: number; bear: number }[] = [
    { bull: 0, bear: 0 },
    { bull: 0, bear: 0 },
  ];
  const mid = Math.floor(msgs.length / 2);
  msgs.forEach((m, i) => {
    const ts = m.created_at ? Date.parse(m.created_at) : NaN;
    if (!Number.isNaN(ts)) times.push(ts);
    const s = m.entities?.sentiment?.basic;
    const half = halves[i < mid ? 0 : 1] as { bull: number; bear: number }; // messages come newest-first
    if (s === 'Bullish') {
      bull++;
      half.bull++;
    } else if (s === 'Bearish') {
      bear++;
      half.bear++;
    }
  });

  const newest = Math.max(...times);
  const oldest = Math.min(...times);
  const spanHours = Math.max(0.25, (newest - oldest) / 3_600_000);
  const perHour = msgs.length / spanHours;

  const tagged = bull + bear;
  const bullPct = tagged >= 5 ? (bull / tagged) * 100 : null;

  const newer = halves[0] as { bull: number; bear: number };
  const older = halves[1] as { bull: number; bear: number };
  const newTagged = newer.bull + newer.bear;
  const oldTagged = older.bull + older.bear;
  const bullShiftPts =
    newTagged >= 3 && oldTagged >= 3
      ? (newer.bull / newTagged - older.bull / oldTagged) * 100
      : null;

  return { messages: msgs.length, spanHours, perHour, bullPct, bullShiftPts };
}
