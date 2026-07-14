import { HTTP_DEFAULTS, RATE_LIMITS } from '../constants/config';
import { cacheGet, cacheSet } from './cache';

/** Counting semaphore capping parallel requests across the whole sweep. */
export class Semaphore {
  private queue: (() => void)[] = [];
  private active = 0;

  constructor(private readonly max: number) {}

  acquire(): Promise<() => void> {
    if (this.active < this.max) {
      this.active++;
      return Promise.resolve(() => this.release());
    }
    return new Promise((resolve) => {
      this.queue.push(() => {
        this.active++;
        resolve(() => this.release());
      });
    });
  }

  private release(): void {
    this.active--;
    const next = this.queue.shift();
    if (next) next();
  }
}

const globalSemaphore = new Semaphore(HTTP_DEFAULTS.maxConcurrent);

/** Per-source spacing: each source key reserves start slots so request
 * starts are at least minIntervalMs apart, independent of concurrency. */
const nextSlotBySource: Record<string, number> = {};

async function rateGate(source: string, signal?: AbortSignal): Promise<void> {
  const rule = RATE_LIMITS[source];
  const minInterval = rule ? rule.minIntervalMs : 400;
  const now = Date.now();
  const slot = Math.max(now, nextSlotBySource[source] ?? 0);
  nextSlotBySource[source] = slot + minInterval;
  if (slot > now) await sleep(slot - now, signal);
}

export function abortError(): Error {
  const e = new Error('Aborted');
  e.name = 'AbortError';
  return e;
}

export function isAbort(e: unknown): boolean {
  return e instanceof Error && (e.name === 'AbortError' || e.message === 'Aborted');
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort);
  });
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    url: string,
  ) {
    super(`HTTP ${status}: ${url}`);
    this.name = 'HttpError';
  }
}

export interface HttpOptions {
  /** Rate-limit bucket + log tag (e.g. 'coingecko'). */
  source: string;
  headers?: Record<string, string>;
  /** Cache TTL in ms; 0 disables caching for this call. */
  ttlMs?: number;
  timeoutMs?: number;
  retries?: number;
  signal?: AbortSignal;
  cacheKey?: string;
}

export interface FetchResult {
  body: string;
  fromCache: boolean;
}

export async function fetchTextEx(url: string, opts: HttpOptions): Promise<FetchResult> {
  const ttl = opts.ttlMs ?? HTTP_DEFAULTS.cacheTtlMs;
  const key = opts.cacheKey ?? `${opts.source}:${url}`;
  if (ttl > 0) {
    const hit = await cacheGet(key, ttl);
    if (hit != null) return { body: hit, fromCache: true };
  }

  const retries = opts.retries ?? HTTP_DEFAULTS.retries;
  let lastErr: unknown = new Error('request failed');
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (opts.signal?.aborted) throw abortError();
    try {
      await rateGate(opts.source, opts.signal);
      const release = await globalSemaphore.acquire();
      try {
        const body = await doFetch(url, opts);
        if (ttl > 0) void cacheSet(key, url, body);
        return { body, fromCache: false };
      } finally {
        release();
      }
    } catch (e) {
      if (isAbort(e) || opts.signal?.aborted) throw abortError();
      lastErr = e;
      const status = e instanceof HttpError ? e.status : undefined;
      // Retry only on 429 / 5xx / network / timeout errors.
      if (status !== undefined && status !== 429 && status < 500) break;
      if (attempt < retries) {
        const rule = RATE_LIMITS[opts.source];
        const base = rule ? rule.backoffBaseMs : 2000;
        await sleep(base * Math.pow(2, attempt) + Math.random() * 500, opts.signal);
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

export async function fetchText(url: string, opts: HttpOptions): Promise<string> {
  return (await fetchTextEx(url, opts)).body;
}

export async function fetchJson<T>(url: string, opts: HttpOptions): Promise<T> {
  const { body } = await fetchTextEx(url, opts);
  return JSON.parse(body) as T;
}

async function doFetch(url: string, opts: HttpOptions): Promise<string> {
  const controller = new AbortController();
  const timeoutMs = opts.timeoutMs ?? HTTP_DEFAULTS.timeoutMs;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onAbort = () => controller.abort();
  opts.signal?.addEventListener('abort', onAbort);
  try {
    const res = await fetch(url, { headers: opts.headers, signal: controller.signal });
    if (!res.ok) throw new HttpError(res.status, url);
    return await res.text();
  } catch (e) {
    if (timedOut) throw new Error(`Timeout after ${timeoutMs}ms: ${url}`);
    throw e;
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
  }
}

/** Run fn over items with at most `limit` concurrent executions. Rejections
 * are captured per-item; an abort in any item propagates immediately. */
export async function mapPool<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;
  let abortErr: unknown = null;

  async function worker(): Promise<void> {
    while (next < items.length && abortErr == null) {
      const i = next++;
      const item = items[i] as T;
      try {
        results[i] = { status: 'fulfilled', value: await fn(item, i) };
      } catch (e) {
        if (isAbort(e)) {
          abortErr = e;
          results[i] = { status: 'rejected', reason: e };
          return;
        }
        results[i] = { status: 'rejected', reason: e };
      }
    }
  }

  const workers = Array.from({ length: Math.min(limit, Math.max(items.length, 1)) }, () =>
    worker(),
  );
  await Promise.all(workers);
  if (abortErr != null) throw abortErr;
  return results;
}

export function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}
