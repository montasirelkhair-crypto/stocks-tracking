import { FUNNEL, GBP_USD } from '../constants/config';
import { FINVIZ } from '../constants/finviz';
import { GOOGLE_NEWS } from '../constants/news';
import { STOCKTWITS } from '../constants/stocktwits';
import { YAHOO } from '../constants/yahoo';
import { isAbort, mapPool } from '../lib/http';
import { fmtCompact, fmtDate, fmtMoney, fmtPct, fmtPrice, fmtX } from '../lib/format';
import {
  curve,
  lastEma,
  mean,
  pctChange,
  rsi,
  volatilityPct,
  volumeVsAvg,
  volumeZScore,
} from '../lib/math';
import { getCatalyst, type CatalystInfo } from '../sources/googleNews';
import { getStats as getFinvizStats, type FinvizStats } from '../sources/finviz';
import { getStockMentions, type MentionStats } from '../sources/reddit';
import { getStream, getTrendingStocks, type StreamStats } from '../sources/stocktwits';
import { getChart, getQuotes, getScreener, type YahooQuote } from '../sources/yahoo';
import type { Candidate, FactorScore, RiskFlag, ScoredPick } from '../types';
import type { PipelineContext } from './context';
import { buildWhy, combineScore, factor, penaltyFactor } from './scoring';

const EXCLUDED_QUOTE_TYPES = new Set(['ETF', 'MUTUALFUND', 'INDEX', 'FUTURE', 'CURRENCY']);

/** Approximate USD price for liquidity math (GBp = pence). */
function priceUsd(price: number, currency: string | undefined): number {
  if (currency === 'GBp') return (price / 100) * GBP_USD;
  if (currency === 'GBP') return price * GBP_USD;
  return price;
}

function mcapToUsd(mcap: number, currency: string | undefined): number {
  if (currency === 'GBp' || currency === 'GBP') return mcap * GBP_USD;
  return mcap;
}

