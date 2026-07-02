"""
Momentum Sweep — Multi-Asset Technical Scanner
==============================================
A self-contained Streamlit screener for Stocks / Forex / Crypto that flags
potentially imminent strong directional moves using ONLY classic technical
analysis computed locally. No AI, no ML, no LLMs — just math on price data.

Data sources (internet used only for price feeds):
  * Stocks  : Yahoo Finance via yfinance (S&P 500 + Nasdaq 100, liquid names)
  * Forex   : Yahoo Finance (EURUSD=X etc., majors + minors)
  * Crypto  : CoinGecko free API for the top-200 universe & live prices,
              daily OHLCV history via Yahoo (per-coin CoinGecko history would
              blow through the free rate limit). A price cross-check drops any
              coin whose Yahoo ticker doesn't match its CoinGecko price.

Run it:
    pip install -r requirements.txt
    streamlit run app.py

Optional theme (create .streamlit/config.toml):
    [theme]
    base = "dark"
    primaryColor = "#00c2a8"

Note on dependencies: indicators (EMA/RSI/MACD/Bollinger/ADX/OBV/ATR) are
implemented directly in pandas/numpy instead of the `ta` package — fewer
moving parts, no version quirks, identical math.

DISCLAIMER: This tool is for educational purposes only, not financial advice.
"""

from __future__ import annotations

import logging
import time
import warnings
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime

import numpy as np
import pandas as pd
import plotly.graph_objects as go
import streamlit as st
from plotly.subplots import make_subplots

warnings.simplefilter("ignore", category=FutureWarning)
logging.getLogger("yfinance").setLevel(logging.CRITICAL)

DISCLAIMER = "This tool is for educational purposes only, not financial advice."
HISTORY_PERIOD = "1y"          # enough bars for the 200-SMA criterion
CHUNK_SIZE = 40                # symbols per batched Yahoo download
CACHE_TTL = 300                # 5 minutes, per spec, to avoid rate limits
MIN_BARS = 60                  # minimum daily bars to score a symbol
GREEN, RED = "#26a69a", "#ef5350"

# --------------------------------------------------------------------------- #
# Universes
# --------------------------------------------------------------------------- #

FOREX_PAIRS = {
    # majors
    "EURUSD=X": "EUR/USD", "GBPUSD=X": "GBP/USD", "USDJPY=X": "USD/JPY",
    "USDCHF=X": "USD/CHF", "AUDUSD=X": "AUD/USD", "USDCAD=X": "USD/CAD",
    "NZDUSD=X": "NZD/USD",
    # minors / crosses
    "EURGBP=X": "EUR/GBP", "EURJPY=X": "EUR/JPY", "EURCHF=X": "EUR/CHF",
    "EURAUD=X": "EUR/AUD", "EURCAD=X": "EUR/CAD", "EURNZD=X": "EUR/NZD",
    "GBPJPY=X": "GBP/JPY", "GBPCHF=X": "GBP/CHF", "GBPAUD=X": "GBP/AUD",
    "GBPCAD=X": "GBP/CAD", "AUDJPY=X": "AUD/JPY", "AUDNZD=X": "AUD/NZD",
    "AUDCAD=X": "AUD/CAD", "NZDJPY=X": "NZD/JPY", "CADJPY=X": "CAD/JPY",
    "CHFJPY=X": "CHF/JPY", "CADCHF=X": "CAD/CHF", "NZDCHF=X": "NZD/CHF",
}

# Embedded fallback of liquid S&P 500 / Nasdaq 100 names — used for Quick mode
# and whenever the Wikipedia constituent fetch is unavailable.
FALLBACK_STOCKS = """
AAPL MSFT NVDA AMZN GOOGL META TSLA AVGO BRK-B LLY JPM V UNH XOM MA COST HD PG
NFLX JNJ ABBV BAC CRM ORCL CVX WMT KO AMD PEP TMO ADBE CSCO ACN MCD LIN INTU
IBM QCOM TXN AMAT GE CAT DIS VZ WFC PM MS AXP NEE RTX GS INTC UBER T SPGI ISRG
PFE AMGN HON BKNG LOW UNP BLK SYK COP ETN VRTX BSX ADP TJX PANW C MU PGR SCHW
LMT DE BMY FI MDT ADI GILD SBUX REGN MMC CB LRCX PLD EQIX SO KLAC AMT MDLZ CI
DUK SNPS PYPL ICE CDNS ZTS SHW CME MO ANET CL TGT MCK EOG WM CSX APH PH ORLY
MSI CMG ITW GD PNC MMM APD FDX ECL NOC EMR MAR ROP AON CARR WELL AJG TFC HLT
NXPI COF AZO SPG TT PSA ADSK MET AIG DHI SRE OKE AFL NSC GM ROST TRV BK DLR
URI O JCI ALL CPRT PCAR FCX AMP FICO KMB MPC PSX LEN HUM GEV RCL CEG DASH ABNB
PLTR COIN MSTR SHOP SNOW CRWD DDOG NET ZS MDB TEAM OKTA TTD RBLX DKNG HOOD
SOFI AFRM PATH LYFT PINS SNAP ARM MRVL ON MCHP SWKS TER ENPH FSLR ALB APP AXON
WDAY FTNT EA TTWO WBD CMCSA CHTR TMUS LULU NKE DECK EXPE EBAY KHC KDP GEHC
IDXX FAST ODFL CTAS PAYX VRSK CSGP MNST DXCM BIIB MRNA ZM DOCU VRT SMCI
""".split()

# Static crypto fallback (Yahoo tickers verified unambiguous) if CoinGecko is
# unreachable. Ambiguous symbols (UNI, TON, GRT, ...) intentionally excluded.
FALLBACK_CRYPTO = [
    "BTC", "ETH", "SOL", "XRP", "BNB", "DOGE", "ADA", "TRX", "AVAX", "LINK",
    "XLM", "SUI", "DOT", "LTC", "BCH", "NEAR", "APT", "ICP", "ETC", "FIL",
    "ARB", "OP", "INJ", "ATOM", "HBAR", "VET", "IMX", "AAVE", "ALGO", "SAND",
    "MANA", "XTZ", "THETA", "EOS", "FLOW", "CRV", "MKR", "LDO", "QNT", "EGLD",
    "XMR", "KAS", "SEI", "TIA", "JUP", "PYTH", "ONDO", "WIF", "PEPE", "BONK",
    "FLOKI", "SHIB", "TAO", "FET", "AR", "STX", "ENA", "WLD", "GALA", "AXS",
]

