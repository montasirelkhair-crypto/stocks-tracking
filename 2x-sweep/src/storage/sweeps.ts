import { COINGECKO } from '../constants/coingecko';
import { YAHOO } from '../constants/yahoo';
import { getDb } from '../lib/db';
import { isAbort } from '../lib/http';
import { maxCloseBetween, mean, median, priceAt } from '../lib/math';
import { getMarketChart } from '../sources/coingecko';
import { getChart } from '../sources/yahoo';
import type {
  AssetClass,
  DailySeries,
  PerfBucket,
  ScoredPick,
  SourceContext,
  StoredPick,
  StoredSweep,
  SweepResult,
} from '../types';

const DAY_MS = 86_400_000;

interface PickRow {
  id: string;
  sweep_id: string;
  asset: string;
  symbol: string;
  name: string;
  ref_id: string;
  rank: number;
  score: number;
  entry_price: number;
  currency: string;
  picked_at: number;
  streak: number;
  payload: string;
  r7: number | null;
  r30: number | null;
  r_max: number | null;
  bench7: number | null;
  bench30: number | null;
  last_price: number | null;
  last_price_at: number | null;
}

interface SweepRow {
  id: string;
  started_at: number;
  finished_at: number;
  warnings: string;
  fear_greed: string | null;
  btc_price: number | null;
  spy_price: number | null;
}

function rowToPick(row: PickRow): StoredPick {
  return {
    id: row.id,
    sweepId: row.sweep_id,
    asset: row.asset as AssetClass,
    symbol: row.symbol,
    name: row.name,
    refId: row.ref_id,
    rank: row.rank,
    score: row.score,
    entryPrice: row.entry_price,
    currency: row.currency,
    pickedAt: row.picked_at,
    streak: row.streak,
    payload: JSON.parse(row.payload) as ScoredPick,
    r7: row.r7,
    r30: row.r30,
    rMax: row.r_max,
    bench7: row.bench7,
    bench30: row.bench30,
    lastPrice: row.last_price,
    lastPriceAt: row.last_price_at,
  };
}

/** Persist a finished sweep and its Top 10s; computes 🔥 streaks against the
 * previous sweep's picks of the same asset class. */