export async function runStockPipeline(ctx: PipelineContext): Promise<ScoredPick[]> {
  const { settings, log, warn, progress } = ctx;
  const candidates = new Map<string, Candidate>();
  const redditStats = new Map<string, MentionStats>();

  const add = (
    symbol: string,
    name: string,
    tag: string,
    pre: number,
    extra?: Partial<Candidate>,
  ) => {
    const sym = symbol.toUpperCase();
    if (!/^[A-Z0-9.-]{1,10}$/.test(sym) || sym.includes('=') || sym.startsWith('^')) return;
    const existing = candidates.get(sym);
    if (existing) {
      existing.preScore += pre;
      if (!existing.sourceTags.includes(tag)) existing.sourceTags.push(tag);
      Object.assign(existing, pruneUndefined(extra ?? {}));
    } else {
      candidates.set(sym, {
        asset: 'stock',
        symbol: sym,
        name,
        yahooSymbol: sym,
        sourceTags: [tag],
        preScore: pre,
        ...pruneUndefined(extra ?? {}),
      });
    }
  };

  // ---- Layer 1: StockTwits trending -------------------------------------
  log('info', 'Fetching trending symbols…', 'stocktwits');
  try {
    const trending = await getTrendingStocks(ctx);
    trending.forEach((t, i) => add(t.symbol, t.title, 'trending', 18 + Math.max(0, 12 - i * 0.5)));
    log('success', `${trending.length} trending symbols`, 'stocktwits');
  } catch (e) {
    if (isAbort(e)) throw e;
    warn('stocktwits', 'Trending symbols unavailable');
  }
  progress(0.06);

  // ---- Layer 2+3: Yahoo screeners ----------------------------------------
  const ingestScreener = (rows: YahooQuote[], tag: 'gainer' | 'anomaly') => {
    for (const q of rows) {
      if (q.quoteType && EXCLUDED_QUOTE_TYPES.has(q.quoteType.toUpperCase())) continue;
      const change = q.regularMarketChangePercent ?? 0;
      const pre = tag === 'gainer' ? 14 + Math.min(20, Math.max(0, change) / 3) : 8 + Math.min(6, Math.max(0, change) / 5);
      add(q.symbol, q.shortName ?? q.longName ?? q.symbol, tag, pre, {
        price: q.regularMarketPrice,
        currency: q.currency,
        marketCapUsd: q.marketCap != null ? mcapToUsd(q.marketCap, q.currency) : undefined,
        change24h: q.regularMarketChangePercent,
        volume24h: q.regularMarketVolume,
        earningsTs: q.earningsTimestamp != null ? q.earningsTimestamp * 1000 : undefined,
        firstTradeTs: q.firstTradeDateMilliseconds,
      });
    }
  };
  log('info', 'Fetching day-gainers screener…', 'yahoo');
  try {
    ingestScreener(await getScreener(YAHOO.screeners.gainers, ctx), 'gainer');
    log('success', 'Day gainers loaded', 'yahoo');
  } catch (e) {
    if (isAbort(e)) throw e;
    warn('yahoo', 'Day-gainers screener unavailable');
  }
  progress(0.12);
  log('info', 'Fetching most-active screener…', 'yahoo');
  try {
    ingestScreener(await getScreener(YAHOO.screeners.mostActive, ctx), 'anomaly');
    log('success', 'Most actives loaded', 'yahoo');
  } catch (e) {
    if (isAbort(e)) throw e;
    warn('yahoo', 'Most-actives screener unavailable');
  }
  progress(0.18);

  // ---- Layer 4: Reddit mention risers ------------------------------------
  log('info', 'Scanning subreddits for mention risers…', 'reddit');
  try {
    const mentions = await getStockMentions(ctx);
    mentions.forEach((m, sym) => {
      redditStats.set(sym, m);
      if (m.count >= 2) {
        const velocityBonus = m.velocity != null ? Math.min(10, m.velocity * 2) : 0;
        add(sym, sym, 'social', 6 + Math.min(16, m.count * 1.5) + velocityBonus, {
          redditCount: m.count,
          redditVelocity: m.velocity,
        });
      }
    });
    log('success', `${mentions.size} tickers mentioned across subs`, 'reddit');
  } catch (e) {
    if (isAbort(e)) throw e;
    warn('reddit', 'Stock subreddits unavailable');
  }
  progress(0.24);

  // ---- Layer 5: watchlist -------------------------------------------------
  for (const sym of settings.watchlist) {
    if (sym.trim()) add(sym.trim(), sym.trim(), 'watchlist', 12);
  }
  log('info', `${candidates.size} raw candidates from all layers`, 'funnel');

  // Attach reddit stats to candidates that arrived from other layers.
  candidates.forEach((c) => {
    const m = redditStats.get(c.symbol);
    if (m && c.redditCount == null) {
      c.redditCount = m.count;
      c.redditVelocity = m.velocity;
    }
  });

  // ---- Enrich + filter ----------------------------------------------------
  const bounded = [...candidates.values()]
    .sort((a, b) => b.preScore - a.preScore)
    .slice(0, FUNNEL.maxCandidatesPerPipeline);

  const needQuote = bounded.filter((c) => c.marketCapUsd == null || c.earningsTs == null);
  log('info', `Enriching ${needQuote.length} candidates with quotes…`, 'yahoo');
  try {
    const quotes = await getQuotes(needQuote.map((c) => c.symbol), ctx);
    for (const c of bounded) {
      const q = quotes[c.symbol];
      if (!q) continue;
      if (q.quoteType && EXCLUDED_QUOTE_TYPES.has(q.quoteType.toUpperCase())) c.preScore = -1;
      if (c.marketCapUsd == null && q.marketCap != null) c.marketCapUsd = mcapToUsd(q.marketCap, q.currency);
      if (c.price == null) c.price = q.regularMarketPrice;
      if (c.currency == null) c.currency = q.currency;
      if (c.earningsTs == null && q.earningsTimestamp != null) c.earningsTs = q.earningsTimestamp * 1000;
      if (c.firstTradeTs == null) c.firstTradeTs = q.firstTradeDateMilliseconds;
      if (c.name === c.symbol) c.name = q.shortName ?? q.longName ?? c.symbol;
    }
  } catch (e) {
    if (isAbort(e)) throw e;
    warn('yahoo', 'Quote enrichment failed — market caps may be missing');
  }

  const floor = settings.mcapFloorUsd;
  const filtered = bounded.filter((c) => {
    if (c.preScore < 0) return false;
    if (c.marketCapUsd != null && c.marketCapUsd < floor) return false;
    if (c.price != null && priceUsd(c.price, c.currency) < 0.05) return false;
    return true;
  });
  log(
    'info',
    `${filtered.length} candidates pass the $${fmtCompact(floor)} mcap floor`,
    'funnel',
  );
  progress(0.3);

  // ---- Deep scoring -------------------------------------------------------
  const deepCount = Math.min(
    Math.max(settings.deepScorePerPipeline, FUNNEL.minDeepScore),
    FUNNEL.maxDeepScore,
  );
  const shortlist = filtered.sort((a, b) => b.preScore - a.preScore).slice(0, deepCount);
  log('info', `Deep-scoring top ${shortlist.length} stock candidates…`, 'funnel');

  let finvizFailures = 0;
  let done = 0;
  const results = await mapPool(shortlist, 5, async (cand) => {
    const pick = await scoreStock(cand, ctx, {
      finvizEnabled: () => finvizFailures < FINVIZ.maxConsecutiveFailures,
      finvizFailed: () => {
        finvizFailures++;
        if (finvizFailures === FINVIZ.maxConsecutiveFailures) {
          warn('finviz', 'Blocked or unavailable — short interest/float skipped');
        }
      },
      finvizSucceeded: () => {
        finvizFailures = 0;
      },
    });
    done++;
    progress(0.3 + (done / shortlist.length) * 0.68);
    if (pick) log('info', `${cand.symbol} scored ${pick.score}`, 'score');
    return pick;
  });

  const picks: ScoredPick[] = [];
  for (const r of results) {
    if (r.status === 'fulfilled' && r.value) picks.push(r.value);
  }
  picks.sort((a, b) => b.score - a.score);
  progress(1);
  log('success', `Stock pipeline done: ${picks.length} scored`, 'funnel');
  return picks.slice(0, FUNNEL.topN);
}

