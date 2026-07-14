export const COINGECKO = {
  source: 'coingecko',
  base: 'https://api.coingecko.com/api/v3',
  trendingUrl: () => `${COINGECKO_BASE}/search/trending`,
  marketsUrl: (page: number, perPage: number) =>
    `${COINGECKO_BASE}/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=${perPage}&page=${page}&sparkline=false&price_change_percentage=24h%2C7d`,
  marketsByIdsUrl: (ids: string[]) =>
    `${COINGECKO_BASE}/coins/markets?vs_currency=usd&ids=${encodeURIComponent(ids.join(','))}&sparkline=false&price_change_percentage=24h%2C7d`,
  /** days>90 returns daily granularity on the free tier (interval param is paid-only). */
  marketChartUrl: (id: string, days: number) =>
    `${COINGECKO_BASE}/coins/${encodeURIComponent(id)}/market_chart?vs_currency=usd&days=${days}`,
  coinPage: (id: string) => `https://www.coingecko.com/en/coins/${encodeURIComponent(id)}`,
  headers: { Accept: 'application/json' } as Record<string, string>,
  /** Gainer layer scans the top N pages of markets (250/page) — never the whole market. */
  marketPages: 3,
  perPage: 250,
  chartDays: 180,
  gainersTake: 30,
  benchmarkId: 'bitcoin',
} as const;

const COINGECKO_BASE = 'https://api.coingecko.com/api/v3';

/** Stablecoins are never candidates. */
export const STABLECOIN_SYMBOLS = new Set([
  'USDT', 'USDC', 'DAI', 'TUSD', 'FDUSD', 'USDE', 'PYUSD', 'USDD', 'FRAX', 'LUSD', 'GUSD',
  'USDP', 'EURT', 'EURS', 'EURC', 'BUSD', 'USDS', 'USD1', 'USDX', 'CRVUSD', 'GHO', 'SUSD',
  'XAUT', 'PAXG', 'USDY', 'USDL', 'RLUSD',
]);

/** Wrapped / staked derivative tokens are never candidates. */
export const WRAPPED_SYMBOLS = new Set([
  'WBTC', 'WETH', 'WBETH', 'WSTETH', 'STETH', 'RETH', 'CBETH', 'WEETH', 'EZETH', 'RSETH',
  'METH', 'OSETH', 'SFRXETH', 'TBTC', 'SOLVBTC', 'LBTC', 'CBBTC', 'BTCB', 'WBNB', 'WMATIC',
  'WPOL', 'WAVAX', 'WSOL', 'JITOSOL', 'MSOL', 'BSOL', 'JUPSOL', 'STSOL', 'SAVAX', 'ANKRETH',
]);

/** Name substrings that mark wrapped/staked/bridged derivatives. */
export const DERIVATIVE_NAME_MARKERS = [
  'wrapped', 'staked', 'restaked', 'bridged', 'liquid staking', 'stable', ' peg',
];
