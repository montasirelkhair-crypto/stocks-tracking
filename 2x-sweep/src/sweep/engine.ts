import { AppState, type AppStateStatus } from 'react-native';
import { YAHOO } from '../constants/yahoo';
import { isAbort, newId } from '../lib/http';
import { getMarketsByIds } from '../sources/coingecko';
import { getFearGreed } from '../sources/feargreed';
import { getChart } from '../sources/yahoo';
import { persistSweep, updateForwardReturns } from '../storage/sweeps';
import type { LogLevel, Settings, SweepResult, SweepWarning } from '../types';
import type { PipelineContext } from './context';
import { runCryptoPipeline } from './cryptoPipeline';
import { runStockPipeline } from './stockPipeline';

export interface EngineCallbacks {
  onLog: (level: LogLevel, message: string, source?: string) => void;
  onProgress: (progress: number, etaSeconds: number | null) => void;
  onWarning: (warning: SweepWarning) => void;
}

export interface EngineOutcome {
  status: 'done' | 'interrupted' | 'error';
  result: SweepResult | null;
  error?: string;
}

/**
 * Runs one full sweep. Sweeps only run while the app is foregrounded: if the
 * app is backgrounded, all in-flight requests abort and partial results are
 * discarded cleanly (the 30-min response cache makes a re-run fast-forward
 * through everything already fetched).
 */
export async function runSweepEngine(
  settings: Settings,
  cb: EngineCallbacks,
): Promise<EngineOutcome> {
  const controller = new AbortController();
  const startedAt = Date.now();

  const onAppState = (state: AppStateStatus) => {
    if (state !== 'active' && !controller.signal.aborted) {
      controller.abort();
    }
  };
  const sub = AppState.addEventListener('change', onAppState);

  const warnings: SweepWarning[] = [];
  let stockP = 0;
  let cryptoP = 0;
  let gradeP = 0;

  const pushProgress = () => {
    const p = 0.02 + 0.93 * (0.5 * stockP + 0.5 * cryptoP) + 0.05 * gradeP;
    const elapsed = (Date.now() - startedAt) / 1000;
    const eta = p > 0.07 ? (elapsed / p) * (1 - p) : null;
    cb.onProgress(Math.min(p, 1), eta);
  };

  const makeCtx = (setP: (f: number) => void): PipelineContext => ({
    settings,
    signal: controller.signal,
    log: cb.onLog,
    warn: (source, message) => {
      warnings.push({ source, message });
      cb.onLog('warn', message, source);
    },
    progress: (f) => {
      setP(Math.min(Math.max(f, 0), 1));
      pushProgress();
    },
  });

  try {
    cb.onLog('info', 'Sweep started — crypto & stock pipelines running in parallel', 'engine');
    pushProgress();

    // Regime context first (single fast call).
    let fearGreed = null;
    try {
      fearGreed = await getFearGreed({ signal: controller.signal, log: cb.onLog });
      if (fearGreed) cb.onLog('info', `Fear & Greed: ${fearGreed.value} (${fearGreed.label})`, 'feargreed');
    } catch (e) {
      if (isAbort(e)) throw e;
      warnings.push({ source: 'feargreed', message: 'Fear & Greed index unavailable' });
      cb.onLog('warn', 'Fear & Greed index unavailable', 'feargreed');
    }

    const stockCtx = makeCtx((f) => {
      stockP = f;
    });
    const cryptoCtx = makeCtx((f) => {
      cryptoP = f;
    });

    const [stockSettled, cryptoSettled] = await Promise.allSettled([
      runStockPipeline(stockCtx),
      runCryptoPipeline(cryptoCtx),
    ]);
    if (controller.signal.aborted) throw abortSignalError();

    const stocks = stockSettled.status === 'fulfilled' ? stockSettled.value : [];
    if (stockSettled.status === 'rejected') {
      if (isAbort(stockSettled.reason)) throw stockSettled.reason;
      warnings.push({ source: 'stocks', message: 'Stock pipeline failed' });
      cb.onLog('error', `Stock pipeline failed: ${errMsg(stockSettled.reason)}`, 'engine');
    }
    const crypto = cryptoSettled.status === 'fulfilled' ? cryptoSettled.value : [];
    if (cryptoSettled.status === 'rejected') {
      if (isAbort(cryptoSettled.reason)) throw cryptoSettled.reason;
      warnings.push({ source: 'crypto', message: 'Crypto pipeline failed' });
      cb.onLog('error', `Crypto pipeline failed: ${errMsg(cryptoSettled.reason)}`, 'engine');
    }
    stockP = 1;
    cryptoP = 1;
    pushProgress();

    // Benchmark snapshots for later self-grading comparisons.
    let btcPrice: number | null = null;
    let spyPrice: number | null = null;
    try {
      const btc = await getMarketsByIds(['bitcoin'], { signal: controller.signal });
      btcPrice = btc[0]?.current_price ?? null;
    } catch (e) {
      if (isAbort(e)) throw e;
    }
    try {
      const spy = await getChart(YAHOO.benchmarkSymbol, '3mo', { signal: controller.signal });
      spyPrice = spy?.lastPrice ?? null;
    } catch (e) {
      if (isAbort(e)) throw e;
    }

    const result: SweepResult = {
      id: newId('swp'),
      startedAt,
      finishedAt: Date.now(),
      crypto,
      stocks,
      warnings,
      fearGreed,
      btcPrice,
      spyPrice,
    };

    cb.onLog('info', 'Persisting Top 10s for self-grading…', 'engine');
    await persistSweep(result);

    cb.onLog('info', 'Updating forward returns of past picks…', 'grading');
    try {
      const updated = await updateForwardReturns({ signal: controller.signal, log: cb.onLog });
      cb.onLog('success', `Graded ${updated} past picks`, 'grading');
    } catch (e) {
      if (isAbort(e)) throw e;
      cb.onLog('warn', 'Forward-return update failed — will retry on next open', 'grading');
    }
    gradeP = 1;
    pushProgress();

    const secs = ((Date.now() - startedAt) / 1000).toFixed(0);
    cb.onLog(
      'success',
      `Sweep complete in ${secs}s — ${crypto.length} crypto + ${stocks.length} stock picks`,
      'engine',
    );
    warnings.forEach((w) => cb.onWarning(w));
    return { status: 'done', result };
  } catch (e) {
    if (isAbort(e) || controller.signal.aborted) {
      cb.onLog(
        'warn',
        'Sweep interrupted (app backgrounded). Partial results discarded — cached responses make the next run fast.',
        'engine',
      );
      return { status: 'interrupted', result: null };
    }
    cb.onLog('error', `Sweep failed: ${errMsg(e)}`, 'engine');
    return { status: 'error', result: null, error: errMsg(e) };
  } finally {
    sub.remove();
  }
}

function abortSignalError(): Error {
  const e = new Error('Aborted');
  e.name = 'AbortError';
  return e;
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
