/** Finviz is best-effort HTML scraping. Every selector lives here so a page
 * redesign needs edits in exactly one file. The source is skipped silently
 * when Finviz blocks the request (403 / captcha page). */
export const FINVIZ = {
  source: 'finviz',
  quoteUrl: (symbol: string) =>
    `https://finviz.com/quote.ashx?t=${encodeURIComponent(symbol)}&p=d`,
  quotePage: (symbol: string) => `https://finviz.com/quote.ashx?t=${encodeURIComponent(symbol)}`,
  headers: {
    'User-Agent':
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml',
  } as Record<string, string>,
  /** Snapshot-table labels to extract. The cell value follows the label cell. */
  labels: {
    shortFloat: 'Short Float',
    sharesFloat: 'Shs Float',
    shortRatio: 'Short Ratio',
    insiderOwn: 'Insider Own',
  },
  /** Builds a regex matching `<td>LABEL</td>...<td><b>VALUE</b></td>`. */
  cellRegex: (label: string) =>
    new RegExp(`${label}</td>\\s*<td[^>]*>(?:<b[^>]*>)?([^<]+)`, 'i'),
  /** Markers that mean we got a block/captcha page rather than a quote. */
  blockedMarkers: ['captcha', 'Access Denied', 'not a robot'],
  /** Consecutive failures before the source is disabled for the sweep. */
  maxConsecutiveFailures: 2,
} as const;
