export const FEAR_GREED = {
  source: 'feargreed',
  url: 'https://api.alternative.me/fng/?limit=1',
  headers: { Accept: 'application/json' } as Record<string, string>,
} as const;