STABLECOIN_SYMBOLS = {
    "usdt", "usdc", "dai", "fdusd", "tusd", "usde", "pyusd", "usdd", "usdp",
    "gusd", "frax", "lusd", "susd", "eurs", "eurt", "eurc", "usdy", "usd0",
    "usdl", "usdx", "ust", "busd", "cusd", "rlusd", "usds", "usdg", "aeur",
    "usd1", "usdtb", "usdf", "susds", "usyc", "buidl", "xaut",
}
EXCLUDED_NAME_MARKERS = ("wrapped", "staked", "bridged", "restak", "peg",
                         "liquid stak", "cbbtc", "binance-peg")

# --------------------------------------------------------------------------- #
# Small helpers
# --------------------------------------------------------------------------- #

def _f(x) -> float:
    """Coerce to float; return NaN on failure so comparisons fail safely."""
    try:
        x = float(x)
    except (TypeError, ValueError):
        return float("nan")
    return x if np.isfinite(x) else float("nan")


def fmt_price(v: float, asset_class: str) -> str:
    v = _f(v)
    if not np.isfinite(v):
        return "—"
    if asset_class == "Forex":
        return f"{v:.5f}"
    if v >= 1000:
        return f"{v:,.2f}"
    if v >= 1:
        return f"{v:,.3f}"
    if v >= 0.01:
        return f"{v:.4f}"
    if v >= 0.0001:
        return f"{v:.6f}"
    return f"{v:.8f}"


# --------------------------------------------------------------------------- #
# Indicator math (pure pandas / numpy — daily timeframe)
# --------------------------------------------------------------------------- #

def _ema(s: pd.Series, span: int) -> pd.Series:
    return s.ewm(span=span, adjust=False).mean()


def _wilder(s: pd.Series, period: int) -> pd.Series:
    return s.ewm(alpha=1.0 / period, adjust=False).mean()


def _rsi(close: pd.Series, period: int = 14) -> pd.Series:
    delta = close.diff()
    gain = delta.clip(lower=0.0)
    loss = (-delta).clip(lower=0.0)
    avg_gain = _wilder(gain, period)
    avg_loss = _wilder(loss, period)
    rs = avg_gain / avg_loss.replace(0.0, np.nan)
    rsi = 100.0 - 100.0 / (1.0 + rs)
    # pure up-moves -> avg_loss == 0 -> RSI 100
    return rsi.fillna(100.0).where(avg_gain > 0, other=rsi.fillna(50.0))


def _macd(close: pd.Series):
    macd = _ema(close, 12) - _ema(close, 26)
    signal = _ema(macd, 9)
    return macd, signal, macd - signal


def _bollinger(close: pd.Series, window: int = 20, k: float = 2.0):
    mid = close.rolling(window).mean()
    sd = close.rolling(window).std(ddof=0)
    upper, lower = mid + k * sd, mid - k * sd
    bandwidth = (upper - lower) / mid.replace(0.0, np.nan)
    return mid, upper, lower, bandwidth


def _atr(df: pd.DataFrame, period: int = 14) -> pd.Series:
    h, l, c = df["High"], df["Low"], df["Close"]
    pc = c.shift(1)
    tr = pd.concat([h - l, (h - pc).abs(), (l - pc).abs()], axis=1).max(axis=1)
    return _wilder(tr, period)


def _adx(df: pd.DataFrame, period: int = 14):
    h, l = df["High"], df["Low"]
    up, dn = h.diff(), -l.diff()
    plus_dm = pd.Series(np.where((up > dn) & (up > 0), up, 0.0), index=h.index)
    minus_dm = pd.Series(np.where((dn > up) & (dn > 0), dn, 0.0), index=h.index)
    atr = _atr(df, period).replace(0.0, np.nan)
    plus_di = 100.0 * _wilder(plus_dm, period) / atr
    minus_di = 100.0 * _wilder(minus_dm, period) / atr
    dx = 100.0 * (plus_di - minus_di).abs() / (plus_di + minus_di).replace(0.0, np.nan)
    return _wilder(dx, period), plus_di, minus_di


def _obv(close: pd.Series, volume: pd.Series) -> pd.Series:
    direction = np.sign(close.diff().fillna(0.0))
    return (direction * volume.fillna(0.0)).cumsum()


def _cmf_ad(df: pd.DataFrame, window: int = 20):
    """Chaikin Money Flow + Accumulation/Distribution line — the classic
    'smart money footprint' pair. Volume-weighted close location shows whether
    big players are quietly accumulating or distributing. This is the legal
    proxy for insider-style reads; genuine non-public insider information is
    not accessible to any tool."""
    h, l, c, v = df["High"], df["Low"], df["Close"], df["Volume"].fillna(0.0)
    rng = (h - l).replace(0.0, np.nan)
    mfm = ((c - l) - (h - c)) / rng            # money-flow multiplier, -1..1
    mfv = (mfm * v).fillna(0.0)                # money-flow volume
    cmf = mfv.rolling(window).sum() / v.rolling(window).sum().replace(0.0, np.nan)
    return cmf, mfv.cumsum()                   # (CMF series, A/D line)


def _slope(s: pd.Series, n: int) -> float:
    ss = s.dropna().iloc[-n:]
    if len(ss) < n:
        return 0.0
    return float(np.polyfit(np.arange(n), ss.to_numpy(dtype=float), 1)[0])


# --------------------------------------------------------------------------- #
# Candlestick patterns (single completed bars)
# --------------------------------------------------------------------------- #

def _bullish_engulfing(o1, c1, o2, c2) -> bool:
    return c1 < o1 and c2 > o2 and c2 >= o1 and o2 <= c1


