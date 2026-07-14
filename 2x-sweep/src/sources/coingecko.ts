import { COINGECKO } from '../constants/coingecko';
import { fetchJson, isAbort } from '../lib/http';
import type { DailySeries, SourceContext } from '../types';

export interface CoinMarket {
  id: string;
  symbol: string;
  name: string;
  current_price: number | null;
  market_cap: number | null;
  total_volume: number | null;
  price_change_percentage_24h: number | null;
  price_change_percentage_7d_in_currency?: number | null;
  ath: number | null;
  ath_change_percentage: number | null;
  ath_date?: string | null;
  market_cap_rank?: number | null;
}

interface TrendingResponse {
  coins?: { item?: { id?: string; symbol?: string; name?: string; market_cap_rank?: number } }[];
}

interface MarketChartResponse {
  prices?: [number, number][];
  total_volumes?: [number, number][];
}

export interface TrendingCoin {
  id: string;
  symbol: string;
  name: string;
  rank: number | null;
}

export async function getTrending(ctx: SourceContext): Promise<TrendingCoin[]> {
  const data = await fetchJson<TrendingResponse>(COINGECKO.trendingUrl(), {
    source: COINGECKO.source,
    headers: COINGECKO.headers,
    signal: ctx.signal,
  });
  const out: TrendingCoin[] = [];
  for (const c of data.coins ?? []) {
    const item = c.item;
    if (!item?.id || !item.symbol) continue;
    out.push({
      id: item.id,
      symbol: item.symbol.toUpperCase(),
      name: item.name ?? item.id,
      rank: item.market_cap_rank ?? null,
    });
  }
  return out;
}

/** Top pages of /coins/markets (the gainer/vocabulary layer — never the whole market). */
export async function getMarkets(ctx: SourceContext): Promise<CoinMarket[]> {
  const all: CoinMarket[] = [];
  for (let page = 1; page <= COINGECKO.marketPages; page++) {
    try {
      const rows = await fetchJson<CoinMarket[]>(COINGECKO.marketsUrl(page, COINGECKO.perPage), {
        source: COINGECKO.source,
        headers: COINGECKO.headers,
        signal: ctx.signal,
      });
      all.push(...rows.filter((r) => r.id && r.symbol));
      ctx.log?.('info', `markets page ${page}: ${rows.length} coins`, 'coingecko');
    } catch (e) {
      if (isAbort(e)) throw e;
      // Later pages are a nice-to-have widening of the gainer layer.
      if (page === 1) throw e;
      ctx.log?.('warn', `markets page ${page} failed — continuing with ${all.length} coins`, 'coingecko');
      break;
    }
  }
  return all;
}

export async function getMarketsByIds(ids: string[], ctx: SourceContext): Promise<CoinMarket[]> {
  if (ids.length === 0) return [];
  return fetchJson<CoinMarket[]>(COINGECKO.marketsByIdsUrl(ids.slice(0, 100)), {
    source: COINGECKO.source,
    headers: COINGECKO.headers,
    signal: ctx.signal,
  });
}

/** Daily close+volume history (USD). days>90 → daily granularity on free tier. */
export async function getMarketChart(
  id: string,
  ctx: SourceContext,
  days: number = COINGECKO.chartDays,
): Promise<DailySeries | null> {
  const data = await fetchJson<MarketChartResponse>(COINGECKO.marketChartUrl(id, days), {
    source: COINGECKO.source,
    headers: COINGECKO.headers,
    signal: ctx.signal,
  });
  const prices = data.prices ?? [];
  if (prices.length < 5) return null;
  const volumes = data.total_volumes ?? [];
  const t: number[] = [];
  const c: number[] = [];
  const v: number[] = [];
  prices.forEach((p, i) => {
    t.push(p[0]);
    c.push(p[1]);
    v.push(volumes[i]?.[1] ?? 0);
  });
  return { t, c, v };
}
