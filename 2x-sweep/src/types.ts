/** Shared domain types for the sweep engine, scoring, storage and UI. */

export type AssetClass = 'crypto' | 'stock';

export type WeightGroupKey =
  | 'momentum'
  | 'volume'
  | 'social'
  | 'catalyst'
  | 'plausibility'
  | 'penalty';

export interface Weights {
  momentum: number;
  volume: number;
  social: number;
  catalyst: number;
  plausibility: number;
  penalty: number;
}

export interface Settings {
  /** Minimum market cap in USD for a candidate to survive the funnel. */
  mcapFloorUsd: number;
  /** How many candidates per pipeline (crypto / stocks) get deep-scored. */
  deepScorePerPipeline: number;
  weights: Weights;
  /** Editable stock watchlist; LSE tickers use Yahoo's .L suffix. */
  watchlist: string[];
  /** Optional CryptoPanic auth token; source is skipped when empty. */
  cryptopanicToken: string;
}

/** Context threaded through every source call so a sweep can be aborted
 * (app backgrounded) and progress can be logged live. */
export interface SourceContext {
  signal?: AbortSignal;
  log?: (level: LogLevel, message: string, source?: string) => void;
}

export type LogLevel = 'info' | 'warn' | 'error' | 'success';

export interface LogEntry {
  at: number;
  level: LogLevel;
  source?: string;
  message: string;
}

export interface SweepWarning {
  source: string;
  message: string;
}

export type SweepStatus = 'idle' | 'running' | 'done' | 'interrupted' | 'error';

/** Daily price series. Crypto sources have close+volume only; stocks add h/l. */
export interface DailySeries {
  t: number[]; // ms epoch
  c: number[];
  v: number[];
  h?: number[];
  l?: number[];
}

/** A funnel candidate before deep scoring. */
export interface Candidate {
  asset: AssetClass;
  symbol: string; // display symbol: TSLA, RR.L, BTC
  name: string;
  /** Which funnel layers surfaced it: trending / gainer / anomaly / social / watchlist. */
  sourceTags: string[];
  preScore: number;
  coingeckoId?: string;
  binanceSymbol?: string; // e.g. PEPEUSDT
  yahooSymbol?: string;
  price?: number;
  currency?: string;
  marketCapUsd?: number;
  change24h?: number;
  change7d?: number;
  volume24h?: number;
  athChangePct?: number; // % below ATH (negative)
  redditCount?: number;
  redditVelocity?: number | null;
  avgDollarVolume?: number;
  earningsTs?: number; // ms epoch of next earnings, when known
  firstTradeTs?: number;
}

export interface FactorScore {
  key: string;
  label: string;
  group: WeightGroupKey;
  /** 0..100, or null when the underlying data was unavailable. */
  score: number | null;
  detail: string;
  /** Relative weight inside its group (renormalized over non-null factors). */
  weightInGroup: number;
}

export interface RiskFlag {
  key: string;
  label: string;
  detail: string;
  /** Subtracted inside the penalty group (0-100 scale). */
  penalty: number;
}

export interface KeyStat {
  label: string;
  value: string;
}

export interface LinkOut {
  label: string;
  url: string;
}

export interface ScoredPick {
  asset: AssetClass;
  symbol: string;
  name: string;
  /** Handle used for grading lookups: coingecko id or yahoo symbol. */
  refId: string;
  score: number;
  factors: FactorScore[];
  groupScores: Partial<Record<WeightGroupKey, number | null>>;
  /** Labels of factors that had no data (weights were renormalized). */
  missing: string[];
  why: string;
  flags: RiskFlag[];
  stats: KeyStat[];
  links: LinkOut[];
  price: number;
  currency: string;
  marketCapUsd?: number;
  change7d?: number;
  change30d?: number;
  volumeVsAvg?: number;
  sentiment?: string;
  nextCatalyst?: string;
  sourceTags: string[];
}

export interface FearGreed {
  value: number;
  label: string;
}

export interface SweepResult {
  id: string;
  startedAt: number;
  finishedAt: number;
  crypto: ScoredPick[];
  stocks: ScoredPick[];
  warnings: SweepWarning[];
  fearGreed: FearGreed | null;
  btcPrice: number | null;
  spyPrice: number | null;
}

/** A persisted pick row (SQLite), including forward-return grading state. */
export interface StoredPick {
  id: string;
  sweepId: string;
  asset: AssetClass;
  symbol: string;
  name: string;
  refId: string;
  rank: number;
  score: number;
  entryPrice: number;
  currency: string;
  pickedAt: number;
  /** Consecutive sweeps this symbol has appeared in (>=2 shows the 🔥 badge). */
  streak: number;
  payload: ScoredPick;
  r7: number | null; // forward return at +7d, fraction (0.25 = +25%)
  r30: number | null;
  rMax: number | null; // best close-to-entry return inside the 30d window
  bench7: number | null; // benchmark (BTC/SPY) return over same window
  bench30: number | null;
  lastPrice: number | null;
  lastPriceAt: number | null;
}

export interface StoredSweep {
  id: string;
  startedAt: number;
  finishedAt: number;
  warnings: SweepWarning[];
  fearGreed: FearGreed | null;
  btcPrice: number | null;
  spyPrice: number | null;
}

export interface PerfBucket {
  asset: AssetClass;
  totalPicks: number;
  graded7: number;
  graded30: number;
  /** Hit-rates over picks that are at least 7d old, using rMax. */
  hitBase: number;
  hit25: number;
  hit50: number;
  hit100: number;
  mean7: number | null;
  median7: number | null;
  mean30: number | null;
  median30: number | null;
  meanBench7: number | null;
  meanBench30: number | null;
}
