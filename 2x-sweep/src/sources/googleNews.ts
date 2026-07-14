import { DILUTION_KEYWORDS, GOOGLE_NEWS } from '../constants/news';
import { fetchText } from '../lib/http';
import { parseRss, type RssItem } from '../lib/xml';
import type { SourceContext } from '../types';

export interface CatalystInfo {
  /** Hours since the newest headline; null when no items. */
  freshnessHours: number | null;
  /** Headlines in the last 48h. */
  count48h: number;
  /** Dilution keywords found in headlines from the last 14 days. */
  dilutionHits: string[];
  topHeadline: string | null;
  topHeadlineAt: number | null;
  items: RssItem[];
}

/** Google News RSS for one query (e.g. `"PLTR" stock`). */
export async function getCatalyst(query: string, ctx: SourceContext): Promise<CatalystInfo> {
  const xml = await fetchText(GOOGLE_NEWS.rssSearchUrl(query), {
    source: GOOGLE_NEWS.source,
    headers: GOOGLE_NEWS.headers,
    signal: ctx.signal,
  });
  const items = parseRss(xml).slice(0, GOOGLE_NEWS.maxItems);
  const now = Date.now();

  let newest: RssItem | null = null;
  let count48h = 0;
  const dilution = new Set<string>();
  for (const item of items) {
    if (item.pubDate != null) {
      if (!newest || (newest.pubDate ?? 0) < item.pubDate) newest = item;
      if (now - item.pubDate <= 48 * 3_600_000) count48h++;
      if (now - item.pubDate <= 14 * 24 * 3_600_000) {
        const lower = item.title.toLowerCase();
        for (const kw of DILUTION_KEYWORDS) {
          if (lower.includes(kw)) dilution.add(kw);
        }
      }
    }
  }

  return {
    freshnessHours: newest?.pubDate != null ? (now - newest.pubDate) / 3_600_000 : null,
    count48h,
    dilutionHits: [...dilution],
    topHeadline: newest?.title ?? items[0]?.title ?? null,
    topHeadlineAt: newest?.pubDate ?? null,
    items,
  };
}