def _bearish_engulfing(o1, c1, o2, c2) -> bool:
    return c1 > o1 and c2 < o2 and o2 >= c1 and c2 <= o1


def _hammer(o, h, l, c) -> bool:
    body = abs(c - o)
    if h - l <= 0:
        return False
    lower = min(o, c) - l
    upper = h - max(o, c)
    return lower >= 2.0 * max(body, 1e-12) and upper <= body


def _shooting_star(o, h, l, c) -> bool:
    body = abs(c - o)
    if h - l <= 0:
        return False
    lower = min(o, c) - l
    upper = h - max(o, c)
    return upper >= 2.0 * max(body, 1e-12) and lower <= body


def _pattern_in_last3(df: pd.DataFrame, side: str) -> bool:
    o, h = df["Open"].to_numpy(), df["High"].to_numpy()
    l, c = df["Low"].to_numpy(), df["Close"].to_numpy()
    n = len(df)
    for i in range(max(1, n - 3), n):
        if side == "bull":
            if _bullish_engulfing(o[i - 1], c[i - 1], o[i], c[i]) or _hammer(o[i], h[i], l[i], c[i]):
                return True
        else:
            if _bearish_engulfing(o[i - 1], c[i - 1], o[i], c[i]) or _shooting_star(o[i], h[i], l[i], c[i]):
                return True
    return False


# --------------------------------------------------------------------------- #
# Scoring engine — mirrored Bullish / Bearish scorecards
# --------------------------------------------------------------------------- #

class _Side:
    """Accumulates earned/possible points so the final strength can be
    normalised to 0-100 even when a section doesn't apply (e.g. forex has no
    volume data on Yahoo, so the 25 volume points would unfairly cap every
    pair below the 60 threshold)."""

    def __init__(self):
        self.earned = 0
        self.possible = 0
        self.items: list[tuple[str, int, int]] = []

    def add(self, label: str, pts: int, hit: bool, applicable: bool = True):
        if not applicable:
            return
        self.possible += pts
        got = pts if bool(hit) else 0
        self.earned += got
        self.items.append((label, got, pts))

    @property
    def strength(self) -> int:
        if self.possible <= 0:
            return 0
        return int(round(100.0 * self.earned / self.possible))

    def top_reasons(self, k: int = 3) -> str:
        hits = sorted((it for it in self.items if it[1] > 0),
                      key=lambda it: it[1], reverse=True)
        return "; ".join(it[0] for it in hits[:k]) if hits else "—"


