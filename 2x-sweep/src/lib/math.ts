import type { DailySeries } from '../types';

export function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

export function mean(xs: number[]): number {
  if (xs.length === 0) return 0;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

export function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  const a = s[mid] as number;
  if (s.length % 2 === 1) return a;
  const b = s[mid - 1] as number;
  return (a + b) / 2;
}

export function stdev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((acc, x) => acc + (x - m) * (x - m), 0) / (xs.length - 1));
}

/** Percent change over the last n bars of a close series (e.g. n=5 → 5-bar). */
export function pctChange(closes: number[], n: number): number | null {
  if (closes.length < n + 1) return null;
  const last = closes[closes.length - 1] as number;
  const prev = closes[closes.length - 1 - n] as number;
  if (prev === 0) return null;
  return (last / prev - 1) * 100;
}

export function emaSeries(values: number[], period: number): number[] {
  const out: number[] = [];
  if (values.length === 0) return out;
  const k = 2 / (period + 1);
  let e = values[0] as number;
  for (const v of values) {
    e = v * k + e * (1 - k);
    out.push(e);
  }
  return out;
}

export function lastEma(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const s = emaSeries(values, period);
  return s.length > 0 ? (s[s.length - 1] as number) : null;
}

/** Wilder RSI on closes. */
export function rsi(closes: number[], period = 14): number | null {
  if (closes.length < period + 1) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = (closes[i] as number) - (closes[i - 1] as number);
    if (d >= 0) gain += d;
    else loss -= d;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = (closes[i] as number) - (closes[i - 1] as number);
    avgGain = (avgGain * (period - 1) + Math.max(d, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-d, 0)) / period;
  }
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

/** Z-score of the mean of the last `recent` values vs the prior `window`. */
export function volumeZScore(volumes: number[], recent = 3, window = 30): number | null {
  if (volumes.length < recent + 10) return null;
  const tail = volumes.slice(-recent);
  const base = volumes.slice(-(recent + window), -recent);
  if (base.length < 10) return null;
  const m = mean(base);
  const sd = stdev(base);
  if (sd === 0) return null;
  return (mean(tail) - m) / sd;
}

/** Ratio of recent average volume to the 30d baseline (for display). */
export function volumeVsAvg(volumes: number[], recent = 3, window = 30): number | null {
  if (volumes.length < recent + 10) return null;
  const tail = mean(volumes.slice(-recent));
  const base = mean(volumes.slice(-(recent + window), -recent));
  if (base === 0) return null;
  return tail / base;
}

/** ATR% when h/l are present; otherwise stdev of daily returns as a proxy.
 * Returned as percent of price (daily). */
export function volatilityPct(series: DailySeries, period = 14): number | null {
  const { c, h, l } = series;
  if (c.length < period + 1) return null;
  const last = c[c.length - 1] as number;
  if (last === 0) return null;
  if (h && l && h.length === c.length && l.length === c.length) {
    const trs: number[] = [];
    for (let i = c.length - period; i < c.length; i++) {
      const hi = h[i] as number;
      const lo = l[i] as number;
      const pc = c[i - 1] as number;
      trs.push(Math.max(hi - lo, Math.abs(hi - pc), Math.abs(lo - pc)));
    }
    return (mean(trs) / last) * 100;
  }
  const rets: number[] = [];
  const start = Math.max(1, c.length - period * 2);
  for (let i = start; i < c.length; i++) {
    const prev = c[i - 1] as number;
    if (prev !== 0) rets.push(((c[i] as number) / prev - 1) * 100);
  }
  if (rets.length < 5) return null;
  return stdev(rets);
}

/** Piecewise-linear mapping of a raw metric to a 0-100 score.
 * Points must be sorted by x; values outside the range clamp to the ends. */
export function curve(x: number, points: [number, number][]): number {
  if (points.length === 0) return 50;
  const first = points[0] as [number, number];
  if (x <= first[0]) return first[1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i - 1] as [number, number];
    const [x2, y2] = points[i] as [number, number];
    if (x <= x2) {
      if (x2 === x1) return y2;
      return y1 + ((x - x1) / (x2 - x1)) * (y2 - y1);
    }
  }
  const last = points[points.length - 1] as [number, number];
  return last[1];
}

/** Value of a daily series at (the first bar on/after) a target timestamp. */
export function priceAt(series: DailySeries, targetMs: number): number | null {
  const { t, c } = series;
  for (let i = 0; i < t.length; i++) {
    if ((t[i] as number) >= targetMs) return c[i] as number;
  }
  return null;
}

/** Max close strictly after fromMs and on/before toMs. */
export function maxCloseBetween(series: DailySeries, fromMs: number, toMs: number): number | null {
  const { t, c } = series;
  let best: number | null = null;
  for (let i = 0; i < t.length; i++) {
    const ts = t[i] as number;
    if (ts > fromMs && ts <= toMs) {
      const v = c[i] as number;
      if (best == null || v > best) best = v;
    }
  }
  return best;
}
