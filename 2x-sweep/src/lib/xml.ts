/** Minimal RSS/HTML parsing helpers that work in React Native (Hermes) —
 * regex-based, no DOM and no Node-only libraries. */

export interface RssItem {
  title: string;
  link: string;
  pubDate: number | null; // ms epoch
  source: string | null;
}

const ITEM_RE = /<item[\s>][\s\S]*?<\/item>/g;

export function parseRss(xml: string): RssItem[] {
  const items: RssItem[] = [];
  const blocks = xml.match(ITEM_RE) ?? [];
  for (const block of blocks) {
    const title = decodeEntities(stripCdata(tagContent(block, 'title') ?? '')).trim();
    if (!title) continue;
    const link = stripCdata(tagContent(block, 'link') ?? '').trim();
    const pubRaw = tagContent(block, 'pubDate');
    let pubDate: number | null = null;
    if (pubRaw) {
      const parsed = Date.parse(pubRaw.trim());
      if (!Number.isNaN(parsed)) pubDate = parsed;
    }
    const source = decodeEntities(stripCdata(tagContent(block, 'source') ?? '')).trim() || null;
    items.push({ title, link, pubDate, source });
  }
  return items;
}

function tagContent(block: string, tag: string): string | null {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i');
  const m = block.match(re);
  return m ? (m[1] as string) : null;
}

function stripCdata(s: string): string {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
}

export function stripTags(html: string): string {
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCharCode(parseInt(d, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&(?:apos|#39);/g, "'")
    .replace(/&nbsp;/g, ' ');
}

/** Parse values like "12.34%", "45.2M", "1.2B", "0.87" into numbers.
 * Suffix multipliers: K/M/B/T. Returns null when unparseable. */
export function parseHumanNumber(raw: string): number | null {
  const s = raw.trim().replace(/,/g, '');
  const m = s.match(/^(-?\d+(?:\.\d+)?)\s*([KMBT])?%?$/i);
  if (!m) return null;
  let n = parseFloat(m[1] as string);
  const suffix = (m[2] ?? '').toUpperCase();
  if (suffix === 'K') n *= 1e3;
  else if (suffix === 'M') n *= 1e6;
  else if (suffix === 'B') n *= 1e9;
  else if (suffix === 'T') n *= 1e12;
  return Number.isFinite(n) ? n : null;
}
