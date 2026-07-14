/** CryptoPanic needs a free auth token (Settings → CryptoPanic token).
 * Without a token the source is skipped with a warning badge. */
export const CRYPTOPANIC = {
  source: 'cryptopanic',
  postsUrl: (token: string, filter: 'hot' | 'rising') =>
    `https://cryptopanic.com/api/v1/posts/?auth_token=${encodeURIComponent(token)}&public=true&filter=${filter}`,
  currencyPage: (code: string) =>
    `https://cryptopanic.com/news/${encodeURIComponent(code.toLowerCase())}/`,
  headers: { Accept: 'application/json' } as Record<string, string>,
} as const;