export async function persistSweep(result: SweepResult): Promise<void> {
  const db = await getDb();

  const prevStreaks = new Map<string, number>();
  const prevSweep = await db.getFirstAsync<{ id: string }>(
    'SELECT id FROM sweeps ORDER BY started_at DESC LIMIT 1',
  );
  if (prevSweep) {
    const rows = await db.getAllAsync<{ asset: string; symbol: string; streak: number }>(
      'SELECT asset, symbol, streak FROM picks WHERE sweep_id = ?',
      [prevSweep.id],
    );
    for (const r of rows) prevStreaks.set(`${r.asset}:${r.symbol}`, r.streak);
  }

  await db.runAsync(
    'INSERT OR REPLACE INTO sweeps (id, started_at, finished_at, warnings, fear_greed, btc_price, spy_price) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [
      result.id,
      result.startedAt,
      result.finishedAt,
      JSON.stringify(result.warnings),
      result.fearGreed ? JSON.stringify(result.fearGreed) : null,
      result.btcPrice,
      result.spyPrice,
    ],
  );

  const insertPicks = async (picks: ScoredPick[]) => {
    for (let i = 0; i < picks.length; i++) {
      const p = picks[i] as ScoredPick;
      const streak = (prevStreaks.get(`${p.asset}:${p.symbol}`) ?? 0) + 1;
      await db.runAsync(
        `INSERT OR REPLACE INTO picks
           (id, sweep_id, asset, symbol, name, ref_id, rank, score, entry_price, currency, picked_at, streak, payload)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          `${result.id}_${p.asset}_${p.symbol}`,
          result.id,
          p.asset,
          p.symbol,
          p.name,
          p.refId,
          i + 1,
          p.score,
          p.price,
          p.currency,
          result.finishedAt,
          streak,
          JSON.stringify(p),
        ],
      );
    }
  };
  await insertPicks(result.crypto);
  await insertPicks(result.stocks);
}

export interface LoadedSweep {
  sweep: StoredSweep;
  crypto: StoredPick[];
  stocks: StoredPick[];
}

export async function getLatestSweep(): Promise<LoadedSweep | null> {
  const db = await getDb();
  const sweep = await db.getFirstAsync<SweepRow>(
    'SELECT * FROM sweeps ORDER BY started_at DESC LIMIT 1',
  );
  if (!sweep) return null;
  const rows = await db.getAllAsync<PickRow>(
    'SELECT * FROM picks WHERE sweep_id = ? ORDER BY rank ASC',
    [sweep.id],
  );
  const picks = rows.map(rowToPick);
  return {
    sweep: {
      id: sweep.id,
      startedAt: sweep.started_at,
      finishedAt: sweep.finished_at,
      warnings: JSON.parse(sweep.warnings) as StoredSweep['warnings'],
      fearGreed: sweep.fear_greed ? (JSON.parse(sweep.fear_greed) as StoredSweep['fearGreed']) : null,
      btcPrice: sweep.btc_price,
      spyPrice: sweep.spy_price,
    },
    crypto: picks.filter((p) => p.asset === 'crypto'),
    stocks: picks.filter((p) => p.asset === 'stock'),
  };
}

/**
 * Self-grading: fill +7d / +30d forward returns (point-in-time from history),
 * running max return within the 30d window, benchmark (BTC/SPY) returns over
 * the same windows, and latest price for open picks. Runs on app open and
 * after every sweep.
 */
export async function updateForwardReturns(ctx: SourceContext): Promise<number> {
  const db = await getDb();
  const now = Date.now();
  // Picks still inside (or missing grades for) the 30d window need work.
  const rows = await db.getAllAsync<PickRow>(
    'SELECT * FROM picks WHERE r30 IS NULL ORDER BY picked_at ASC',
  );
  if (rows.length === 0) return 0;

  const groups = new Map<string, PickRow[]>();
  for (const row of rows) {
    const key = `${row.asset}:${row.ref_id}`;
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }

  const benchCache = new Map<AssetClass, DailySeries | null>();
  const getBench = async (asset: AssetClass): Promise<DailySeries | null> => {
    if (benchCache.has(asset)) return benchCache.get(asset) ?? null;
    let series: DailySeries | null = null;
    try {
      if (asset === 'crypto') {
        series = await getMarketChart(COINGECKO.benchmarkId, ctx, 180);
      } else {
        const chart = await getChart(YAHOO.benchmarkSymbol, '6mo', ctx);
        series = chart?.series ?? null;
      }
    } catch (e) {
      if (isAbort(e)) throw e;
      series = null;
    }
    benchCache.set(asset, series);
    return series;
  };

  let updated = 0;
  const MAX_SYMBOLS_PER_RUN = 40;
  let processed = 0;
  for (const [, groupRows] of groups) {
    if (processed >= MAX_SYMBOLS_PER_RUN) break;
    processed++;
    const first = groupRows[0] as PickRow;
    const asset = first.asset as AssetClass;
    const oldest = first.picked_at;
    let series: DailySeries | null = null;
    try {
      if (asset === 'crypto') {
        const age = Math.ceil((now - oldest) / DAY_MS) + 40;
        series = await getMarketChart(first.ref_id, ctx, Math.max(180, Math.min(365, age)));
      } else {
        const range = now - oldest > 150 * DAY_MS ? '1y' : '6mo';
        const chart = await getChart(first.ref_id, range, ctx);
        series = chart?.series ?? null;
      }
    } catch (e) {
      if (isAbort(e)) throw e;
      continue;
    }
    if (!series) continue;
    const bench = await getBench(asset);

    for (const row of groupRows) {
      const entry = row.entry_price;
      if (entry <= 0) continue;
      const t7 = row.picked_at + 7 * DAY_MS;
      const t30 = row.picked_at + 30 * DAY_MS;

      let r7 = row.r7;
      let bench7 = row.bench7;
      if (r7 == null && now >= t7) {
        const p = priceAt(series, t7);
        if (p != null) r7 = p / entry - 1;
        if (bench && bench7 == null) {
          const b0 = priceAt(bench, row.picked_at);
          const b1 = priceAt(bench, t7);
          if (b0 != null && b1 != null && b0 > 0) bench7 = b1 / b0 - 1;
        }
      }
      let r30 = row.r30;
      let bench30 = row.bench30;
      if (r30 == null && now >= t30) {
        const p = priceAt(series, t30);
        if (p != null) r30 = p / entry - 1;
        if (bench && bench30 == null) {
          const b0 = priceAt(bench, row.picked_at);
          const b1 = priceAt(bench, t30);
          if (b0 != null && b1 != null && b0 > 0) bench30 = b1 / b0 - 1;
        }
      }
      const maxClose = maxCloseBetween(series, row.picked_at, Math.min(now, t30));
      const rMax = maxClose != null ? maxClose / entry - 1 : row.r_max;
      const lastIdx = series.c.length - 1;
      const lastPrice = series.c[lastIdx] ?? null;
      const lastPriceAt = series.t[lastIdx] ?? null;

      await db.runAsync(
        'UPDATE picks SET r7 = ?, r30 = ?, r_max = ?, bench7 = ?, bench30 = ?, last_price = ?, last_price_at = ? WHERE id = ?',
        [r7, r30, rMax, bench7, bench30, lastPrice, lastPriceAt, row.id],
      );
      updated++;
    }
  }
  return updated;
}

/** Aggregate hit-rates and mean/median forward returns per asset class. */
export async function getPerformance(): Promise<{
  buckets: Record<AssetClass, PerfBucket>;
  rows: StoredPick[];
}> {
  const db = await getDb();
  const rows = await db.getAllAsync<PickRow>('SELECT * FROM picks ORDER BY picked_at DESC LIMIT 400');
  const picks = rows.map(rowToPick);
  const now = Date.now();

  const bucketFor = (asset: AssetClass): PerfBucket => {
    const mine = picks.filter((p) => p.asset === asset);
    const r7s = mine.filter((p) => p.r7 != null).map((p) => p.r7 as number);
    const r30s = mine.filter((p) => p.r30 != null).map((p) => p.r30 as number);
    const b7s = mine.filter((p) => p.bench7 != null).map((p) => p.bench7 as number);
    const b30s = mine.filter((p) => p.bench30 != null).map((p) => p.bench30 as number);
    // Hit-rate universe: picks old enough to have had a chance, with a graded max.
    const eligible = mine.filter((p) => now - p.pickedAt >= 7 * DAY_MS && p.rMax != null);
    return {
      asset,
      totalPicks: mine.length,
      graded7: r7s.length,
      graded30: r30s.length,
      hitBase: eligible.length,
      hit25: eligible.filter((p) => (p.rMax as number) >= 0.25).length,
      hit50: eligible.filter((p) => (p.rMax as number) >= 0.5).length,
      hit100: eligible.filter((p) => (p.rMax as number) >= 1).length,
      mean7: r7s.length > 0 ? mean(r7s) : null,
      median7: median(r7s),
      mean30: r30s.length > 0 ? mean(r30s) : null,
      median30: median(r30s),
      meanBench7: b7s.length > 0 ? mean(b7s) : null,
      meanBench30: b30s.length > 0 ? mean(b30s) : null,
    };
  };

  return {
    buckets: { crypto: bucketFor('crypto'), stock: bucketFor('stock') },
    rows: picks,
  };
}

export async function deleteAllHistory(): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM picks');
  await db.runAsync('DELETE FROM sweeps');
}
