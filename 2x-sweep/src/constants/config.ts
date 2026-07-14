import type { Settings, WeightGroupKey } from '../types';

/** Cross-cutting HTTP defaults. */
export const HTTP_DEFAULTS = {
  /** Global cap on parallel in-flight requests during a sweep. */
  maxConcurrent: 5,
  timeoutMs: 15000,
  retries: 2,
  /** Per-source response cache TTL (SQLite). */
  cacheTtlMs: 30 * 60 * 1000,
} as const;

export interface RateLimitRule {
  /** Minimum gap between request starts for this source. */
  minIntervalMs: number;
  /** Base delay for exponential backoff on 429/5xx. */
  backoffBaseMs: number;
}

/**
 * Per-source politeness budget. StockTwits allows ~200 unauthenticated
 * requests/hour; a sweep uses well under that. CoinGecko free tier is
 * ~30 req/min, so requests are spaced to stay below it.
 */
export const RATE_LIMITS: Record<string, RateLimitRule> = {
  stocktwits: { minIntervalMs: 1300, backoffBaseMs: 6000 },
  yahoo: { minIntervalMs: 350, backoffBaseMs: 2000 },
  reddit: { minIntervalMs: 2000, backoffBaseMs: 6000 },
  news: { minIntervalMs: 650, backoffBaseMs: 2000 },
  finviz: { minIntervalMs: 2600, backoffBaseMs: 5000 },
  coingecko: { minIntervalMs: 2700, backoffBaseMs: 10000 },
  binance: { minIntervalMs: 300, backoffBaseMs: 1500 },
  cryptopanic: { minIntervalMs: 1300, backoffBaseMs: 5000 },
  feargreed: { minIntervalMs: 500, backoffBaseMs: 1500 },
};

/** Rough FX used only for the market-cap floor check on LSE names. */
export const GBP_USD = 1.27;

export const DEFAULT_WATCHLIST = [
  'TSLA',
  'NVDA',
  'PLTR',
  'AMD',
  'COIN',
  'MARA',
  'SMCI',
  'IONQ',
  'RKLB',
  'RR.L',
  'OCDO.L',
  'GGP.L',
];

export const DEFAULT_SETTINGS: Settings = {
  mcapFloorUsd: 50_000_000,
  deepScorePerPipeline: 25,
  weights: {
    momentum: 25,
    volume: 20,
    social: 20,
    catalyst: 15,
    plausibility: 10,
    penalty: 10,
  },
  watchlist: DEFAULT_WATCHLIST,
  cryptopanicToken: '',
};

export const WEIGHT_META: { key: WeightGroupKey; label: string; desc: string }[] = [
  { key: 'momentum', label: 'Momentum structure', desc: '5/20/60d momentum, EMA position, RSI regime' },
  { key: 'volume', label: 'Volume anomaly', desc: 'Volume z-score vs 30d; vol/mcap for crypto' },
  { key: 'social', label: 'Social velocity', desc: 'StockTwits + Reddit velocity & sentiment shift' },
  { key: 'catalyst', label: 'Catalyst freshness', desc: 'News recency, earnings proximity, headline heat' },
  { key: 'plausibility', label: '2x plausibility', desc: 'Volatility × size (+float/ATH room)' },
  { key: 'penalty', label: 'Penalty factors', desc: 'Risk flags subtract here' },
];

/** Funnel guardrails: never scan the whole market. */
export const FUNNEL = {
  maxCandidatesPerPipeline: 120,
  minDeepScore: 10,
  maxDeepScore: 40,
  topN: 10,
} as const;

export const DISCLAIMER =
  'Personal research tool — not financial advice. Data comes from free public APIs and may be delayed, incomplete or wrong.';