def evaluate_symbol(sym: str, name: str, asset_class: str,
                    df: pd.DataFrame, cg_price: float | None = None):
    """Score one symbol on both sides. Returns a record dict or None to skip.
    Never raises — any failure means the symbol is silently skipped."""
    try:
        df = df.dropna(subset=["Close"]).copy()
        n = len(df)
        if n < MIN_BARS:
            return None
        c, o = df["Close"], df["Open"]
        h, l = df["High"], df["Low"]
        v = df["Volume"].fillna(0.0)

        price = _f(c.iloc[-1])
        if not np.isfinite(price) or price <= 0:
            return None

        # CoinGecko cross-check: drops Yahoo symbol collisions (e.g. a coin
        # whose ticker maps to a different asset on Yahoo).
        if cg_price and np.isfinite(_f(cg_price)) and cg_price > 0:
            ratio = price / cg_price
            if not (0.70 <= ratio <= 1.43):
                return None

        # Liquidity floor for stocks per spec: avg vol > 1M shares, price > $5
        vol20 = v.rolling(20).mean()
        if asset_class == "Stocks":
            if price <= 5 or _f(vol20.iloc[-1]) <= 1_000_000:
                return None
        if asset_class == "Crypto" and _f(vol20.iloc[-1]) < 1_000_000:
            return None  # prune illiquid tail (volume is quoted in USD)

        # ---- shared indicator values -------------------------------------
        ema20, ema50 = _ema(c, 20), _ema(c, 50)
        sma200 = c.rolling(200).mean() if n >= 200 else None
        e20, e50 = _f(ema20.iloc[-1]), _f(ema50.iloc[-1])
        slope50 = _f(ema50.iloc[-1] - ema50.iloc[-6]) if n >= 56 else float("nan")

        rsi = _f(_rsi(c).iloc[-1])
        macd, sig, hist = _macd(c)
        m, s0 = _f(macd.iloc[-1]), _f(sig.iloc[-1])
        h1, h2, h3 = _f(hist.iloc[-1]), _f(hist.iloc[-2]), _f(hist.iloc[-3])

        hi20 = _f(h.rolling(20).max().iloc[-1])
        lo20 = _f(l.rolling(20).min().iloc[-1])

        _, bb_up, bb_lo, bw = _bollinger(c)
        bw_now = _f(bw.iloc[-1])
        bw_hist = bw.dropna().iloc[-min(120, max(25, n - 20)):]
        squeeze = (np.isfinite(bw_now) and len(bw_hist) >= 25
                   and bw_now <= float(np.nanpercentile(bw_hist, 20)))

        adx_s, pdi_s, mdi_s = _adx(df)
        adx, pdi, mdi = _f(adx_s.iloc[-1]), _f(pdi_s.iloc[-1]), _f(mdi_s.iloc[-1])
        adx_prev = _f(adx_s.iloc[-4]) if n >= 34 else float("nan")
        adx_rising = np.isfinite(adx) and np.isfinite(adx_prev) and adx > adx_prev

        atr_s = _atr(df)
        atr = _f(atr_s.iloc[-1])
        if not np.isfinite(atr) or atr <= 0:
            return None
        atr_pct = 100.0 * atr / price
        atr_median = _f(atr_s.dropna().iloc[-min(100, n - 15):].median())

        has_vol = float(v.iloc[-22:].sum()) > 0  # forex volume is all zeros
        v_now, v_prev, v_avg = _f(v.iloc[-1]), _f(v.iloc[-2]), _f(vol20.iloc[-1])
        obv_slope = _slope(_obv(c, v), 10) if has_vol else 0.0

        # Smart-money footprint (insider-style read from public volume only)
        cmf_val, smart = float("nan"), "—"
        if has_vol:
            cmf_s, ad_line = _cmf_ad(df)
            cmf_val = _f(cmf_s.iloc[-1])
            ad_slope = _slope(ad_line, 10)
            if np.isfinite(cmf_val):
                if cmf_val > 0.05 and ad_slope > 0:
                    smart = "🟢 Accumulating"
                elif cmf_val < -0.05 and ad_slope < 0:
                    smart = "🔴 Distributing"
                else:
                    smart = "⚪ Neutral"

        chg7d = _f(c.iloc[-1] / c.iloc[-8] - 1.0) if n >= 8 else float("nan")

        pat_bull = _pattern_in_last3(df, "bull")
        pat_bear = _pattern_in_last3(df, "bear")

        # bonus setup: pullback/rally to the 20-EMA yesterday, closed with the
        # trend, and price is back on the trend side of the EMA today
        e20_y = _f(ema20.iloc[-2])
        bonus_bull = (np.isfinite(e20_y)
                      and _f(l.iloc[-2]) <= e20_y
                      and _f(c.iloc[-2]) > _f(o.iloc[-2])
                      and price > e20)
        bonus_bear = (np.isfinite(e20_y)
                      and _f(h.iloc[-2]) >= e20_y
                      and _f(c.iloc[-2]) < _f(o.iloc[-2])
                      and price < e20)

        # ---- build mirrored scorecards -----------------------------------
        bull, bear = _Side(), _Side()

        # 1) Trend (20 pts)
        bull.add("Price above 20 & 50 EMA", 10, price > e20 and price > e50)
        bear.add("Price below 20 & 50 EMA", 10, price < e20 and price < e50)
        bull.add("20 EMA above 50 EMA", 5, e20 > e50)
        bear.add("20 EMA below 50 EMA", 5, e20 < e50)
        bull.add("50 EMA slope rising", 5, slope50 > 0, np.isfinite(slope50))
        bear.add("50 EMA slope falling", 5, slope50 < 0, np.isfinite(slope50))

        # 2) Momentum (30 pts)
        bull.add("Within 2% of 20-day high", 10,
                 np.isfinite(hi20) and price >= 0.98 * hi20)
        bear.add("Within 2% of 20-day low", 10,
                 np.isfinite(lo20) and price <= 1.02 * lo20)
        bull.add(f"RSI {rsi:.0f} in 55–75 zone", 10,
                 np.isfinite(rsi) and 55 <= rsi <= 75)
        bear.add(f"RSI {rsi:.0f} in 25–45 zone", 10,
                 np.isfinite(rsi) and 25 <= rsi <= 45)
        macd_ok = all(np.isfinite(x) for x in (m, s0, h1, h2, h3)) and n >= 40
        bull.add("MACD > signal, histogram rising 2d", 10,
                 macd_ok and m > s0 and h1 > h2 > h3, macd_ok)
        bear.add("MACD < signal, histogram falling 2d", 10,
                 macd_ok and m < s0 and h1 < h2 < h3, macd_ok)

        # 3) Volume (25 pts) — identical checks both sides except OBV sign;
        #    section excluded entirely (possible=0) when there is no volume.
        vol_app = has_vol and np.isfinite(v_avg) and v_avg > 0
        surge = vol_app and v_now > 1.5 * v_avg
        bull.add(f"Volume {v_now / v_avg:.1f}× 20-day avg" if vol_app else "Volume surge",
                 10, surge, vol_app)
        bear.add(f"Volume {v_now / v_avg:.1f}× 20-day avg" if vol_app else "Volume surge",
                 10, surge, vol_app)
        bull.add("Volume above previous day", 5, vol_app and v_now > v_prev, vol_app)
        bear.add("Volume above previous day", 5, vol_app and v_now > v_prev, vol_app)
        bull.add("OBV 10-day slope rising", 10, obv_slope > 0, vol_app)
        bear.add("OBV 10-day slope falling", 10, obv_slope < 0, vol_app)

        # 4) Volatility / Pattern (15 pts)
        bull.add("Bollinger squeeze", 5, squeeze)
        bear.add("Bollinger squeeze", 5, squeeze)
        bull.add("Bullish engulfing / hammer (last 3 bars)", 5, pat_bull)
        bear.add("Bearish engulfing / shooting star (last 3 bars)", 5, pat_bear)
        adx_app = np.isfinite(adx) and np.isfinite(pdi) and np.isfinite(mdi)
        bull.add(f"ADX {adx:.0f} rising, +DI > −DI" if adx_app else "ADX trend",
                 5, adx_app and adx > 20 and adx_rising and pdi > mdi, adx_app)
        bear.add(f"ADX {adx:.0f} rising, −DI > +DI" if adx_app else "ADX trend",
                 5, adx_app and adx > 20 and adx_rising and mdi > pdi, adx_app)

        # 5) Extra (asset-class specific 5 pts) + 5-pt pullback bonus
        if asset_class == "Stocks":
            app_ = sma200 is not None
            s200 = _f(sma200.iloc[-1]) if app_ else float("nan")
            bull.add("Above 200-day SMA", 5, app_ and price > s200, app_)
            bear.add("Below 200-day SMA", 5, app_ and price < s200, app_)
        elif asset_class == "Crypto":
            app_ = np.isfinite(chg7d)
            bull.add(f"{chg7d * 100:+.1f}% over 7 days" if app_ else "7-day move",
                     5, app_ and chg7d > 0.05, app_)
            bear.add(f"{chg7d * 100:+.1f}% over 7 days" if app_ else "7-day move",
                     5, app_ and chg7d < -0.05, app_)
        else:  # Forex — same criterion on both sides per spec
            app_ = np.isfinite(atr_median) and atr_median > 0
            bull.add("ATR above its median (volatility expansion)", 5,
                     app_ and atr > atr_median, app_)
            bear.add("ATR above its median (volatility expansion)", 5,
                     app_ and atr > atr_median, app_)

        bull.add("Pullback to 20 EMA yesterday, closed green", 5, bonus_bull)
        bear.add("Rally to 20 EMA yesterday, closed red", 5, bonus_bear)

        # ---- trade-frame heuristics (illustrative, formula-based) ---------
        low8, high8 = _f(l.iloc[-8:].min()), _f(h.iloc[-8:].max())
        move_pct = 100.0 * 2.5 * atr / price  # ≈ 2.5 × ATR(14) potential move

        b_lo = max(e20, price - 0.6 * atr) if np.isfinite(e20) and e20 < price else price - 0.4 * atr
        bull_frame = {
            "entry": (b_lo, price + 0.1 * atr),
            "stop": min(low8, price - 1.5 * atr) if np.isfinite(low8) else price - 1.5 * atr,
        }
        s_hi = min(e20, price + 0.6 * atr) if np.isfinite(e20) and e20 > price else price + 0.4 * atr
        bear_frame = {
            "entry": (price - 0.1 * atr, s_hi),
            "stop": max(high8, price + 1.5 * atr) if np.isfinite(high8) else price + 1.5 * atr,
        }

        return {
            "sym": sym, "name": name, "class": asset_class, "price": price,
            "atr": atr, "atr_pct": atr_pct, "rsi": rsi, "adx": adx,
            "move_pct": move_pct, "smart": smart, "cmf": cmf_val,
            "bull": {"strength": bull.strength, "reason": bull.top_reasons(),
                     "items": bull.items, "earned": bull.earned,
                     "possible": bull.possible, **bull_frame},
            "bear": {"strength": bear.strength, "reason": bear.top_reasons(),
                     "items": bear.items, "earned": bear.earned,
                     "possible": bear.possible, **bear_frame},
        }
    except Exception:
        return None  # never let one bad symbol crash the sweep


