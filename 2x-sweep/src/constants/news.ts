export const GOOGLE_NEWS = {
  source: 'news',
  rssSearchUrl: (query: string) =>
    `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`,
  searchPage: (query: string) =>
    `https://news.google.com/search?q=${encodeURIComponent(query)}`,
  headers: {
    'User-Agent':
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    Accept: 'application/rss+xml, application/xml, text/xml, */*',
  } as Record<string, string>,
  maxItems: 12,
} as const;

/** Keywords in recent headlines that suggest dilution risk. */
export const DILUTION_KEYWORDS = [
  'offering',
  'dilution',
  'at-the-market',
  'atm program',
  'warrant',
  'shelf registration',
  'registered direct',
  'convertible note',
  'convertible debenture',
  'reverse split',
  'going concern',
  'private placement',
];
