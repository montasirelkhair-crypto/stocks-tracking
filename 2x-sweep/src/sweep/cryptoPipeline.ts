import { BINANCE } from '../constants/binance';
import {
  COINGECKO,
  DERIVATIVE_NAME_MARKERS,
  STABLECOIN_SYMBOLS,
  WRAPPED_SYMBOLS,
} from '../constants/coingecko';
import { CRYPTOPANIC } from '../constants/cryptopanic';
import { FUNNEL } from '../constants/config';
import { REDDIT } from '../constants/reddit';
import { isAbort, mapPool } from '../lib/http';
import { fmtMoney, fmtPct, fmtPrice, fmtX } from '../lib/format';
import {
  curve,
  lastEma,
  pctChange,
  rsi,
  volatilityPct,
  volumeVsAvg,
  volumeZScore,
} from '../lib/math';
import { get24hTickers, getFundingRates, type BinanceTicker } from '../sources/binance';
import {
  getMarketChart,
  getMarkets,
  getMarketsByIds,
  getTrending,
  type CoinMarket,
} from '../sources/coingecko';
import { getPanicSentiment, type PanicSentiment } from '../sources/cryptopanic';
import { getCryptoMentions, type MentionStats } from '../sources/reddit';
import type { Candidate, FactorScore, RiskFlag, ScoredPick } from '../types';
import type { PipelineContext } from './context';
import { buildWhy, combineScore, factor, penaltyFactor } from './scoring';

function isExcludedCoin(symbol: string, name: string): boolean {
  const sym = symbol.toUpperCase();
  if (STABLECOIN_SYMBOLS.has(sym) || WRAPPED_SYMBOLS.has(sym)) return true;
  const lower = name.toLowerCase();
  return DERIVATIVE_NAME_MARKERS.some((m) => lower.includes(m));
}

/** Stablecoin heuristic for coins not in the static list. */
function looksLikeStable(m: CoinMarket): boolean {
  const p = m.current_price;
  const ch = m.price_change_percentage_24h;
  return (
    p != null &&
    p > 0.97 &&
    p < 1.03 &&
    ch != null &&
    Math.abs(ch) < 0.6 &&
    m.symbol.toUpperCase().includes('USD')
  );
}

export interface CryptoShared {
  fundingRates: Map<string, number>;
  panic: Map<string, PanicSentiment> | null;
  panicEnabled: boolean;
}