# --------------------------------------------------------------------------- #
# Data fetchers (cached, 5-min TTL, fail-safe)
# --------------------------------------------------------------------------- #

@st.cache_data(ttl=3600, show_spinner=False)
def get_stock_universe(full: bool) -> list[tuple[str, str]]:
    """(symbol, name) pairs. Full mode pulls current S&P 500 + Nasdaq 100
    constituents from Wikipedia; any failure falls back to the embedded list."""
    if not full:
        return [(s, s) for s in FALLBACK_STOCKS]
    out: dict[str, str] = {}
    try:
        sp = pd.read_html("https://en.wikipedia.org/wiki/List_of_S%26P_500_companies")[0]
        for _, r in sp.iterrows():
            out[str(r["Symbol"]).replace(".", "-").strip()] = str(r.get("Security", ""))
    except Exception:
        pass
    try:
        for t in pd.read_html("https://en.wikipedia.org/wiki/Nasdaq-100"):
            cols = {str(c).lower(): c for c in t.columns}
            tick = cols.get("ticker") or cols.get("symbol")
            comp = cols.get("company") or cols.get("security")
            if tick and len(t) > 60:
                for _, r in t.iterrows():
                    sym = str(r[tick]).replace(".", "-").strip()
                    out.setdefault(sym, str(r[comp]) if comp else sym)
                break
    except Exception:
        pass
    if not out:
        return [(s, s) for s in FALLBACK_STOCKS]
    return [(s, n or s) for s, n in out.items() if s and s.isascii()]


@st.cache_data(ttl=CACHE_TTL, show_spinner=False)
def get_crypto_universe(limit: int) -> list[tuple[str, str, float | None]]:
    """(yahoo_symbol, name, coingecko_price). Top coins by market cap from the
    free CoinGecko API, stablecoins and wrapped/staked duplicates excluded.
    Falls back to a static verified list if CoinGecko is unreachable."""
    rows: list[tuple[str, str, float | None]] = []
    try:
        from pycoingecko import CoinGeckoAPI
        cg = CoinGeckoAPI()
        markets = cg.get_coins_markets(vs_currency="usd", order="market_cap_desc",
                                       per_page=250, page=1)
        seen = set()
        for coin in markets:
            symbol = str(coin.get("symbol", "")).lower()
            name = str(coin.get("name", "")) or symbol.upper()
            if not symbol or symbol in STABLECOIN_SYMBOLS or symbol in seen:
                continue
            lname = name.lower()
            if any(mark in lname for mark in EXCLUDED_NAME_MARKERS):
                continue
            seen.add(symbol)
            rows.append((f"{symbol.upper()}-USD", name, _f(coin.get("current_price"))))
            if len(rows) >= limit:
                break
    except Exception:
        rows = []
    if not rows:
        rows = [(f"{s}-USD", s, None) for s in FALLBACK_CRYPTO[:limit]]
    return rows


@st.cache_data(ttl=CACHE_TTL, show_spinner=False)
def fetch_history_chunk(symbols: tuple[str, ...], period: str) -> dict[str, pd.DataFrame]:
    """Batched daily OHLCV download for a chunk of symbols. yfinance threads
    the per-symbol requests internally; failed symbols are simply absent."""
    import yfinance as yf
    out: dict[str, pd.DataFrame] = {}
    try:
        data = yf.download(list(symbols), period=period, interval="1d",
                           auto_adjust=True, progress=False,
                           group_by="ticker", threads=True)
    except Exception:
        return out
    if data is None or data.empty:
        return out
    cols = ["Open", "High", "Low", "Close", "Volume"]
    if isinstance(data.columns, pd.MultiIndex):
        for sym in symbols:
            try:
                sub = data[sym].dropna(subset=["Close"])
                if len(sub) >= MIN_BARS:
                    out[sym] = sub[cols].copy()
            except Exception:
                continue
    elif len(symbols) == 1 and "Close" in data.columns:
        sub = data.dropna(subset=["Close"])
        if len(sub) >= MIN_BARS:
            out[symbols[0]] = sub[cols].copy()
    return out


@st.cache_data(ttl=CACHE_TTL, show_spinner=False)
def fetch_single(symbol: str, period: str) -> pd.DataFrame | None:
    d = fetch_history_chunk((symbol,), period)
    return d.get(symbol)


# --------------------------------------------------------------------------- #
# Sweep orchestration
# --------------------------------------------------------------------------- #