interface FinvizGate {
  finvizEnabled: () => boolean;
  finvizFailed: () => void;
  finvizSucceeded: () => void;
}

async function scoreStock(
  cand: Candidate,
  ctx: PipelineContext,
  gate: FinvizGate,
): Promise<ScoredPick | null> {
  const chart = await getChart(cand.symbol, '3mo', ctx).catch((e) => {
    if (isAbort(e)) throw e;
    return null;
  });
  if (!chart || chart.series.c.length < 10) {
    ctx.log('warn', `${cand.symbol}: no usable price history — skipped`, 'yahoo');
    return null;
  }
  const { series } = chart;
  const closes = series.c;
  const price = chart.lastPrice ?? (closes[closes.length - 1] as number);
  const currency = chart.currency;

  let stream: StreamStats | null = null;
  try {
    stream = await getStream(cand.symbol, ctx);
  } catch (e) {
    if (isAbort(e)) throw e;
  }

  let catalyst: CatalystInfo | null = null;
  try {
    catalyst = await getCatalyst(`"${cand.symbol}" stock`, ctx);
  } catch (e) {
    if (isAbort(e)) throw e;
  }

  const isUS = !cand.symbol.includes('.');
  let finviz: FinvizStats | null = null;
  if (isUS && gate.finvizEnabled()) {
    try {
      finviz = await getFinvizStats(cand.symbol, ctx);
      if (finviz) gate.finvizSucceeded();
      else gate.finvizFailed();
    } catch (e) {
      if (isAbort(e)) throw e;
      gate.finvizFailed();
    }
  }

  // ---- Momentum -----------------------------------------------------------
  const factors: FactorScore[] = [];
  const m5 = pctChange(closes, 5);
  const m20 = pctChange(closes, 20);
  const m60 = pctChange(closes, 60);
  factors.push(
    factor('mom5', '5d momentum', 'momentum',
      m5 == null ? null : curve(m5, [[-15, 10], [-5, 30], [0, 45], [5, 62], [15, 82], [30, 93], [60, 97]]),
      m5 == null ? 'insufficient history' : `5d ${fmtPct(m5)}`),
    factor('mom20', '20d momentum', 'momentum',
      m20 == null ? null : curve(m20, [[-25, 10], [-10, 30], [0, 45], [10, 65], [30, 85], [60, 94]]),
      m20 == null ? 'insufficient history' : `20d ${fmtPct(m20)}`, 1.2),
    factor('mom60', '60d momentum', 'momentum',
      m60 == null ? null : curve(m60, [[-40, 15], [0, 45], [20, 68], [50, 84], [120, 92]]),
      m60 == null ? 'insufficient history' : `60d ${fmtPct(m60)}`, 0.8),
  );

  const e20 = lastEma(closes, 20);
  const e50 = lastEma(closes, 50);
  if (e20 != null && e50 != null) {
    const distPct = ((price - e20) / e20) * 100;
    let s: number;
    let d: string;
    if (price > e20 && e20 > e50) {
      s = 88;
      d = 'above rising 20/50 EMA stack';
    } else if (price > e20 && price > e50) {
      s = 70;
      d = 'above both EMAs (20<50, recovering)';
    } else if (price > e50) {
      s = 58;
      d = 'above 50 EMA, below 20 EMA';
    } else {
      s = 25;
      d = 'below 20 & 50 EMA';
    }
    if (distPct > 20) {
      s = Math.min(s, 70);
      d += ` but ${fmtPct(distPct)} extended over 20 EMA`;
    }
    factors.push(factor('ema', 'EMA position', 'momentum', s, d));
  } else {
    factors.push(factor('ema', 'EMA position', 'momentum', null, 'insufficient history'));
  }

  const rsiVal = rsi(closes, 14);
  factors.push(
    factor('rsi', 'RSI regime', 'momentum',
      rsiVal == null ? null : curve(rsiVal, [[20, 25], [30, 35], [45, 55], [55, 88], [65, 90], [72, 72], [80, 48], [90, 35]]),
      rsiVal == null ? 'insufficient history' : `RSI ${rsiVal.toFixed(0)}`, 0.8),
  );

  // ---- Volume ---------------------------------------------------------------
  const vz = volumeZScore(series.v);
  const vAvg = volumeVsAvg(series.v);
  factors.push(
    factor('volz', 'Volume z-score', 'volume',
      vz == null ? null : curve(vz, [[-1, 20], [0, 45], [1, 65], [2, 80], [3, 90], [5, 96]]),
      vz == null ? 'insufficient history' : `volume ${vz.toFixed(1)}σ vs 30d${vAvg != null ? ` (${fmtX(vAvg)} avg)` : ''}`),
  );

  // ---- Social ----------------------------------------------------------------
  factors.push(
    factor('stvel', 'StockTwits velocity', 'social',
      stream == null ? null : curve(stream.perHour, [[0.2, 30], [1, 50], [3, 68], [8, 82], [20, 92], [50, 97]]),
      stream == null ? 'stream unavailable' : `${stream.perHour.toFixed(1)} msgs/hr`),
    factor('stshift', 'Sentiment shift', 'social',
      stream?.bullShiftPts == null ? null : curve(stream.bullShiftPts, [[-30, 20], [-10, 38], [0, 50], [10, 66], [25, 82], [50, 93]]),
      stream?.bullShiftPts == null ? 'too few tagged messages' : `bull ratio ${stream.bullShiftPts >= 0 ? '+' : ''}${stream.bullShiftPts.toFixed(0)}pts recent vs prior`, 0.9),
    factor('stbull', 'Bullish ratio', 'social',
      stream?.bullPct == null ? null : curve(stream.bullPct, [[20, 25], [50, 55], [70, 75], [90, 90]]),
      stream?.bullPct == null ? 'too few tagged messages' : `${stream.bullPct.toFixed(0)}% bullish`, 0.6),
  );
  const rVel = cand.redditVelocity;
  const rCount = cand.redditCount;
  factors.push(
    factor('reddit', 'Reddit velocity', 'social',
      rCount == null
        ? null
        : rVel != null
          ? curve(rVel, [[0.5, 35], [1, 50], [2, 70], [4, 85], [8, 95]])
          : curve(rCount, [[1, 50], [3, 62], [8, 75], [20, 88], [40, 95]]),
      rCount == null
        ? 'no subreddit mentions'
        : rVel != null
          ? `${rCount.toFixed(0)} weighted mentions, ${fmtX(rVel)} baseline`
          : `${rCount.toFixed(0)} weighted mentions (no baseline yet)`),
  );

  // ---- Catalyst ----------------------------------------------------------------
  if (catalyst != null && catalyst.freshnessHours != null) {
    const base = curve(catalyst.freshnessHours, [[2, 95], [6, 90], [24, 80], [48, 68], [96, 52], [168, 42], [336, 30]]);
    const s = Math.min(100, base + Math.min(8, catalyst.count48h * 1.5));
    factors.push(
      factor('news', 'News freshness', 'catalyst', s,
        `newest headline ${catalyst.freshnessHours < 24 ? `${catalyst.freshnessHours.toFixed(0)}h` : `${(catalyst.freshnessHours / 24).toFixed(0)}d`} ago, ${catalyst.count48h} in 48h`),
    );
  } else {
    factors.push(factor('news', 'News freshness', 'catalyst', catalyst == null ? null : 25, catalyst == null ? 'news feed unavailable' : 'no recent headlines'));
  }

  const now = Date.now();
  let earningsDetail = 'earnings date unknown';
  let earningsScore: number | null = null;
  let daysToEarnings: number | null = null;
  if (cand.earningsTs != null) {
    daysToEarnings = (cand.earningsTs - now) / 86_400_000;
    if (daysToEarnings >= -2 && daysToEarnings < 0) {
      earningsScore = 62;
      earningsDetail = 'earnings just reported';
    } else if (daysToEarnings >= 0) {
      earningsScore = curve(daysToEarnings, [[0, 80], [7, 85], [21, 72], [45, 55], [90, 42]]);
      earningsDetail = `earnings in ${Math.round(daysToEarnings)}d`;
    } else {
      earningsScore = 45;
      earningsDetail = 'earnings recently passed';
    }
  }
  factors.push(factor('earnings', 'Earnings proximity', 'catalyst', earningsScore, earningsDetail, 0.8));

  // ---- 2x plausibility ------------------------------------------------------------
  const atr = volatilityPct(series, 14);
  factors.push(
    factor('vol', 'Volatility (ATR%)', 'plausibility',
      atr == null ? null : curve(atr, [[0.8, 25], [2, 48], [4, 70], [7, 88], [12, 92], [20, 80]]),
      atr == null ? 'insufficient history' : `${atr.toFixed(1)}% daily range — 2x ${atr >= 4 ? 'statistically plausible' : 'would be a stretch'}`),
  );
  const mcap = cand.marketCapUsd;
  factors.push(
    factor('size', 'Size (mcap)', 'plausibility',
      mcap == null ? null : curve(Math.log10(Math.max(mcap, 1)), [[7.7, 90], [8.4, 80], [9, 68], [9.7, 50], [10.3, 35], [11, 20], [11.7, 12]]),
      mcap == null ? 'market cap unknown' : `${fmtMoney(mcap)} mcap`),
  );
  if (finviz && (finviz.shortFloatPct != null || finviz.floatShares != null)) {
    let s = finviz.shortFloatPct != null
      ? curve(finviz.shortFloatPct, [[1, 40], [5, 55], [10, 70], [20, 86], [35, 94]])
      : 50;
    const bits: string[] = [];
    if (finviz.shortFloatPct != null) bits.push(`${finviz.shortFloatPct.toFixed(1)}% short float`);
    if (finviz.floatShares != null) {
      bits.push(`${fmtCompact(finviz.floatShares)} float`);
      if (finviz.floatShares < 30e6) s = Math.min(100, s + 8);
    }
    factors.push(factor('squeeze', 'Float / short interest', 'plausibility', s, bits.join(', '), 0.8));
  } else {
    factors.push(factor('squeeze', 'Float / short interest', 'plausibility', null, 'Finviz data unavailable', 0.8));
  }

  // ---- Risk flags -------------------------------------------------------------------
  const flags: RiskFlag[] = [];
  const week = pctChange(closes, 5);
  if (week != null && week > 35) {
    flags.push({
      key: 'chase',
      label: 'Chase risk',
      detail: `already ${fmtPct(week)} in ~1 week`,
      penalty: week > 100 ? 40 : week > 60 ? 25 : 12,
    });
  }
  const priceUsdNow = priceUsd(price, currency);
  const avgVol30 = mean(series.v.slice(-30));
  const avgDollarVol = avgVol30 * priceUsdNow;
  if (avgDollarVol > 0 && avgDollarVol < 5e6) {
    flags.push({
      key: 'illiquid',
      label: 'Illiquid',
      detail: `~$${fmtCompact(avgDollarVol)}/day average turnover`,
      penalty: avgDollarVol < 1e6 ? 32 : 15,
    });
  }
  if (catalyst && catalyst.dilutionHits.length > 0) {
    flags.push({
      key: 'dilution',
      label: 'Dilution keywords',
      detail: `recent news mentions: ${catalyst.dilutionHits.join(', ')}`,
      penalty: 25,
    });
  }
  const firstTrade = cand.firstTradeTs ?? chart.firstTradeTs;
  if ((firstTrade != null && now - firstTrade < 120 * 86_400_000) || closes.length < 40) {
    flags.push({
      key: 'newlisting',
      label: 'Recent listing',
      detail: 'limited trading history',
      penalty: 14,
    });
  }
  factors.push(penaltyFactor(flags));

  // ---- Combine ------------------------------------------------------------------------
  const combined = combineScore(factors, ctx.settings.weights);
  const ch30 = pctChange(closes, 21);

  const sentimentBits: string[] = [];
  if (stream) {
    sentimentBits.push(
      `StockTwits ${stream.bullPct != null ? `${stream.bullPct.toFixed(0)}% bullish` : 'untagged'}${stream.bullShiftPts != null ? ` (${stream.bullShiftPts >= 0 ? '+' : ''}${stream.bullShiftPts.toFixed(0)}pts)` : ''}, ${stream.perHour.toFixed(1)} msg/hr`,
    );
  }
  if (rCount != null) {
    sentimentBits.push(`Reddit ${rCount.toFixed(0)} mentions${rVel != null ? ` (${fmtX(rVel)})` : ''}`);
  }

  const stats = [
    { label: 'Price', value: fmtPrice(price, currency) },
    { label: 'Mcap', value: mcap != null ? fmtMoney(mcap) : '—' },
    { label: 'Vol vs 30d', value: vAvg != null ? fmtX(vAvg) : '—' },
    { label: '7d', value: week != null ? fmtPct(week) : '—' },
    { label: '30d', value: ch30 != null ? fmtPct(ch30) : '—' },
    {
      label: 'Earnings',
      value:
        cand.earningsTs != null && daysToEarnings != null && daysToEarnings >= 0
          ? `${fmtDate(cand.earningsTs)} (${Math.round(daysToEarnings)}d)`
          : '—',
    },
  ];

  const links = [
    { label: 'StockTwits', url: STOCKTWITS.symbolPage(cand.symbol) },
    { label: 'Yahoo', url: YAHOO.quotePage(cand.symbol) },
    { label: 'News', url: GOOGLE_NEWS.searchPage(`${cand.symbol} stock`) },
  ];
  if (isUS) links.push({ label: 'Finviz', url: FINVIZ.quotePage(cand.symbol) });

  return {
    asset: 'stock',
    symbol: cand.symbol,
    name: cand.name,
    refId: cand.symbol,
    score: combined.total,
    factors,
    groupScores: combined.groupScores,
    missing: combined.missing,
    why: buildWhy(cand.sourceTags, factors),
    flags,
    stats,
    links,
    price,
    currency,
    marketCapUsd: mcap,
    change7d: week ?? undefined,
    change30d: ch30 ?? undefined,
    volumeVsAvg: vAvg ?? undefined,
    sentiment: sentimentBits.length > 0 ? sentimentBits.join(' · ') : undefined,
    nextCatalyst:
      daysToEarnings != null && daysToEarnings >= 0
        ? `Earnings in ${Math.round(daysToEarnings)}d`
        : catalyst?.topHeadline?.slice(0, 80),
    sourceTags: cand.sourceTags,
  };
}

function pruneUndefined<T extends object>(obj: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  }
  return out;
}
