export const REDDIT = {
  source: 'reddit',
  stockSubs: ['wallstreetbets', 'stocks', 'pennystocks'],
  cryptoSubs: ['CryptoCurrency', 'CryptoMoonShots', 'SatoshiStreetBets'],
  hotUrl: (sub: string, limit: number) =>
    `https://www.reddit.com/r/${sub}/hot.json?limit=${limit}&raw_json=1`,
  searchUrl: (q: string) =>
    `https://www.reddit.com/search/?q=${encodeURIComponent(q)}`,
  headers: {
    'User-Agent': 'ios:2x-sweep:v1.0 (personal research tool)',
    Accept: 'application/json',
  } as Record<string, string>,
  postsPerSub: 50,
  /** Velocity baseline snapshot: refreshed when older than this. */
  baselineRefreshMs: 6 * 60 * 60 * 1000,
  /** Baseline must be at least this old to be meaningful for velocity. */
  baselineMinAgeMs: 3 * 60 * 60 * 1000,
} as const;

/** Common words that look like tickers; bare (un-$-prefixed) matches of
 * these are ignored when extracting stock mentions. */
export const TICKER_BLACKLIST = new Set([
  'A', 'I', 'AI', 'AM', 'AN', 'ALL', 'AND', 'ANY', 'API', 'ARE', 'ASK', 'ATH', 'ATM', 'AT',
  'BE', 'BIG', 'BUY', 'BS', 'BTW', 'CEO', 'CFO', 'CPI', 'CALL', 'CALLS', 'CAN', 'CASH', 'COST',
  'DAY', 'DD', 'DFV', 'DID', 'DOE', 'DOJ', 'DOWN', 'EPS', 'ETF', 'ETFS', 'EOD', 'EOW', 'EU', 'EVERY',
  'FDA', 'FED', 'FOMO', 'FOMC', 'FOR', 'FROM', 'FYI', 'GAIN', 'GDP', 'GET', 'GO', 'GOOD', 'HAS',
  'HE', 'HODL', 'HOLD', 'HOW', 'IF', 'IMO', 'IN', 'IPO', 'IRA', 'IRS', 'IS', 'IT', 'ITM', 'IV',
  'JUST', 'LFG', 'LLC', 'LOL', 'LONG', 'LOSS', 'LOW', 'MACD', 'ME', 'MOON', 'MY', 'NEW', 'NEXT',
  'NO', 'NOT', 'NOW', 'NYSE', 'OF', 'OK', 'ON', 'ONE', 'OP', 'OR', 'OTM', 'OUT', 'PC', 'PE', 'PM',
  'PSA', 'PUT', 'PUTS', 'RED', 'RIP', 'ROI', 'RSI', 'SEC', 'SELL', 'SHE', 'SO', 'SPAC', 'STILL',
  'TA', 'THE', 'TIL', 'TLDR', 'TO', 'TOP', 'UK', 'UP', 'US', 'USA', 'USD', 'WAS', 'WE', 'WEEK',
  'WHAT', 'WHY', 'WSB', 'WTF', 'YOLO', 'YOU', 'YTD',
]);

/** Crypto symbols that collide with common words — require a $ prefix. */
export const AMBIGUOUS_CRYPTO = new Set([
  'ONE', 'GAS', 'TIME', 'PEOPLE', 'JUST', 'FLOW', 'DASH', 'NEAR', 'LINK', 'OP', 'APE', 'CHZ',
  'HOT', 'SUN', 'WIN', 'BAT', 'CAKE', 'REN', 'BAND', 'STORJ', 'ICP', 'FLR', 'CORE', 'BONK',
  'TIA', 'SEI', 'ENA', 'NOT', 'OM', 'BLUR', 'ARK', 'ID', 'ACT', 'MEW', 'RAY', 'JTO', 'DOG',
]);
