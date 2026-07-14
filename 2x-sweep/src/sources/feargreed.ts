import { FEAR_GREED } from '../constants/feargreed';
import { fetchJson } from '../lib/http';
import type { FearGreed, SourceContext } from '../types';

interface FngResponse {
  data?: { value?: string; value_classification?: string }[];
}

/** Alternative.me crypto Fear & Greed index (regime context). */
export async function getFearGreed(ctx: SourceContext): Promise<FearGreed | null> {
  const data = await fetchJson<FngResponse>(FEAR_GREED.url, {
    source: FEAR_GREED.source,
    headers: FEAR_GREED.headers,
    signal: ctx.signal,
  });
  const row = data.data?.[0];
  if (!row?.value) return null;
  const value = parseInt(row.value, 10);
  if (!Number.isFinite(value)) return null;
  return { value, label: row.value_classification ?? '' };
}
