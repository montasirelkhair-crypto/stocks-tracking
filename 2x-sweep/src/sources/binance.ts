import { BINANCE } from '../constants/binance';
import { STABLECOIN_SYMBOLS } from '../constants/coingecko';
import { fetchJson } from '../lib/http';
import type { SourceContext } from '../types';

interface SpotTicker {
  symbol: string;
  priceChangePercent: string;
  lastPrice: string;
  quoteVolume: string;
  count: number;
}

interface PremiumIndex {
  symbol: string;
  lastFundingRate: string;
}

export interface BinanceTicker {
  base: string; // e.g. PEPE
  binanceSymbol: string; // e.g. PEPEUSDT
  changePct: number;
  lastPrice: number;
  quoteVolumeUsd: number;
  trades: number;
}

function baseFromUsdtPair(symbol: string): string | null {
  if (!symbol.endsWith(BINANCE.quoteAsset)) return null;
  if (BINANCE.leveragedSuffixes.some((sfx) => symbol.endsWith(sfx))) return null;
  const base = symbol.slice(0, -BINANCE.quoteAsset.length);
  if (base.length === 0 || STABLECOIN_SYMBOLS.has(base)) return null;
  return base;
}

/** All USDT spot pairs' 24h stats, keyed by base asset (single request). */
export async function get24hTickers(ctx: SourceContext): Promise<Map<string, BinanceTicker>> {
  const rows = await fetchJson<SpotTicker[]>(BINANCE.spot24hUrl, {
    source: BINANCE.source,
    headers: BINANCE.headers,
    timeoutMs: 25000,
    signal: ctx.signal,
  });
  const out = new Map<string, BinanceTicker>();
  for (const r of rows) {
    const base = baseFromUsdtPair(r.symbol);
    if (!base) continue;
    const ticker: BinanceTicker = {
      base,
      binanceSymbol: r.symbol,
      changePct: parseFloat(r.priceChangePercent),
      lastPrice: parseFloat(r.lastPrice),
      quoteVolumeUsd: parseFloat(r.quoteVolume),
      trades: r.count,
    };
    if (!Number.isFinite(ticker.changePct) || !Number.isFinite(ticker.quoteVolumeUsd)) continue;
    const existing = out.get(base);
    if (!existing || ticker.quoteVolumeUsd > existing.quoteVolumeUsd) out.set(base, ticker);
  }
  return out;
}

/** Perp funding rates (% per 8h), keyed by base asset (single request). */
export async function getFundingRates(ctx: SourceContext): Promise<Map<string, number>> {
  const rows = await fetchJson<PremiumIndex[]>(BINANCE.fundingUrl, {
    source: BINANCE.source,
    headers: BINANCE.headers,
    signal: ctx.signal,
  });
  const out = new Map<string, number>();
  for (const r of rows) {
    const base = baseFromUsdtPair(r.symbol);
    if (!base) continue;
    const rate = parseFloat(r.lastFundingRate) * 100;
    if (Number.isFinite(rate)) out.set(base, rate);
  }
  return out;
}
