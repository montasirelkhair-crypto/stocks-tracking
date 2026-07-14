/** Number/currency formatting without relying on full Intl support. */

export function fmtCompact(n: number, digits = 1): string {
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 1e12) return `${sign}${trim((abs / 1e12).toFixed(digits))}T`;
  if (abs >= 1e9) return `${sign}${trim((abs / 1e9).toFixed(digits))}B`;
  if (abs >= 1e6) return `${sign}${trim((abs / 1e6).toFixed(digits))}M`;
  if (abs >= 1e3) return `${sign}${trim((abs / 1e3).toFixed(digits))}k`;
  return `${sign}${trim(abs.toFixed(digits))}`;
}

function trim(s: string): string {
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
}

export function currencySymbol(currency: string | undefined): string {
  switch ((currency ?? 'USD').toUpperCase()) {
    case 'USD':
      return '$';
    case 'GBP':
      return '£';
    case 'EUR':
      return '€';
    case 'GBP-PENCE':
    case 'GBX':
      return '£';
    default:
      return `${currency} `;
  }
}

/** Compact money amount, e.g. $1.2B / £340M. GBp (pence) is converted to £. */
export function fmtMoney(n: number, currency = 'USD'): string {
  if (currency === 'GBp') return `£${fmtCompact(n / 100)}`;
  return `${currencySymbol(currency)}${fmtCompact(n)}`;
}

/** Full-precision price. Small crypto prices keep significant digits;
 * LSE prices quoted in pence render as e.g. "412.5p". */
export function fmtPrice(n: number, currency = 'USD'): string {
  if (currency === 'GBp') return `${n.toFixed(n >= 100 ? 1 : 2)}p`;
  const sym = currencySymbol(currency);
  if (n === 0) return `${sym}0`;
  const abs = Math.abs(n);
  if (abs >= 1000) return `${sym}${fmtCompact(n, 2)}`;
  if (abs >= 1) return `${sym}${n.toFixed(2)}`;
  // keep 3 significant digits for sub-$1 prices
  const digits = Math.max(2, 2 - Math.floor(Math.log10(abs)));
  return `${sym}${n.toFixed(Math.min(digits, 10))}`;
}

export function fmtPct(n: number, signed = true): string {
  const sign = signed && n > 0 ? '+' : '';
  const abs = Math.abs(n);
  const digits = abs >= 100 ? 0 : abs >= 10 ? 1 : 2;
  return `${sign}${n.toFixed(digits)}%`;
}

export function fmtX(n: number): string {
  return `${n >= 10 ? n.toFixed(0) : n.toFixed(1)}×`;
}

export function timeAgo(ts: number): string {
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}

export function fmtDate(ts: number): string {
  const d = new Date(ts);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d.getDate()} ${months[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`;
}

export function fmtDuration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}m ${s}s`;
}
