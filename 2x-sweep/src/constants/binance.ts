export const BINANCE = {
  source: 'binance',
  /** All spot 24h tickers in one call (filtered client-side to USDT pairs). */
  spot24hUrl: 'https://api.binance.com/api/v3/ticker/24hr',
  /** All perp funding rates in one call. */
  fundingUrl: 'https://fapi.binance.com/fapi/v1/premiumIndex',
  tradePage: (base: string) => `https://www.binance.com/en/trade/${encodeURIComponent(base)}_USDT`,
  headers: { Accept: 'application/json' } as Record<string, string>,
  quoteAsset: 'USDT',
  /** Leveraged-token suffixes to exclude when deriving the base asset. */
  leveragedSuffixes: ['UPUSDT', 'DOWNUSDT', 'BULLUSDT', 'BEARUSDT'],
  /** Volume-spike anomaly layer: top N USDT pairs by 24h gain. */
  anomalyTake: 25,
  /** Minimum 24h quote volume (USDT) for the anomaly layer. */
  anomalyMinQuoteVolume: 3_000_000,
  /** Funding rate (per 8h, %) considered a crowded-long warning. */
  fundingWarnPct: 0.05,
  fundingExtremePct: 0.09,
} as const;