export async function runCryptoPipeline(ctx: PipelineContext): Promise<ScoredPick[]> {
  const { settings, log, warn, progress } = ctx;
  const candidates = new Map<string, Candidate>(); // keyed by coingecko id

  // ---- Universe: top market pages (also the vocabulary for other layers) ----
  log('info', 'Fetching top-market universe…', 'coingecko');
  let markets: CoinMarket[] = [];
  try {
    markets = await getMarkets(ctx);
  } catch (e) {
    if (isAbort(e)) throw e;
    warn('coingecko', 'Markets universe unavailable — crypto pipeline degraded');
  }
  const byId = new Map<string, CoinMarket>();
  const bySymbol = new Map<string, CoinMarket>();
  for (const m of markets) {
    byId.set(m.id, m);
    const sym = m.symbol.toUpperCase();
    // prefer the larger-mcap coin when symbols collide
    const existing = bySymbol.get(sym);
    if (!existing || (m.market_cap ?? 0) > (existing.market_cap ?? 0)) bySymbol.set(sym, m);
  }
  progress(0.08);

  const add = (m: CoinMarket, tag: string, pre: number, extra?: Partial<Candidate>) => {
    if (isExcludedCoin(m.symbol, m.name) || looksLikeStable(m)) return;
    const existing = candidates.get(m.id);
    if (existing) {
      existing.preScore += pre;
      if (!existing.sourceTags.includes(tag)) existing.sourceTags.push(tag);
      if (extra) Object.assign(existing, extra);
      return;
    }
    candidates.set(m.id, {
      asset: 'crypto',
      symbol: m.symbol.toUpperCase(),
      name: m.name,
      coingeckoId: m.id,
      sourceTags: [tag],
      preScore: pre,
      price: m.current_price ?? undefined,
      currency: 'USD',
      marketCapUsd: m.market_cap ?? undefined,
      change24h: m.price_change_percentage_24h ?? undefined,
      change7d: m.price_change_percentage_7d_in_currency ?? undefined,
      volume24h: m.total_volume ?? undefined,
      athChangePct: m.ath_change_percentage ?? undefined,
      ...extra,
    });
  };

  // ---- Layer: 24h / 7d gainers within the universe --------------------------
  const by24h = [...markets]
    .filter((m) => m.price_change_percentage_24h != null)
    .sort((a, b) => (b.price_change_percentage_24h ?? 0) - (a.price_change_percentage_24h ?? 0))
    .slice(0, COINGECKO.gainersTake);
  for (const m of by24h) add(m, 'gainer', 12 + Math.min(20, (m.price_change_percentage_24h ?? 0) / 5));
  const by7d = [...markets]
    .filter((m) => m.price_change_percentage_7d_in_currency != null)
    .sort(
      (a, b) =>
        (b.price_change_percentage_7d_in_currency ?? 0) -
        (a.price_change_percentage_7d_in_currency ?? 0),
    )
    .slice(0, COINGECKO.gainersTake);
  for (const m of by7d) add(m, 'gainer', 8 + Math.min(12, (m.price_change_percentage_7d_in_currency ?? 0) / 10));
  log('info', `${candidates.size} gainer candidates`, 'coingecko');
  progress(0.14);

  // ---- Layer: CoinGecko trending ---------------------------------------------
  log('info', 'Fetching trending coins…', 'coingecko');
  try {
    const trending = await getTrending(ctx);
    const missingIds = trending.filter((t) => !byId.has(t.id)).map((t) => t.id);
    if (missingIds.length > 0) {
      try {
        const extra = await getMarketsByIds(missingIds, ctx);
        for (const m of extra) {
          byId.set(m.id, m);
          const sym = m.symbol.toUpperCase();
          if (!bySymbol.has(sym)) bySymbol.set(sym, m);
        }
      } catch (e) {
        if (isAbort(e)) throw e;
        log('warn', 'Could not enrich unlisted trending coins', 'coingecko');
      }
    }
    trending.forEach((t, i) => {
      const m = byId.get(t.id);
      if (m) add(m, 'trending', 18 + Math.max(0, 15 - i));
    });
    log('success', `${trending.length} trending coins`, 'coingecko');
  } catch (e) {
    if (isAbort(e)) throw e;
    warn('coingecko', 'Trending list unavailable');
  }
  progress(0.2);

  // ---- Layer: Binance 24h anomalies -------------------------------------------
  log('info', 'Scanning Binance 24h tickers…', 'binance');
  let binanceTickers = new Map<string, BinanceTicker>();
  try {
    binanceTickers = await get24hTickers(ctx);
    const anomalies = [...binanceTickers.values()]
      .filter((t) => t.quoteVolumeUsd >= BINANCE.anomalyMinQuoteVolume && t.changePct > 0)
      .sort((a, b) => b.changePct - a.changePct)
      .slice(0, BINANCE.anomalyTake);
    let matched = 0;
    for (const t of anomalies) {
      const m = bySymbol.get(t.base);
      if (!m) continue; // outside the mcap-verified universe — funnel rule
      matched++;
      add(m, 'anomaly', 10 + Math.min(15, t.changePct / 5), { binanceSymbol: t.binanceSymbol });
    }
    log('success', `${matched} Binance movers matched to universe`, 'binance');
  } catch (e) {
    if (isAbort(e)) throw e;
    warn('binance', '24h tickers unavailable');
  }
  progress(0.26);

  // ---- Layer: Reddit crypto mentions --------------------------------------------
  log('info', 'Scanning crypto subreddits…', 'reddit');
  const redditStats = new Map<string, MentionStats>(); // by SYMBOL
  try {
    const vocab = new Set<string>(bySymbol.keys());
    const mentions = await getCryptoMentions(vocab, ctx);
    mentions.forEach((m, sym) => {
      redditStats.set(sym, m);
      const market = bySymbol.get(sym);
      if (market && m.count >= 2) {
        const velocityBonus = m.velocity != null ? Math.min(10, m.velocity * 2) : 0;
        add(market, 'social', 6 + Math.min(16, m.count * 1.5) + velocityBonus);
      }
    });
    log('success', `${mentions.size} coins mentioned across subs`, 'reddit');
  } catch (e) {
    if (isAbort(e)) throw e;
    warn('reddit', 'Crypto subreddits unavailable');
  }
  candidates.forEach((c) => {
    const m = redditStats.get(c.symbol);
    if (m) {
      c.redditCount = m.count;
      c.redditVelocity = m.velocity;
    }
    const bt = binanceTickers.get(c.symbol);
    if (bt && !c.binanceSymbol) c.binanceSymbol = bt.binanceSymbol;
  });
  progress(0.3);

  // ---- Shared context: funding + headlines ----------------------------------------
  const shared: CryptoShared = {
    fundingRates: new Map(),
    panic: null,
    panicEnabled: settings.cryptopanicToken.trim().length > 0,
  };
  try {
    shared.fundingRates = await getFundingRates(ctx);
    log('success', `${shared.fundingRates.size} funding rates loaded`, 'binance');
  } catch (e) {
    if (isAbort(e)) throw e;
    warn('binance', 'Funding rates unavailable');
  }
  if (shared.panicEnabled) {
    log('info', 'Fetching hot/rising headlines…', 'cryptopanic');
    try {
      shared.panic = await getPanicSentiment(settings.cryptopanicToken, ctx);
      log('success', `Headlines for ${shared.panic?.size ?? 0} coins`, 'cryptopanic');
    } catch (e) {
      if (isAbort(e)) throw e;
      warn('cryptopanic', 'Headline feed unavailable');
    }
  } else {
    warn('cryptopanic', 'No API token set — headline sentiment skipped (Settings)');
  }
  progress(0.34);

  // ---- Filter + shortlist -------------------------------------------------------------
  const floor = settings.mcapFloorUsd;
  const filtered = [...candidates.values()].filter(
    (c) => c.marketCapUsd != null && c.marketCapUsd >= floor,
  );
  log('info', `${filtered.length} candidates pass the $${(floor / 1e6).toFixed(0)}M mcap floor`, 'funnel');

  const deepCount = Math.min(
    Math.max(settings.deepScorePerPipeline, FUNNEL.minDeepScore),
    FUNNEL.maxDeepScore,
  );
  const shortlist = filtered.sort((a, b) => b.preScore - a.preScore).slice(0, deepCount);
  log('info', `Deep-scoring top ${shortlist.length} crypto candidates…`, 'funnel');

  let done = 0;
  const results = await mapPool(shortlist, 5, async (cand) => {
    const pick = await scoreCoin(cand, ctx, shared);
    done++;
    progress(0.34 + (done / shortlist.length) * 0.64);
    if (pick) log('info', `${cand.symbol} scored ${pick.score}`, 'score');
    return pick;
  });

  const picks: ScoredPick[] = [];
  for (const r of results) {
    if (r.status === 'fulfilled' && r.value) picks.push(r.value);
  }
  picks.sort((a, b) => b.score - a.score);
  progress(1);
  log('success', `Crypto pipeline done: ${picks.length} scored`, 'funnel');
  return picks.slice(0, FUNNEL.topN);
}

