export const STOCKTWITS = {
  source: 'stocktwits',
  trendingUrl: 'https://api.stocktwits.com/api/2/trending/symbols.json',
  streamUrl: (symbol: string) =>
    `https://api.stocktwits.com/api/2/streams/symbol/${encodeURIComponent(symbol)}.json?limit=30`,
  symbolPage: (symbol: string) => `https://stocktwits.com/symbol/${encodeURIComponent(symbol)}`,
  headers: { Accept: 'application/json' } as Record<string, string>,
  /** How many trending symbols to take as candidates. */
  trendingTake: 30,
} as const;