def build_universe(want_stocks: bool, want_fx: bool, want_crypto: bool,
                   full: bool) -> list[dict]:
    metas, seen = [], set()

    def push(sym, name, cls, cg=None):
        if sym not in seen:
            seen.add(sym)
            metas.append({"sym": sym, "name": name, "class": cls, "cg": cg})

    if want_stocks:
        for s, n in get_stock_universe(full):
            push(s, n, "Stocks")
    if want_fx:
        for s, n in FOREX_PAIRS.items():
            push(s, n, "Forex")
    if want_crypto:
        for s, n, cg in get_crypto_universe(200 if full else 60):
            push(s, n, "Crypto", cg)
    return metas


def run_sweep(metas: list[dict]) -> dict:
    t0 = time.time()
    symbols = [m["sym"] for m in metas]
    chunks = [tuple(symbols[i:i + CHUNK_SIZE]) for i in range(0, len(symbols), CHUNK_SIZE)]

    prog = st.progress(0.0, text="Contacting data sources…")
    histories: dict[str, pd.DataFrame] = {}
    for i, chunk in enumerate(chunks):
        histories.update(fetch_history_chunk(chunk, HISTORY_PERIOD))
        prog.progress(0.05 + 0.70 * (i + 1) / len(chunks),
                      text=f"Downloading daily history… chunk {i + 1}/{len(chunks)} "
                           f"({len(histories)} symbols so far)")

    # Score in parallel — indicator math per symbol, threads share nothing.
    records: list[dict] = []
    by_sym = {m["sym"]: m for m in metas}
    todo = [s for s in symbols if s in histories]
    done = 0
    with ThreadPoolExecutor(max_workers=8) as ex:
        futures = {
            ex.submit(evaluate_symbol, s, by_sym[s]["name"], by_sym[s]["class"],
                      histories[s], by_sym[s]["cg"]): s
            for s in todo
        }
        for fut in as_completed(futures):
            rec = fut.result()
            done += 1
            if rec is not None:
                sym = rec["sym"]
                # keep chart history only for plausible signals (memory)
                if max(rec["bull"]["strength"], rec["bear"]["strength"]) >= 50:
                    rec["hist"] = histories[sym]
                records.append(rec)
            if done % 25 == 0 or done == len(todo):
                prog.progress(0.75 + 0.25 * done / max(1, len(todo)),
                              text=f"Scoring… {done}/{len(todo)}")
    prog.empty()

    per_class = {}
    for r in records:
        per_class[r["class"]] = per_class.get(r["class"], 0) + 1
    return {
        "records": records,
        "stats": {
            "universe": len(symbols),
            "fetched": len(histories),
            "scored": len(records),
            "per_class": per_class,
            "duration": time.time() - t0,
            "ts": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        },
    }


# --------------------------------------------------------------------------- #
# Chart
# --------------------------------------------------------------------------- #

def build_chart(df: pd.DataFrame, sym: str, direction: str, entry: tuple,
                stop: float, asset_class: str, strength: int) -> go.Figure:
    """90-day candlestick + volume with EMA20/50, Bollinger Bands, RSI, MACD."""
    ema20, ema50 = _ema(df["Close"], 20), _ema(df["Close"], 50)
    _, bb_up, bb_lo, _ = _bollinger(df["Close"])
    rsi = _rsi(df["Close"])
    macd, sig, hist = _macd(df["Close"])

    d = df.iloc[-90:]
    idx = d.index
    up_bar = d["Close"] >= d["Open"]
    vol_colors = np.where(up_bar, GREEN, RED)
    accent = GREEN if direction == "Bullish" else RED

    fig = make_subplots(
        rows=4, cols=1, shared_xaxes=True, vertical_spacing=0.02,
        row_heights=[0.52, 0.13, 0.16, 0.19],
        subplot_titles=("", "Volume", "RSI (14)", "MACD (12, 26, 9)"),
    )
    fig.add_trace(go.Candlestick(
        x=idx, open=d["Open"], high=d["High"], low=d["Low"], close=d["Close"],
        name="Price", increasing_line_color=GREEN, decreasing_line_color=RED,
    ), row=1, col=1)
    fig.add_trace(go.Scatter(x=idx, y=ema20.loc[idx], name="EMA 20",
                             line=dict(color="#f2b134", width=1.4)), row=1, col=1)
    fig.add_trace(go.Scatter(x=idx, y=ema50.loc[idx], name="EMA 50",
                             line=dict(color="#5b8def", width=1.4)), row=1, col=1)
    fig.add_trace(go.Scatter(x=idx, y=bb_up.loc[idx], name="BB upper",
                             line=dict(color="rgba(160,160,160,0.7)", width=1, dash="dot")),
                  row=1, col=1)
    fig.add_trace(go.Scatter(x=idx, y=bb_lo.loc[idx], name="BB lower",
                             line=dict(color="rgba(160,160,160,0.7)", width=1, dash="dot"),
                             fill="tonexty", fillcolor="rgba(160,160,160,0.08)"),
                  row=1, col=1)

    e_lo, e_hi = min(entry), max(entry)
    fig.add_hrect(y0=e_lo, y1=e_hi, row=1, col=1, line_width=0,
                  fillcolor=accent, opacity=0.14,
                  annotation_text="entry zone", annotation_position="top left",
                  annotation_font_size=10)
    fig.add_hline(y=stop, row=1, col=1, line_dash="dash", line_color=RED,
                  line_width=1.2, annotation_text="stop", annotation_font_size=10)

    fig.add_trace(go.Bar(x=idx, y=d["Volume"], name="Volume",
                         marker_color=vol_colors, opacity=0.7), row=2, col=1)

    fig.add_trace(go.Scatter(x=idx, y=rsi.loc[idx], name="RSI",
                             line=dict(color="#b085f5", width=1.5)), row=3, col=1)
    for lvl in (30, 70):
        fig.add_hline(y=lvl, row=3, col=1, line_dash="dot",
                      line_color="rgba(150,150,150,0.6)", line_width=1)

    hist_colors = np.where(hist.loc[idx] >= 0, GREEN, RED)
    fig.add_trace(go.Bar(x=idx, y=hist.loc[idx], name="Histogram",
                         marker_color=hist_colors, opacity=0.6), row=4, col=1)
    fig.add_trace(go.Scatter(x=idx, y=macd.loc[idx], name="MACD",
                             line=dict(color="#5b8def", width=1.3)), row=4, col=1)
    fig.add_trace(go.Scatter(x=idx, y=sig.loc[idx], name="Signal",
                             line=dict(color="#f2b134", width=1.3)), row=4, col=1)

    fig.update_layout(
        title=f"{sym} — {direction} setup, strength {strength}/100 (last 90 days)",
        height=780, hovermode="x unified",
        xaxis_rangeslider_visible=False, bargap=0.15,
        legend=dict(orientation="h", yanchor="bottom", y=1.005, x=0),
        margin=dict(l=10, r=10, t=70, b=10),
    )
    fig.update_yaxes(title_text="Price", row=1, col=1)
    fig.update_yaxes(range=[0, 100], row=3, col=1)
    return fig


