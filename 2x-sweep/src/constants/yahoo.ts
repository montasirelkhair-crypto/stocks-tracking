/** Yahoo Finance public endpoints. A desktop User-Agent is required; the
 * v7 quote API additionally needs a cookie+crumb pair which is acquired
 * best-effort and degraded gracefully when unavailable. */
export const YAHOO = {
  source: 'yahoo',
  headers: {
    'User-Agent':
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    Accept: 'application/json, text/plain, */*',
  } as Record<string, string>,
  cookieSeedUrl: 'https://fc.yahoo.com/',
  crumbUrl: 'https://query1.finance.yahoo.com/v1/test/getcrumb',
  screenerUrl: (scrId: string, count: number) =>
    `https://query1.finance.yahoo.com/v1/finance/screener/predefined/saved?formatted=false&scrIds=${scrId}&count=${count}`,
  chartUrl: (symbol: string, range: string) =>
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=1d&includePrePost=false&events=div%2Csplit`,
  quoteUrl: (symbols: string[], crumb: string) =>
    `https://query1.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(symbols.join(','))}&crumb=${encodeURIComponent(crumb)}`,
  quotePage: (symbol: string) => `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}`,
  screeners: {
    gainers: 'day_gainers',
    mostActive: 'most_actives',
  },
  screenerCount: 25,
  /** Batch size for the v7 quote endpoint. */
  quoteBatch: 40,
  benchmarkSymbol: 'SPY',
} as const;
