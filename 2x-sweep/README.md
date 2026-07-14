# 2X Sweep

A standalone iPhone app for momentum research: it surfaces high-upside swing
candidates in **crypto and stocks**, scores them with an explainable 0–100
model, and — most importantly — **grades its own past picks** so you can see
whether the process actually works.

Everything runs **on-device**. There is no backend server: all data is fetched
directly from free public APIs with `fetch` (native apps have no CORS
restrictions).

> **Disclaimer:** personal research tool, not financial advice. Data comes from
> free public endpoints and may be delayed, incomplete or wrong.

---

## Running it (development, Expo Go)

Requirements: Node 20+, an iPhone with the free **Expo Go** app installed.

```bash
cd 2x-sweep
npm install
npx expo start
```

Scan the QR code with the iPhone camera → the app opens in Expo Go. The
project uses no custom native modules, so it is fully Expo Go-compatible.

Useful scripts:

```bash
npm run typecheck   # strict TypeScript check
```

## Building a standalone install (EAS Build)

```bash
npm install -g eas-cli
eas login                       # free Expo account
eas build:configure             # links the project (creates the EAS project id)
eas build -p ios --profile preview   # installable internal build (.ipa)
# or, for TestFlight / App Store:
eas build -p ios --profile production
eas submit -p ios
```

Notes:
- `eas.json` ships with `development`, `preview` and `production` profiles.
- iOS internal ("preview") installs require an Apple Developer account with the
  device registered (`eas device:create`), or use TestFlight via `production`.
- Add an icon/splash under `assets/` and reference them in `app.json` before a
  store release (the app runs fine without them during development).

---

## Using the app

1. **Sweep tab** → tap **⚡ Run Sweep**. A live log shows every source as it
   runs, with a progress bar and time estimate. Failed sources are logged,
   flagged with a warning badge, and the sweep continues without them.
2. **Crypto / Stocks tabs** → ranked Top 10s. Tap a card to expand the full
   explainable score breakdown (per-factor bars, risk flags, key stats,
   sentiment snapshot, tap-out links to source pages). Pull to refresh
   prices/grades.
3. **Performance tab** → the self-grading report: hit-rates to +25/+50/+100%,
   mean/median forward returns at +7d/+30d, benchmark comparison (BTC for
   crypto picks, SPY for stock picks). 🔥×N marks picks that appeared in N
   consecutive sweeps.
4. **Settings tab** → market-cap floor, deep-score count, score weights,
   stock watchlist (LSE via Yahoo `.L` suffix), CryptoPanic token, cache and
   history management.

Sweeps only run while the app is foregrounded. Backgrounding the app aborts
the sweep cleanly (partial results are discarded); because every response is
cached for 30 minutes, re-running immediately fast-forwards through everything
already fetched.

---

## How a sweep works

```
Run Sweep
  ├─ crypto pipeline ──┐   (run in parallel, max 5 concurrent requests
  └─ stock pipeline ───┤    globally + per-source rate limits)
                       ▼
   1. CANDIDATE LAYERS (never a full-market scan)
      stocks: StockTwits trending · Yahoo day-gainers · Yahoo most-actives ·
              Reddit mention risers · watchlist
      crypto: CoinGecko trending · 24h/7d gainers (top ~750 by mcap) ·
              Binance volume/gainer anomalies · Reddit crypto mentions
   2. FILTERS: mcap floor (default $50M, editable) · stablecoins & wrapped
      tokens excluded · sanity checks
   3. SHORTLIST: pre-score by layer strength → top N per pipeline
      (default 25 each ⇒ ~50 deep-scored, editable 10–40)
   4. DEEP SCORING per candidate (details below)
   5. TOP 10 per asset class → persisted to SQLite for self-grading
```

### Deep scoring factors

| Group (default weight) | Stocks | Crypto |
|---|---|---|
| Momentum structure (25%) | 5/20/60d momentum, 20/50 EMA position, RSI regime | same, with wider crypto curves |
| Volume anomaly (20%) | volume z-score vs 30d | volume z-score + volume/mcap |
| Social velocity (20%) | StockTwits msg velocity, bull/bear shift, Reddit velocity | Reddit velocity |
| Catalyst (15%) | Google News freshness + coverage, days to earnings | CryptoPanic hot/rising heat |
| 2x plausibility (10%) | ATR% volatility × mcap size, float/short interest | volatility × size, ATH distance |
| Penalty factors (10%) | risk flags subtract here | risk flags subtract here |

**Risk flags** (visible on every card *and* score-subtracting): chase risk
(already pumped in 7d), illiquidity, dilution keywords in recent news
(offering/ATM/warrant/…), extreme positive funding (crypto), recent listing,
volume > mcap (possible wash trading).

**Missing data** never zeroes a candidate: within a group, missing factors are
dropped and sibling weights renormalize; a fully-missing group renormalizes
across groups. Cards show a "Partial data" note listing exactly what was
missing.

### Self-grading

Every sweep's Top 10s are stored with timestamp + entry price. On every app
open and after every sweep, forward returns are updated **point-in-time from
price history** (not just the current quote): +7d, +30d, and the max return
inside the 30-day window (used for the +25/+50/+100% hit-rates). Benchmarks
use the same windows: BTC for crypto picks, SPY for stock picks.

---

## Data sources

| Source | Used for | Politeness |
|---|---|---|
| StockTwits public API | trending symbols, msg velocity, bull/bear shift | ~1.3s spacing (≪200 req/hr) |
| Yahoo Finance (query1) | screeners, v8 chart OHLCV, v7 quotes (cookie+crumb, best-effort) | desktop UA, 350ms spacing |
| Reddit `.json` | mention velocity (WSB/stocks/pennystocks + crypto subs) | custom UA, 2s spacing |
| Google News RSS | catalyst freshness, dilution keywords | 650ms spacing |
| Finviz (HTML, best-effort) | short interest / float | 2.6s spacing, auto-disabled when blocked |
| CoinGecko free API | trending, markets universe, daily charts | 2.7s spacing + backoff (free ~30/min) |
| Binance public API | 24h tickers (1 call), funding rates (1 call) | 300ms spacing |
| CryptoPanic | hot/rising headlines (needs free token in Settings) | 1.3s spacing |
| Alternative.me | Fear & Greed regime context | 1 call/sweep |

Engineering: TypeScript strict mode; per-source SQLite response cache with
30-min TTL; retries with exponential backoff (429/5xx aware); a global
5-request concurrency limiter plus per-source minimum spacing; all endpoints
and magic strings in `src/constants/*` (one file per source — Finviz's HTML
selectors are fully isolated there); regex-based RSS/HTML parsing that works in
Hermes (no Node-only libraries).

### Yahoo crumb caveat

Yahoo's v7 quote API (market cap / earnings dates for non-screener symbols)
needs a cookie+crumb handshake. The app acquires it best-effort; when it fails,
those fields show as missing data and weights renormalize — the sweep never
breaks on it.

## Project layout

```
app/                    Expo Router screens (tabs: Sweep, Crypto, Stocks,
                        Performance, Settings)
src/constants/          per-source endpoints, selectors, rate limits, defaults
src/lib/                http (limiter/retry/backoff), sqlite, cache, math,
                        rss/html parsing, formatting
src/sources/            one module per data source, all fail-soft
src/sweep/              scoring model, crypto & stock pipelines, sweep engine
src/storage/            sweep persistence + forward-return grading
src/store/              Zustand stores (settings, sweep, performance)
src/components/         UI building blocks (PickCard, FactorBar, …)
```