# --------------------------------------------------------------------------- #
# UI
# --------------------------------------------------------------------------- #

def _rows_for_display(records: list[dict], mode: str, min_strength: int,
                      max_atr_pct: float, require_smart: bool = False) -> pd.DataFrame:
    rows = []
    for r in records:
        if r["atr_pct"] > max_atr_pct:
            continue
        sides = []
        if mode in ("Bullish", "Both") and r["bull"]["strength"] >= min_strength:
            sides.append("bull")
        if mode in ("Bearish", "Both") and r["bear"]["strength"] >= min_strength:
            sides.append("bear")
        if not sides:
            continue
        if mode == "Both" and len(sides) == 2:  # keep the stronger side only
            sides = ["bull" if r["bull"]["strength"] >= r["bear"]["strength"] else "bear"]
        for side in sides:
            # Insider-style filter: footprint must agree with the signal.
            # Forex has no volume data ("—"), so pairs pass unchanged.
            if require_smart and r.get("smart", "—") != "—":
                needed = "🟢 Accumulating" if side == "bull" else "🔴 Distributing"
                if r["smart"] != needed:
                    continue
            s = r[side]
            direction = "Bullish" if side == "bull" else "Bearish"
            e_lo, e_hi = sorted(s["entry"])
            rows.append({
                "Ticker": r["sym"], "Class": r["class"], "Name": r["name"],
                "Price": round(r["price"], 6),
                "Direction": ("📈 " if side == "bull" else "📉 ") + direction,
                "Smart Money": r.get("smart", "—"),
                "Strength": s["strength"],
                "Key Reason": s["reason"],
                "Entry Zone": f"{fmt_price(e_lo, r['class'])} – {fmt_price(e_hi, r['class'])}",
                "Stop-Loss": fmt_price(s["stop"], r["class"]),
                "Potential Move %": round(r["move_pct"] if side == "bull" else -r["move_pct"], 1),
                "_side": side,
            })
    df = pd.DataFrame(rows)
    if not df.empty:
        df = df.sort_values("Strength", ascending=False).reset_index(drop=True)
    return df


def _render_detail(rec: dict, side: str):
    s = rec[side]
    direction = "Bullish" if side == "bull" else "Bearish"
    hist = rec.get("hist")
    if hist is None:
        hist = fetch_single(rec["sym"], HISTORY_PERIOD)
    if hist is None or len(hist) < MIN_BARS:
        st.warning("Chart data for this symbol isn't available right now.")
        return
    st.plotly_chart(
        build_chart(hist, rec["sym"], direction, s["entry"], s["stop"],
                    rec["class"], s["strength"]),
        use_container_width=True,
    )
    cmf_txt = (f"CMF {rec['cmf']:+.2f} {rec.get('smart', '—')} · "
               if np.isfinite(_f(rec.get("cmf"))) else "")
    st.caption(
        f"{cmf_txt}RSI {rec['rsi']:.0f} · ADX {rec['adx']:.0f} · "
        f"ATR {fmt_price(rec['atr'], rec['class'])} "
        f"({rec['atr_pct']:.1f}% of price) · "
        f"score {s['earned']}/{s['possible']} pts → {s['strength']}/100 · "
        f"entry zone and stop are ATR-based heuristics, not recommendations."
    )
    with st.expander(f"{direction} score breakdown — every criterion checked"):
        bd = pd.DataFrame(s["items"], columns=["Criterion", "Points earned", "Max"])
        st.dataframe(bd, hide_index=True, use_container_width=True)


