import { FINVIZ } from '../constants/finviz';
import { HttpError, fetchText, isAbort } from '../lib/http';
import { parseHumanNumber } from '../lib/xml';
import type { SourceContext } from '../types';

export interface FinvizStats {
  shortFloatPct: number | null;
  floatShares: number | null;
  shortRatio: number | null;
}

/** Best-effort HTML scrape of the Finviz quote snapshot table.
 * Returns null when blocked or the page shape changed — callers treat that
 * as "no data" and continue the sweep. */
export async function getStats(symbol: string, ctx: SourceContext): Promise<FinvizStats | null> {
  let html: string;
  try {
    html = await fetchText(FINVIZ.quoteUrl(symbol), {
      source: FINVIZ.source,
      headers: FINVIZ.headers,
      retries: 0,
      signal: ctx.signal,
    });
  } catch (e) {
    if (isAbort(e)) throw e;
    if (e instanceof HttpError && (e.status === 403 || e.status === 429)) return null;
    return null;
  }

  const lower = html.toLowerCase();
  if (FINVIZ.blockedMarkers.some((marker) => lower.includes(marker.toLowerCase()))) {
    return null;
  }

  const grab = (label: string): string | null => {
    const m = html.match(FINVIZ.cellRegex(label));
    return m ? (m[1] as string).trim() : null;
  };

  const shortFloatRaw = grab(FINVIZ.labels.shortFloat);
  const floatRaw = grab(FINVIZ.labels.sharesFloat);
  const shortRatioRaw = grab(FINVIZ.labels.shortRatio);
  if (shortFloatRaw == null && floatRaw == null && shortRatioRaw == null) return null;

  return {
    shortFloatPct: shortFloatRaw != null ? parseHumanNumber(shortFloatRaw) : null,
    floatShares: floatRaw != null ? parseHumanNumber(floatRaw) : null,
    shortRatio: shortRatioRaw != null ? parseHumanNumber(shortRatioRaw) : null,
  };
}