async function scoreCoin(
  cand: Candidate,
  ctx: PipelineContext,
  shared: CryptoShared,
): Promise<ScoredPick | null> {
  const id = cand.coingeckoId;
  if (!id) return null;
  const series = await getMarketChart(id, ctx).catch((e) => {
    if (isAbort(e)) throw e;
    return null;
  });
  if (!series || series.c.length < 10) {
    ctx.log('warn', `${cand.symbol}: no usable price history — skipped`, 'coingecko');
    return null;
  }
  const closes = series.c;
  const price = cand.price ?? (closes[closes.length - 1] as number);

  const factors: FactorScore[] = [];

  // ---- Momentum (crypto curves are wider than stocks') ----------------------
  const m5 = pctChange(closes, 5);
  const m20 = pctChange(closes, 20);
  const m60 = pctChange(closes, 60);
  factors.push(
    factor('mom5', '5d momentum', 'momentum',
      m5 == null ? null : curve(m5, [[-25, 10], [-8, 30], [0, 45], [8, 62], [25, 82], [50, 93], [100, 96]]),
      m5 == null ? 'insufficient history' : `5d ${fmtPct(m5)}`),
    factor('mom20', '20d momentum', 'momentum',
      m20 == null ? null : curve(m20, [[-40, 10], [-15, 30], [0, 45], [15, 65], [50, 85], [100, 94]]),
      m20 == null ? 'insufficient history' : `20d ${fmtPct(m20)}`, 1.2),
    factor('mom60', '60d momentum', 'momentum',
      m60 == null ? null : curve(m60, [[-60, 15], [0, 45], [30, 68], [80, 84], [200, 92]]),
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
    if (distPct > 35) {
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

  // ---- Volume -----------------------------------------------------------------
  const vz = volumeZScore(series.v);
  const vAvg = volumeVsAvg(series.v);
  factors.push(
    factor('volz', 'Volume z-score', 'volume',
      vz == null ? null : curve(vz, [[-1, 20], [0, 45], [1, 65], [2, 80], [3, 90], [5, 96]]),
      vz == null ? 'insufficient history' : `volume ${vz.toFixed(1)}σ vs 30d${vAvg != null ? ` (${fmtX(vAvg)} avg)` : ''}`),
  );
  const volToMcap =
    cand.volume24h != null && cand.marketCapUsd != null && cand.marketCapUsd > 0
      ? cand.volume24h / cand.marketCapUsd
      : null;
  factors.push(
    factor('volmcap', 'Volume / mcap', 'volume',
      volToMcap == null ? null : curve(volToMcap, [[0.01, 30], [0.05, 55], [0.1, 70], [0.25, 85], [0.5, 92]]),
      volToMcap == null ? 'volume or mcap unknown' : `24h volume = ${fmtPct(volToMcap * 100, false)} of mcap`, 0.8),
  );

  // ---- Social --------------------------------------------------------------------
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

  // ---- Catalyst: CryptoPanic headlines ---------------------------------------------
  const panicEntry = shared.panic?.get(cand.symbol) ?? null;
  if (shared.panic != null) {
    const heat = panicEntry ? panicEntry.hot * 2 + panicEntry.rising : 0;
    factors.push(
      factor('headlines', 'Headline heat', 'catalyst',
        curve(heat, [[0, 38], [1, 60], [3, 75], [6, 88], [12, 95]]),
        panicEntry
          ? `${panicEntry.hot} hot / ${panicEntry.rising} rising headlines`
          : 'no hot headlines'),
    );
  } else {
    factors.push(
      factor('headlines', 'Headline heat', 'catalyst', null,
        shared.panicEnabled ? 'CryptoPanic unavailable' : 'CryptoPanic token not set'),
    );
  }

  // ---- 2x plausibility ----------------------------------------------------------------
  const vol = volatilityPct(series, 14);
  factors.push(
    factor('vol', 'Volatility', 'plausibility',
      vol == null ? null : curve(vol, [[1.5, 25], [4, 50], [7, 72], [12, 90], [20, 92], [35, 78]]),
      vol == null ? 'insufficient history' : `${vol.toFixed(1)}% daily vol — 2x ${vol >= 6 ? 'statistically plausible' : 'would be a stretch'}`),
  );
  const mcap = cand.marketCapUsd;
  factors.push(
    factor('size', 'Size (mcap)', 'plausibility',
      mcap == null ? null : curve(Math.log10(Math.max(mcap, 1)), [[7.7, 90], [8.4, 80], [9, 68], [9.7, 50], [10.3, 35], [11, 20], [12, 8]]),
      mcap == null ? 'market cap unknown' : `${fmtMoney(mcap)} mcap`),
  );
  let athScore: number | null = null;
  let athDetail = 'ATH distance unknown';
  if (cand.athChangePct != null) {
    athScore = curve(cand.athChangePct, [[-97, 60], [-80, 80], [-50, 75], [-30, 60], [-10, 45], [0, 40]]);
    athDetail =
      cand.athChangePct <= -50
        ? `${fmtPct(cand.athChangePct)} from ATH — room to re-rate`
        : `${fmtPct(cand.athChangePct)} from ATH — ${cand.athChangePct > -15 ? 'near highs / parabolic zone' : 'mid-range'}`;
  } else {
    const high90 = Math.max(...closes.slice(-90));
    if (high90 > 0) {
      const dist = (price / high90 - 1) * 100;
      athScore = curve(dist, [[-80, 78], [-50, 72], [-25, 58], [-10, 46], [0, 40]]);
      athDetail = `${fmtPct(dist)} from 90d high (ATH unknown)`;
    }
  }
  factors.push(factor('ath', 'ATH distance', 'plausibility', athScore, athDetail, 0.8));

  // ---- Risk flags -------------------------------------------------------------------------
  const flags: RiskFlag[] = [];
  const week = cand.change7d ?? pctChange(closes, 7);
  if (week != null && week > 40) {
    flags.push({
      key: 'chase',
      label: 'Chase risk',
      detail: `already ${fmtPct(week)} in 7d`,
      penalty: week > 100 ? 35 : week > 60 ? 20 : 10,
    });
  }
  if (cand.volume24h != null && cand.volume24h < 5e6) {
    flags.push({
      key: 'illiquid',
      label: 'Illiquid',
      detail: `$${(cand.volume24h / 1e6).toFixed(1)}M 24h volume`,
      penalty: cand.volume24h < 1e6 ? 35 : 15,
    });
  }
  const funding = shared.fundingRates.get(cand.symbol) ?? null;
  if (funding != null && funding >= BINANCE.fundingWarnPct) {
    flags.push({
      key: 'funding',
      label: 'Crowded longs',
      detail: `funding ${funding.toFixed(3)}%/8h`,
      penalty: funding >= BINANCE.fundingExtremePct ? 25 : 12,
    });
  }
  if (closes.length < 60) {
    flags.push({
      key: 'newlisting',
      label: 'Recent listing',
      detail: `only ${closes.length}d of history`,
      penalty: 14,
    });
  }
  if (volToMcap != null && volToMcap > 0.8) {
    flags.push({
      key: 'washy',
      label: 'Volume > mcap',
      detail: 'possible wash trading',
      penalty: 8,
    });
  }
  factors.push(penaltyFactor(flags));

  // ---- Combine ------------------------------------------------------------------------------
  const combined = combineScore(factors, ctx.settings.weights);
  const ch30 = pctChange(closes, 30);

  const sentimentBits: string[] = [];
  if (panicEntry) sentimentBits.push(`${panicEntry.hot} hot / ${panicEntry.rising} rising headlines`);
  if (rCount != null) sentimentBits.push(`Reddit ${rCount.toFixed(0)} mentions${rVel != null ? ` (${fmtX(rVel)})` : ''}`);
  if (funding != null) sentimentBits.push(`funding ${funding >= 0 ? '+' : ''}${funding.toFixed(3)}%/8h`);

  const stats = [
    { label: 'Price', value: fmtPrice(price, 'USD') },
    { label: 'Mcap', value: mcap != null ? fmtMoney(mcap) : '—' },
    { label: '24h vol', value: cand.volume24h != null ? fmtMoney(cand.volume24h) : '—' },
    { label: '7d', value: week != null ? fmtPct(week) : '—' },
    { label: '30d', value: ch30 != null ? fmtPct(ch30) : '—' },
    { label: 'ATH dist', value: cand.athChangePct != null ? fmtPct(cand.athChangePct) : '—' },
  ];

  const links = [{ label: 'CoinGecko', url: COINGECKO.coinPage(id) }];
  if (cand.binanceSymbol) links.push({ label: 'Binance', url: BINANCE.tradePage(cand.symbol) });
  if (shared.panic != null) links.push({ label: 'CryptoPanic', url: CRYPTOPANIC.currencyPage(cand.symbol) });
  links.push({ label: 'Reddit', url: REDDIT.searchUrl(`$${cand.symbol} crypto`) });

  return {
    asset: 'crypto',
    symbol: cand.symbol,
    name: cand.name,
    refId: id,
    score: combined.total,
    factors,
    groupScores: combined.groupScores,
    missing: combined.missing,
    why: buildWhy(cand.sourceTags, factors),
    flags,
    stats,
    links,
    price,
    currency: 'USD',
    marketCapUsd: mcap,
    change7d: week ?? undefined,
    change30d: ch30 ?? undefined,
    volumeVsAvg: vAvg ?? undefined,
    sentiment: sentimentBits.length > 0 ? sentimentBits.join(' · ') : undefined,
    nextCatalyst: panicEntry?.latestTitle?.slice(0, 80),
    sourceTags: cand.sourceTags,
  };
}