def main():
    st.set_page_config(page_title="Momentum Sweep", page_icon="📡", layout="wide")

    # ---- sidebar -------------------------------------------------------- #
    with st.sidebar:
        st.header("📡 Sweep controls")
        st.caption("Asset classes")
        want_stocks = st.checkbox("Stocks — S&P 500 + Nasdaq 100", True)
        want_fx = st.checkbox("Forex — majors + minors", True)
        want_crypto = st.checkbox("Crypto — top 200 by market cap", True)

        mode = st.radio("Scan direction",
                        ["Bullish (buy)", "Bearish (sell / short)", "Both"],
                        index=2)
        mode = {"Bullish (buy)": "Bullish",
                "Bearish (sell / short)": "Bearish"}.get(mode, "Both")

        min_strength = st.slider("Minimum signal strength", 50, 90, 60, 5,
                                 help="Spec default is 60. Filters re-apply "
                                      "instantly — no need to re-run the sweep.")
        risk = st.selectbox(
            "Risk filter — daily ATR as % of price",
            ["Any volatility", "Calm only (ATR ≤ 2%)", "Calm + moderate (ATR ≤ 5%)"],
        )
        max_atr = {"Calm only (ATR ≤ 2%)": 2.0,
                   "Calm + moderate (ATR ≤ 5%)": 5.0}.get(risk, float("inf"))

        smart_only = st.checkbox(
            "Insider-style filter — smart money must agree", value=False,
            help="Keeps bullish signals only where volume shows accumulation "
                 "(CMF > +0.05 with a rising A/D line) and bearish only where "
                 "it shows distribution. Forex publishes no volume, so pairs "
                 "pass unchanged. Reads institutional volume footprints — no "
                 "tool can access genuine non-public insider information.")

        depth = st.radio("Scan depth",
                         ["Quick — ~290 liquid symbols", "Full — ~750 symbols"],
                         help="Full pulls live index constituents and the whole "
                              "crypto top 200; first run takes roughly 1–2 min.")
        full = depth.startswith("Full")

        run = st.button("🚀 Run Sweep", type="primary", use_container_width=True)
        st.divider()
        st.caption(f"⚠️ {DISCLAIMER}")
        st.caption("Prices: Yahoo Finance & CoinGecko (may be delayed). "
                   "Downloads are cached for 5 minutes.")

    # ---- main ------------------------------------------------------------ #
    st.title("📡 Momentum Sweep")
    st.caption("Rule-based daily-timeframe screener for imminent directional "
               f"moves across stocks, forex and crypto. {DISCLAIMER}")

    with st.expander("How the 0–100 signal strength works"):
        st.markdown(
            """
Each symbol gets **two mirrored scorecards** (bullish and bearish) built from
identical criteria on daily data:

| Section | Points | Bullish checks (bearish is the exact mirror) |
|---|---|---|
| Trend | 20 | price > 20 & 50 EMA (10) · 20 EMA > 50 EMA (5) · 50 EMA slope up (5) |
| Momentum | 30 | within 2% of 20-day high (10) · RSI 55–75 (10) · MACD > signal with histogram rising 2 days (10) |
| Volume | 25 | volume > 1.5× 20-day avg (10) · volume > previous day (5) · OBV 10-day slope up (10) |
| Volatility / pattern | 15 | Bollinger squeeze (5) · bullish engulfing or hammer in last 3 bars (5) · ADX > 20 rising with +DI > −DI (5) |
| Extra | 5 + 5 | stocks: above 200-SMA · crypto: ±5% in 7 days · forex: ATR above median — plus a 5-pt bonus for a pullback to the 20 EMA yesterday that closed with the trend |

Scores are normalised to 0–100 against the points that *apply* to that asset —
Yahoo publishes no forex volume, so pairs are scored out of the remaining
criteria instead of being unfairly capped below the threshold. The default
cut-off is 60; in **Both** mode the stronger side wins the label.

**Smart-money footprint (the "insider" read):** genuine insider information is
non-public — no tool has it, and trading on it is illegal. The closest legal
read is the footprint large players leave in public volume: Chaikin Money Flow
(20) combined with the Accumulation/Distribution trend. Each signal is tagged
🟢 accumulating / 🔴 distributing / ⚪ neutral, and the sidebar filter can
require the footprint to agree with the signal's direction.
            """
        )

    if run:
        if not (want_stocks or want_fx or want_crypto):
            st.error("Pick at least one asset class, then run the sweep again.")
        else:
            with st.spinner("Building universe…"):
                metas = build_universe(want_stocks, want_fx, want_crypto, full)
            st.session_state["scan"] = run_sweep(metas)
            st.session_state.pop("chart_symbol", None)

    scan = st.session_state.get("scan")
    if not scan:
        st.info("Choose asset classes and direction in the sidebar, then press "
                "**Run Sweep** to scan for setups.")
        return

    stats = scan["stats"]
    table = _rows_for_display(scan["records"], mode, min_strength, max_atr,
                              smart_only)

    c1, c2, c3, c4 = st.columns(4)
    c1.metric("Symbols scanned", f"{stats['fetched']}/{stats['universe']}")
    c2.metric("Signals found", len(table))
    if not table.empty:
        n_bull = int(table["Direction"].str.contains("Bullish").sum())
        c3.metric("Bullish / bearish", f"{n_bull} / {len(table) - n_bull}")
        top = table.iloc[0]
        c4.metric("Strongest signal", f"{top['Ticker']} · {top['Strength']}")
    else:
        c3.metric("Bullish / bearish", "0 / 0")
        c4.metric("Strongest signal", "—")
    st.caption(f"Sweep finished {stats['ts']} in {stats['duration']:.0f}s · "
               f"scored per class: " +
               (", ".join(f"{k} {v}" for k, v in stats["per_class"].items()) or "—"))

    if table.empty:
        st.warning("No symbols cleared the current filters. Lower the minimum "
                   "strength, widen the risk filter, or switch direction.")
        return

    st.subheader("Signals")
    st.caption("Click a column header to sort · click a row to open its chart.")
    show = table.drop(columns=["_side"])
    event = st.dataframe(
        show, hide_index=True, use_container_width=True, height=430,
        on_select="rerun", selection_mode="single-row", key="results_table",
        column_config={
            "Strength": st.column_config.ProgressColumn(
                "Strength", min_value=0, max_value=100, format="%d"),
            "Potential Move %": st.column_config.NumberColumn(
                "Potential Move %", format="%.1f%%",
                help="≈ 2.5 × ATR(14) as % of price — a heuristic magnitude, "
                     "not a target."),
            "Price": st.column_config.NumberColumn("Price"),
        },
    )

    st.download_button("⬇️ Download results as CSV",
                       show.to_csv(index=False).encode(),
                       file_name="momentum_sweep_results.csv", mime="text/csv")

    # ---- chart of the selected row --------------------------------------- #
    selected = None
    try:
        rows = event.selection.rows  # Streamlit ≥ 1.35
        if rows:
            selected = table.iloc[rows[0]]
    except Exception:
        selected = None

    st.subheader("Chart")
    if selected is None:
        pick = st.selectbox("…or pick a ticker to chart",
                            table["Ticker"].tolist(), key="chart_symbol")
        selected = table[table["Ticker"] == pick].iloc[0]

    rec = next((r for r in scan["records"] if r["sym"] == selected["Ticker"]), None)
    if rec is None:
        st.warning("That symbol is no longer in the last sweep — run a new one.")
        return
    _render_detail(rec, selected["_side"])

    st.divider()
    st.caption(f"⚠️ {DISCLAIMER} Signals are mechanical technical-analysis "
               "checks on possibly delayed data; they say nothing about news, "
               "fundamentals, or whether any trade suits you.")


if __name__ == "__main__":
    main()
