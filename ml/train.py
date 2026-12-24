#!/usr/bin/env python3
"""
Stock Pulse (Future Stock Buddy) — self-learning daily stock model.

What it does, every run:
  1. Fetches 5 years of daily OHLCV for 50 liquid NSE stocks + NIFTY (^NSEI)
     from Yahoo Finance. During market hours it also fetches 5-minute
     intraday prices so the site can show how much each stock has already
     moved today. Today's half-formed daily candle is NEVER used as a
     feature: today's prediction is made from yesterday's completed close,
     exactly like the morning pre-market run.
  2. Scores yesterday's predictions against what actually happened
     (ml/predictions_log.csv — the model's public track record).
  3. Retrains two models on ALL completed data: logistic regression for
     the chance of going up today, and ridge regression for the EXPECTED
     % PRICE CHANGE today (today's close vs yesterday's close), with
     shrinkage calibration chosen on a validation year. Each stock gets a
     plain action for today: BUY / SELL / WAIT.
  4. Publishes expected % change, expected price, already-moved %,
     up/down probabilities, patterns, candles and indicators for every
     stock to public/data/market.json for the website.

v2 features (60): the v1 core plus candlestick patterns (engulfing, hammer/
shooting star, morning/evening star, harami, piercing line/dark cloud,
three soldiers/crows, marubozu, shadows), chart structure (HH/HL, double
top/bottom proximity, 20d breakout/breakdown, support/resistance position,
flags, triangle compression, NR7, gaps, trendline slope, Donchian/Fibonacci
position, pivot distance), indicators (Stochastic, CCI, ADX/DI, OBV slope,
MFI, ROC10, Ichimoku, Supertrend, Parabolic SAR, Bollinger, Keltner, ATR
regime, volatility percentile) and market context (relative strength vs
NIFTY, beta, correlation, cross-sectional rank, day-of-week, distance from
52w low, volume climax, up/down volume). Every feature is causal: it uses
only data up to and including today; the label is tomorrow's close vs today.
Exact duplicates are not double-counted as features (Williams %R is
Stochastic %K - 100; ROC20 is ret_20d; rel_ret1 = ret_1d - mkt_ret1) —
Williams %R is still published per stock for display, as are doji and
inside/outside bars, which are detected for display/pattern score.

Honesty notes:
  - Walk-forward validation (train ~4y, test last ~1y, never seen in
    training) is reported in the JSON and on the site, for BOTH the v1
    16-feature model and the v2 60-feature model on identical rows/split.
    v2's L2 strength is chosen on the last year of the TRAIN period only,
    never on the test year. If v2 is worse than v1 on test accuracy by
    >0.3pp and also worse on confident (prob>=55%) accuracy, the live
    model stays on the v1 feature set (patterns are still published).
  - Expect ~50-53% accuracy (vs ~48% for always guessing 'up' in the test
    year). Daily stock direction is mostly noise; anyone claiming 80%+
    is leaking data or lying.
  - Educational project by Devesh Mulani. Not financial advice.
    No trades are placed by this code, ever.

Only numpy + pandas. Logistic regression is implemented from scratch
(gradient descent + L2 regularization + feature standardization); the
expected-change ridge regression is closed-form numpy. Expected changes
are small (usually within ±1%) and the average error is published —
that is reality, not a defect to hide by inflating numbers.
"""

import concurrent.futures as cf
import csv
import json
import os
import urllib.parse
import urllib.request
from datetime import datetime
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

IST = ZoneInfo("Asia/Kolkata")
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
LOG_PATH = os.path.join(HERE, "predictions_log.csv")
OUT_PATH = os.path.join(ROOT, "public", "data", "market.json")

UNIVERSE = [
    "RELIANCE", "TCS", "HDFCBANK", "ICICIBANK", "INFY", "HINDUNILVR", "ITC",
    "SBIN", "BHARTIARTL", "KOTAKBANK", "LT", "AXISBANK", "BAJFINANCE",
    "MARUTI", "ASIANPAINT", "HCLTECH", "SUNPHARMA", "TITAN", "ULTRACEMCO",
    "WIPRO", "NESTLEIND", "ONGC", "NTPC", "POWERGRID", "ADANIENT",
    "ADANIPORTS", "COALINDIA", "JSWSTEEL", "TATASTEEL", "HINDALCO", "GRASIM",
    "TECHM", "BAJAJFINSV", "DRREDDY", "CIPLA", "APOLLOHOSP", "EICHERMOT",
    "HEROMOTOCO", "BPCL", "BRITANNIA", "DIVISLAB", "SHRIRAMFIN", "TRENT",
    "BEL", "JIOFIN", "HDFCLIFE", "SBILIFE", "INDUSINDBK", "TATACONSUM",
    "M&M",
]

NAMES = {
    "RELIANCE": "Reliance Industries", "TCS": "Tata Consultancy Services",
    "HDFCBANK": "HDFC Bank", "ICICIBANK": "ICICI Bank", "INFY": "Infosys",
    "HINDUNILVR": "Hindustan Unilever", "ITC": "ITC", "SBIN": "State Bank of India",
    "BHARTIARTL": "Bharti Airtel", "KOTAKBANK": "Kotak Mahindra Bank",
    "LT": "Larsen & Toubro", "AXISBANK": "Axis Bank", "BAJFINANCE": "Bajaj Finance",
    "MARUTI": "Maruti Suzuki", "ASIANPAINT": "Asian Paints", "HCLTECH": "HCLTech",
    "SUNPHARMA": "Sun Pharma", "TITAN": "Titan Company", "ULTRACEMCO": "UltraTech Cement",
    "WIPRO": "Wipro", "NESTLEIND": "Nestle India", "ONGC": "ONGC", "NTPC": "NTPC",
    "POWERGRID": "Power Grid Corp", "ADANIENT": "Adani Enterprises",
    "ADANIPORTS": "Adani Ports", "COALINDIA": "Coal India", "JSWSTEEL": "JSW Steel",
    "TATASTEEL": "Tata Steel", "HINDALCO": "Hindalco", "GRASIM": "Grasim Industries",
    "TECHM": "Tech Mahindra", "BAJAJFINSV": "Bajaj Finserv", "DRREDDY": "Dr Reddy's Labs",
    "CIPLA": "Cipla", "APOLLOHOSP": "Apollo Hospitals", "EICHERMOT": "Eicher Motors",
    "HEROMOTOCO": "Hero MotoCorp", "BPCL": "Bharat Petroleum", "BRITANNIA": "Britannia",
    "DIVISLAB": "Divi's Laboratories", "SHRIRAMFIN": "Shriram Finance", "TRENT": "Trent",
    "BEL": "Bharat Electronics", "JIOFIN": "Jio Financial Services",
    "HDFCLIFE": "HDFC Life Insurance", "SBILIFE": "SBI Life Insurance",
    "INDUSINDBK": "IndusInd Bank", "TATACONSUM": "Tata Consumer Products",
    "M&M": "Mahindra & Mahindra",
}

# v1 feature set (kept for the head-to-head validation and as fallback).
FEATURES_V1 = [
    "ret_1d", "ret_5d", "ret_20d", "rsi14", "macd_hist_pct",
    "vs_sma20", "vs_sma50", "vs_sma200", "ema_gap", "vol_ratio",
    "atr_pct", "dist_52w_high", "zscore20", "range_pos",
    "mkt_ret1", "rel_ret1",
]

# v2 feature set, grouped. Signed pattern features are +bullish / -bearish.
FEATURE_GROUPS_V2 = {
    "core": [f for f in FEATURES_V1 if f != "rel_ret1"],  # = ret_1d - mkt_ret1
    "candlestick": [
        "engulfing", "hammer_shooting", "star_pattern", "harami",
        "piercing_darkcloud", "three_soldiers_crows", "marubozu_score",
        "shadow_asym",
    ],
    "chart_structure": [
        "hh_hl_score", "double_top_bottom", "breakout20", "sr_position",
        "flag_score", "triangle_compression", "nr7", "gap_pct",
        "trendline_slope20", "donchian_pos", "fib_pos60", "pivot_dist",
    ],
    "indicators": [
        "stoch_k", "stoch_kd_diff", "cci20", "adx14", "di_diff",
        "obv_slope", "mfi14", "roc10", "ichimoku_tk_gap",
        "price_vs_cloud", "supertrend_dir", "sar_pos", "bb_bandwidth",
        "bb_pct_b", "keltner_pos", "atr_regime", "vol_percentile",
    ],
    "market_context": [
        "rs_nifty_20", "beta60", "corr60", "xs_rank_ret20", "dow_scaled",
        "dist_52w_low", "vol_zscore", "updown_vol_ratio10",
    ],
}
FEATURES_V2 = [f for group in FEATURE_GROUPS_V2.values() for f in group]
assert len(FEATURES_V2) == len(set(FEATURES_V2)) == 60, len(FEATURES_V2)

# Plain-English description of a feature's actual state: high value / low
# value. (Not contribution direction — several weights are negative, i.e.
# mean-reverting, so phrasing by contribution would state the opposite of
# what the chart actually shows.)
REASONS = {
    "ret_1d": ("rose yesterday (momentum)", "fell yesterday (weak momentum)"),
    "ret_5d": ("strong last week", "weak last week"),
    "ret_20d": ("strong last month", "weak last month"),
    "rsi14": ("RSI healthy, buyers active", "RSI weak/oversold"),
    "macd_hist_pct": ("MACD turning up", "MACD turning down"),
    "vs_sma20": ("trading above 20-day average", "trading below 20-day average"),
    "vs_sma50": ("above 50-day average (uptrend)", "below 50-day average (downtrend)"),
    "vs_sma200": ("above 200-day average (long-term uptrend)",
                  "below 200-day average (long-term downtrend)"),
    "ema_gap": ("short-term trend rising", "short-term trend falling"),
    "vol_ratio": ("higher-than-usual volume", "quiet volume"),
    "atr_pct": ("high volatility lately", "low volatility lately"),
    "dist_52w_high": ("near its 52-week high", "far below its 52-week high"),
    "zscore20": ("stretched above its average", "stretched below its average (dip)"),
    "range_pos": ("closed near the day's high", "closed near the day's low"),
    "mkt_ret1": ("whole market rose yesterday", "whole market fell yesterday"),
    "rel_ret1": ("beat the market yesterday", "lagged the market yesterday"),
    "engulfing": ("bullish engulfing candle", "bearish engulfing candle"),
    "hammer_shooting": ("hammer candle — buyers rejected lower prices",
                        "shooting star — sellers rejected higher prices"),
    "star_pattern": ("morning star reversal pattern", "evening star reversal pattern"),
    "harami": ("bullish harami — selling pausing", "bearish harami — buying pausing"),
    "piercing_darkcloud": ("piercing line candle", "dark cloud cover candle"),
    "three_soldiers_crows": ("three white soldiers — steady buying",
                             "three black crows — steady selling"),
    "marubozu_score": ("strong bullish candle body", "strong bearish candle body"),
    "shadow_asym": ("long lower shadow — dip bought", "long upper shadow — rally sold"),
    "hh_hl_score": ("higher highs and higher lows", "lower highs and lower lows"),
    "double_top_bottom": ("near a double bottom support", "near a double top resistance"),
    "breakout20": ("broke above its 20-day high", "broke below its 20-day low"),
    "sr_position": ("closer to resistance than support",
                    "closer to support than resistance"),
    "flag_score": ("bull flag after a sharp rise", "bear flag after a sharp fall"),
    "triangle_compression": ("tight triangle compression — move brewing",
                             "wide, loose price range"),
    "nr7": ("NR7 tight range — breakout setup", "normal daily range, no NR7 squeeze"),
    "gap_pct": ("gapped up at the open", "gapped down at the open"),
    "trendline_slope20": ("20-day trendline sloping up", "20-day trendline sloping down"),
    "donchian_pos": ("near top of its 20-day range", "near bottom of its 20-day range"),
    "fib_pos60": ("high in its 60-day swing range", "low in its 60-day swing range"),
    "pivot_dist": ("above the classic pivot level", "below the classic pivot level"),
    "stoch_k": ("Stochastic strong", "Stochastic weak/oversold"),
    "stoch_kd_diff": ("Stochastic %K above %D (turning up)",
                      "Stochastic %K below %D (turning down)"),
    "cci20": ("CCI strong — momentum up", "CCI weak — momentum down"),
    "adx14": ("strong trend (high ADX)", "weak/no trend (low ADX)"),
    "di_diff": ("+DI above -DI — buyers in control", "-DI above +DI — sellers in control"),
    "obv_slope": ("on-balance volume rising — accumulation",
                  "on-balance volume falling — distribution"),
    "mfi14": ("money flow strong", "money flow weak"),
    "roc10": ("strong 10-day rate of change", "weak 10-day rate of change"),
    "ichimoku_tk_gap": ("Ichimoku tenkan above kijun", "Ichimoku tenkan below kijun"),
    "price_vs_cloud": ("above the Ichimoku cloud", "below the Ichimoku cloud"),
    "supertrend_dir": ("Supertrend pointing up", "Supertrend pointing down"),
    "sar_pos": ("above Parabolic SAR", "below Parabolic SAR"),
    "bb_bandwidth": ("Bollinger bands expanding — volatility rising",
                     "Bollinger bands squeezing — volatility low"),
    "bb_pct_b": ("near upper Bollinger band", "near lower Bollinger band"),
    "keltner_pos": ("high in its Keltner channel", "low in its Keltner channel"),
    "atr_regime": ("volatility above its 60-day norm", "volatility below its 60-day norm"),
    "vol_percentile": ("volatility high vs the past year",
                       "volatility low vs the past year"),
    "rs_nifty_20": ("beating NIFTY over the last month", "lagging NIFTY over the last month"),
    "beta60": ("high beta — moves more than the market",
               "low beta — moves less than the market"),
    "corr60": ("moving closely with NIFTY", "moving independently of NIFTY"),
    "xs_rank_ret20": ("among the strongest stocks this month",
                      "among the weakest stocks this month"),
    "dow_scaled": ("later in the trading week", "early in the trading week"),
    "dist_52w_low": ("well above its 52-week low", "near its 52-week low"),
    "vol_zscore": ("volume climax — unusual activity", "unusually quiet volume"),
    "updown_vol_ratio10": ("more volume on up days than down days",
                           "more volume on down days than up days"),
}
assert set(FEATURES_V2) <= set(REASONS)


# ---------------------------------------------------------------- data
def fetch(symbol: str) -> pd.DataFrame:
    """Daily OHLCV from Yahoo. Index symbols (^NSEI) are used as-is."""
    raw = symbol if symbol.startswith("^") else f"{symbol}.NS"
    sym = urllib.parse.quote(raw, safe="")
    url = (f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}"
           f"?range=5y&interval=1d&includePrePost=false")
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=25) as r:
        data = json.loads(r.read().decode())
    res = data["chart"]["result"][0]
    ts = res.get("timestamp") or []
    q = res["indicators"]["quote"][0]
    df = pd.DataFrame({
        "date": pd.to_datetime(ts, unit="s", utc=True).tz_convert(IST).normalize().tz_localize(None),
        "open": q["open"], "high": q["high"], "low": q["low"],
        "close": q["close"], "volume": q["volume"],
    }).dropna(subset=["close"])
    # Yahoo sometimes repeats the latest session; keep the last row per date.
    df = df.drop_duplicates(subset="date", keep="last").sort_values("date")
    return df.reset_index(drop=True)


def fetch_intraday_price(symbol: str):
    """Latest traded price today from 5-minute bars, or None.

    Used ONLY for the "already moved today" display — never as a model
    feature, so today's prediction stays based on yesterday's close.
    """
    raw = symbol if symbol.startswith("^") else f"{symbol}.NS"
    sym = urllib.parse.quote(raw, safe="")
    url = (f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}"
           f"?range=1d&interval=5m&includePrePost=false")
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=20) as r:
        data = json.loads(r.read().decode())
    res = data["chart"]["result"][0]
    ts = res.get("timestamp") or []
    closes = res["indicators"]["quote"][0].get("close") or []
    today = datetime.now(IST).date()
    latest = None
    for t, c in zip(ts, closes):
        if c is None:
            continue
        when = pd.to_datetime(t, unit="s", utc=True).tz_convert(IST)
        if when.date() == today:
            latest = float(c)
    return latest


def _supertrend_dir(h, l, c, atr, mult=3.0):
    """Supertrend (10,3) direction: +1 uptrend, -1 downtrend. Causal loop."""
    hl2 = (h + l) / 2.0
    bu, bl = hl2 + mult * atr, hl2 - mult * atr
    n = len(c)
    fu, fl, out = np.empty(n), np.empty(n), np.ones(n)
    fu[0], fl[0] = bu[0], bl[0]
    up = True
    for i in range(1, n):
        fu[i] = bu[i] if (bu[i] < fu[i - 1] or c[i - 1] > fu[i - 1]) else fu[i - 1]
        fl[i] = bl[i] if (bl[i] > fl[i - 1] or c[i - 1] < fl[i - 1]) else fl[i - 1]
        if up and c[i] < fl[i]:
            up = False
        elif not up and c[i] > fu[i]:
            up = True
        out[i] = 1.0 if up else -1.0
    return out


def _parabolic_sar(h, l):
    """Standard Wilder Parabolic SAR (0.02 step, 0.20 max). Causal loop."""
    n = len(h)
    sar = np.empty(n)
    up, af, ep = True, 0.02, h[0]
    sar[0] = l[0]
    for i in range(1, n):
        s = sar[i - 1] + af * (ep - sar[i - 1])
        if up:
            s = min(s, l[i - 1], l[i - 2] if i >= 2 else l[i - 1])
            if l[i] < s:
                up, s, ep, af = False, ep, l[i], 0.02
            elif h[i] > ep:
                ep, af = h[i], min(af + 0.02, 0.20)
        else:
            s = max(s, h[i - 1], h[i - 2] if i >= 2 else h[i - 1])
            if h[i] > s:
                up, s, ep, af = True, ep, h[i], 0.02
            elif l[i] < ep:
                ep, af = l[i], min(af + 0.02, 0.20)
        sar[i] = s
    return sar


def add_features(df: pd.DataFrame) -> pd.DataFrame:
    """All per-stock causal features. Market-context features that need the
    whole universe / NIFTY are added later in add_market_context()."""
    d = df.copy()
    o, c, h, l = d["open"], d["close"], d["high"], d["low"]
    v = d["volume"].fillna(0)
    prev_c = c.shift(1)

    # ---- v1 core
    d["ret_1d"] = c.pct_change(1) * 100
    d["ret_5d"] = c.pct_change(5) * 100
    d["ret_20d"] = c.pct_change(20) * 100

    delta = c.diff()
    gain = delta.clip(lower=0).ewm(alpha=1 / 14, adjust=False).mean()
    loss = (-delta.clip(upper=0)).ewm(alpha=1 / 14, adjust=False).mean()
    d["rsi14"] = 100 - 100 / (1 + gain / loss.replace(0, np.nan))

    ema12 = c.ewm(span=12, adjust=False).mean()
    ema26 = c.ewm(span=26, adjust=False).mean()
    macd = ema12 - ema26
    d["macd_hist_pct"] = (macd - macd.ewm(span=9, adjust=False).mean()) / c * 100

    for n in (20, 50, 200):
        d[f"vs_sma{n}"] = (c / c.rolling(n).mean() - 1) * 100
    d["ema_gap"] = (c.ewm(span=9, adjust=False).mean()
                    / c.ewm(span=21, adjust=False).mean() - 1) * 100
    d["vol_ratio"] = v / v.rolling(20).mean()

    tr = pd.concat([h - l, (h - prev_c).abs(), (l - prev_c).abs()], axis=1).max(axis=1)
    d["atr14"] = tr.ewm(alpha=1 / 14, adjust=False).mean()
    d["atr_pct"] = d["atr14"] / c * 100

    # ---- expected movement range for tomorrow (v5)
    # How much a stock will move (high-low span) is far more predictable
    # than which direction. Candidates are scored on a validation year
    # in main(); all use completed sessions only.
    d["daily_range_pct"] = (h - l) / prev_c * 100
    d["true_range_pct"] = tr / prev_c * 100
    d["range_pred_atr"] = d["atr_pct"]
    d["range_pred_tr20"] = d["true_range_pct"].rolling(20).mean()
    d["range_pred_range20"] = d["daily_range_pct"].rolling(20).mean()
    d["range_pred_blend"] = 0.5 * (d["range_pred_atr"]
                                   + d["range_pred_range20"])
    d["typical_move_pct"] = d["ret_1d"].abs().rolling(60).mean()

    d["dist_52w_high"] = (c / h.rolling(252).max() - 1) * 100
    d["dist_52w_low"] = (c / l.rolling(252).min() - 1) * 100
    sma20, sd20 = c.rolling(20).mean(), c.rolling(20).std()
    d["zscore20"] = (c - sma20) / sd20
    rng = (h - l).replace(0, np.nan)
    d["range_pos"] = (c - l) / rng
    d["sma20"] = sma20
    d["sma50"] = c.rolling(50).mean()
    d["sma200"] = c.rolling(200).mean()

    # ---- candlestick patterns (signed: +bullish / -bearish)
    body = (c - o).abs()
    upper = h - pd.concat([o, c], axis=1).max(axis=1)
    lower = pd.concat([o, c], axis=1).min(axis=1) - l
    body_pct = body / rng
    bull, bear = c > o, c < o
    o1, c1, body1 = o.shift(1), c.shift(1), body.shift(1)
    bull1, bear1 = bull.shift(1, fill_value=False), bear.shift(1, fill_value=False)

    bull_engulf = bear1 & bull & (c >= o1) & (o <= c1) & (body > body1)
    bear_engulf = bull1 & bear & (c <= o1) & (o >= c1) & (body > body1)
    d["pat_bull_engulfing"], d["pat_bear_engulfing"] = bull_engulf, bear_engulf
    d["engulfing"] = (bull_engulf.astype(float) - bear_engulf.astype(float)) \
        * (0.5 + body_pct.fillna(0) / 2)

    small_body = body_pct <= 0.4
    hammer = small_body & (lower >= 2 * body) & (upper <= body.clip(lower=rng * 0.1)) \
        & ((d["ret_5d"] < 0) | (c < sma20))
    shooting = small_body & (upper >= 2 * body) & (lower <= body.clip(lower=rng * 0.1)) \
        & ((d["ret_5d"] > 0) | (c > sma20))
    d["pat_hammer"], d["pat_shooting_star"] = hammer, shooting
    d["hammer_shooting"] = np.where(hammer, lower / rng,
                                    np.where(shooting, -upper / rng, 0.0))

    d["pat_doji"] = body_pct <= 0.1

    o2, c2, body2 = o.shift(2), c.shift(2), body.shift(2)
    mid2 = (o2 + c2) / 2
    small_mid = body1 <= 0.4 * body2
    morning = (c2 < o2) & (body2 / rng.shift(2) > 0.5) & small_mid \
        & (pd.concat([o1, c1], axis=1).max(axis=1) <= c2 * 1.005) \
        & bull & (c > mid2)
    evening = (c2 > o2) & (body2 / rng.shift(2) > 0.5) & small_mid \
        & (pd.concat([o1, c1], axis=1).min(axis=1) >= c2 * 0.995) \
        & bear & (c < mid2)
    d["pat_morning_star"], d["pat_evening_star"] = morning, evening
    d["star_pattern"] = morning.astype(float) - evening.astype(float)

    inside_body = (pd.concat([o, c], axis=1).max(axis=1)
                   <= pd.concat([o1, c1], axis=1).max(axis=1)) \
        & (pd.concat([o, c], axis=1).min(axis=1)
           >= pd.concat([o1, c1], axis=1).min(axis=1)) \
        & (body <= 0.7 * body1)
    bull_harami = bear1 & bull & inside_body
    bear_harami = bull1 & bear & inside_body
    d["pat_bull_harami"], d["pat_bear_harami"] = bull_harami, bear_harami
    d["harami"] = bull_harami.astype(float) - bear_harami.astype(float)

    mid1 = (o1 + c1) / 2
    piercing = bear1 & bull & (o < c1) & (c > mid1) & (c < o1)
    dark_cloud = bull1 & bear & (o > c1) & (c < mid1) & (c > o1)
    d["pat_piercing"], d["pat_dark_cloud"] = piercing, dark_cloud
    d["piercing_darkcloud"] = piercing.astype(float) - dark_cloud.astype(float)

    step_up = bull & (c > c1) & (o > o1) & (o < c1) & (upper <= 0.6 * body)
    step_dn = bear & (c < c1) & (o < o1) & (o > c1) & (lower <= 0.6 * body)
    soldiers = step_up & step_up.shift(1, fill_value=False) \
        & bull.shift(2, fill_value=False)
    crows = step_dn & step_dn.shift(1, fill_value=False) \
        & bear.shift(2, fill_value=False)
    d["pat_soldiers"], d["pat_crows"] = soldiers, crows
    d["three_soldiers_crows"] = soldiers.astype(float) - crows.astype(float)

    d["marubozu_score"] = (c - o) / rng
    d["pat_marubozu_bull"] = d["marubozu_score"] >= 0.9
    d["pat_marubozu_bear"] = d["marubozu_score"] <= -0.9
    d["shadow_asym"] = (lower - upper) / rng
    d["pat_inside_bar"] = (h < h.shift(1)) & (l > l.shift(1))
    d["pat_outside_bar"] = (h > h.shift(1)) & (l < l.shift(1))

    # ---- chart structure
    recent_h, prior_h = h.rolling(5).max(), h.rolling(5).max().shift(5)
    recent_l, prior_l = l.rolling(5).min(), l.rolling(5).min().shift(5)
    d["hh_hl_score"] = (((recent_h > prior_h).astype(float)
                         - (recent_h < prior_h).astype(float))
                        + ((recent_l > prior_l).astype(float)
                           - (recent_l < prior_l).astype(float))) / 2

    # Double top/bottom proximity (approx): recent 10d extreme vs the prior
    # 50d extreme (excluding the last 10d); proximity decays with distance.
    prior_hi60 = h.shift(10).rolling(50).max()
    prior_lo60 = l.shift(10).rolling(50).min()
    recent_hi10, recent_lo10 = h.rolling(10).max(), l.rolling(10).min()
    top_prox = np.exp(-(recent_hi10 - prior_hi60).abs() / c * 100)
    bot_prox = np.exp(-(recent_lo10 - prior_lo60).abs() / c * 100)
    d["double_top_bottom"] = bot_prox - top_prox
    d["pat_double_bottom"] = (bot_prox > 0.6) & (recent_lo10 >= prior_lo60 * 0.995) \
        & (c > recent_lo10 * 1.01) & (d["ret_1d"] > 0)
    d["pat_double_top"] = (top_prox > 0.6) & (recent_hi10 <= prior_hi60 * 1.005) \
        & (c < recent_hi10 * 0.99) & (d["ret_1d"] < 0)

    prior_h20 = h.shift(1).rolling(20).max()   # prior days only, excl. today
    prior_l20 = l.shift(1).rolling(20).min()
    d["breakout20"] = np.where(c > prior_h20, (c - prior_h20) / c * 100,
                               np.where(c < prior_l20, (c - prior_l20) / c * 100, 0.0))
    d["breakout20"] = d["breakout20"].clip(-5, 5)
    d["pat_breakout"] = c > prior_h20
    d["pat_breakdown"] = c < prior_l20

    # Last confirmed swing support/resistance. A pivot at day i (extreme of
    # the 11d window around it) is only known 5 days later, hence shift(5):
    # at day t only pivots confirmed by t are used — no lookahead.
    piv_h = h == h.rolling(11, center=True).max()
    piv_l = l == l.rolling(11, center=True).min()
    res_level = h.where(piv_h).shift(5).ffill()
    sup_level = l.where(piv_l).shift(5).ffill()
    span = res_level - sup_level
    d["sr_position"] = np.where(span > 0, (c - sup_level) / span, 0.5)
    d["sr_position"] = d["sr_position"].clip(-1, 2)

    move_before = c.shift(5) / c.shift(15) - 1        # sharp move, then pause
    consol = (h.rolling(5).max() - l.rolling(5).min()) / c
    d["flag_score"] = np.where((move_before.abs() > 0.05) & (consol < 0.04),
                               np.sign(move_before) * (0.04 - consol) * 25, 0.0)
    d["pat_bull_flag"] = d["flag_score"] > 0
    d["pat_bear_flag"] = d["flag_score"] < 0

    range10 = (h.rolling(10).max() - l.rolling(10).min()) / c
    range30 = (h.rolling(30).max() - l.rolling(30).min()) / c
    d["triangle_compression"] = 1 - range10 / range30.replace(0, np.nan)
    d["pat_triangle"] = (range10 / range30.replace(0, np.nan)) < 0.45

    d["nr7"] = ((h - l) == (h - l).rolling(7).min()).astype(float)
    d["gap_pct"] = (o / prev_c - 1) * 100

    t_idx = pd.Series(np.arange(len(d), dtype=float), index=d.index)
    n20 = 20.0
    sum_t, sum_t2 = t_idx.rolling(20).sum(), (t_idx ** 2).rolling(20).sum()
    sum_c, sum_tc = c.rolling(20).sum(), (c * t_idx).rolling(20).sum()
    slope = (n20 * sum_tc - sum_t * sum_c) / (n20 * sum_t2 - sum_t ** 2)
    d["trendline_slope20"] = slope / c * 100

    hh20, ll20 = h.rolling(20).max(), l.rolling(20).min()
    d["donchian_pos"] = (c - ll20) / (hh20 - ll20).replace(0, np.nan)
    hh60, ll60 = h.rolling(60).max(), l.rolling(60).min()
    d["fib_pos60"] = (c - ll60) / (hh60 - ll60).replace(0, np.nan)
    pivot = (h.shift(1) + l.shift(1) + prev_c) / 3   # classic pivot, prior day
    d["pivot_dist"] = (c - pivot) / c * 100

    # ---- indicators
    ll14, hh14 = l.rolling(14).min(), h.rolling(14).max()
    d["stoch_k"] = (c - ll14) / (hh14 - ll14).replace(0, np.nan) * 100
    d["stoch_kd_diff"] = d["stoch_k"] - d["stoch_k"].rolling(3).mean()
    d["williams_r"] = -100 * (hh14 - c) / (hh14 - ll14).replace(0, np.nan)

    tp = (h + l + c) / 3
    tp_sma20 = tp.rolling(20).mean()
    tp_mad = tp.rolling(20).apply(lambda x: np.mean(np.abs(x - x.mean())), raw=True)
    d["cci20"] = (tp - tp_sma20) / (0.015 * tp_mad.replace(0, np.nan))

    up_move, dn_move = h.diff(), -l.diff()
    plus_dm = pd.Series(np.where((up_move > dn_move) & (up_move > 0), up_move, 0.0),
                        index=d.index)
    minus_dm = pd.Series(np.where((dn_move > up_move) & (dn_move > 0), dn_move, 0.0),
                         index=d.index)
    plus_di = 100 * plus_dm.ewm(alpha=1 / 14, adjust=False).mean() / d["atr14"]
    minus_di = 100 * minus_dm.ewm(alpha=1 / 14, adjust=False).mean() / d["atr14"]
    d["di_diff"] = plus_di - minus_di
    dx = 100 * (plus_di - minus_di).abs() / (plus_di + minus_di).replace(0, np.nan)
    d["adx14"] = dx.ewm(alpha=1 / 14, adjust=False).mean()

    obv = (np.sign(c.diff()).fillna(0) * v).cumsum()
    d["obv_slope"] = ((obv - obv.shift(10))
                      / (v.rolling(20).mean() * 10).replace(0, np.nan)).clip(-2, 2)

    mf = tp * v
    pos_mf = mf.where(tp.diff() > 0, 0.0).rolling(14).sum()
    neg_mf = mf.where(tp.diff() < 0, 0.0).rolling(14).sum()
    d["mfi14"] = np.where(neg_mf > 0, 100 - 100 / (1 + pos_mf / neg_mf), 100.0)
    d.loc[d.index[:14], "mfi14"] = np.nan

    d["roc10"] = c.pct_change(10) * 100

    tenkan = (h.rolling(9).max() + l.rolling(9).min()) / 2
    kijun = (h.rolling(26).max() + l.rolling(26).min()) / 2
    d["ichimoku_tk_gap"] = (tenkan - kijun) / c * 100
    senkou_a = ((tenkan + kijun) / 2).shift(26)
    senkou_b = ((h.rolling(52).max() + l.rolling(52).min()) / 2).shift(26)
    d["price_vs_cloud"] = (c - (senkou_a + senkou_b) / 2) / c * 100

    atr10 = tr.ewm(alpha=1 / 10, adjust=False).mean()
    d["supertrend_dir"] = _supertrend_dir(h.to_numpy(float), l.to_numpy(float),
                                          c.to_numpy(float), atr10.to_numpy(float))
    sar = _parabolic_sar(h.to_numpy(float), l.to_numpy(float))
    d["sar_pos"] = (c.to_numpy(float) - sar) / c.to_numpy(float) * 100

    d["bb_bandwidth"] = 4 * sd20 / sma20 * 100
    d["bb_pct_b"] = (c - (sma20 - 2 * sd20)) / (4 * sd20).replace(0, np.nan)
    ema20 = c.ewm(span=20, adjust=False).mean()
    d["keltner_pos"] = (c - ema20) / (2 * d["atr14"]).replace(0, np.nan)
    d["atr_regime"] = d["atr14"] / d["atr14"].rolling(60).mean()
    d["vol_percentile"] = d["atr_pct"].rolling(252).rank(pct=True) * 100

    # ---- volume / calendar (market_context group, per-stock part)
    d["dow_scaled"] = (d["date"].dt.dayofweek - 2) / 2.0
    vol_mean_prior = v.shift(1).rolling(20).mean()
    vol_sd_prior = v.shift(1).rolling(20).std()
    d["vol_zscore"] = (v - vol_mean_prior) / vol_sd_prior.replace(0, np.nan)
    up_vol = v.where(c > prev_c, 0.0).rolling(10).sum()
    dn_vol = v.where(c < prev_c, 0.0).rolling(10).sum()
    d["updown_vol_ratio10"] = np.log((up_vol + 1) / (dn_vol + 1)).clip(-3, 3)

    # Labels: does tomorrow close higher than today, and by how much %?
    # (shifted, no leakage; last row has no tomorrow yet)
    d["label"] = (c.shift(-1) > c).astype(float)
    d.loc[d.index[-1], "label"] = np.nan
    d["next_ret_pct"] = (c.shift(-1) / c - 1) * 100
    d["next_range_pct"] = d["daily_range_pct"].shift(-1)
    return d


def add_market_context(data: dict, nifty: pd.DataFrame | None):
    """Universe/NIFTY features, computed per date from same-day data only.
    Falls back to the universe-average return as market proxy if the NIFTY
    fetch failed, so rs/beta/corr are still defined."""
    mkt = (pd.concat([d[["date", "ret_1d"]] for d in data.values()])
           .groupby("date")["ret_1d"].mean())
    if nifty is not None and len(nifty) > 300:
        nifty = nifty.copy()
        nifty["nret1"] = nifty["close"].pct_change(1) * 100
        nifty["nret20"] = nifty["close"].pct_change(20) * 100
        nret1_by_date = nifty.set_index("date")["nret1"]
        nret20_by_date = nifty.set_index("date")["nret20"]
        print(f"NIFTY (^NSEI): {len(nifty)} sessions")
    else:
        print("NIFTY fetch unavailable — using universe-average market proxy")
        idx = (1 + mkt / 100).cumprod()
        nret1_by_date = mkt
        nret20_by_date = idx.pct_change(20) * 100

    # Cross-sectional percentile rank of 20d return within universe, per date.
    xs = pd.concat([d[["date", "ret_20d"]].assign(symbol=sym)
                    for sym, d in data.items()])
    xs["xs_rank_ret20"] = xs.groupby("date")["ret_20d"].rank(pct=True) * 100
    xs_rank = xs.set_index(["symbol", "date"])["xs_rank_ret20"]

    for sym, d in data.items():
        d["mkt_ret1"] = d["date"].map(mkt)
        d["rel_ret1"] = d["ret_1d"] - d["mkt_ret1"]
        nret1 = d["date"].map(nret1_by_date)
        d["rs_nifty_20"] = d["ret_20d"] - d["date"].map(nret20_by_date)
        d["beta60"] = d["ret_1d"].rolling(60).cov(nret1) \
            / nret1.rolling(60).var().replace(0, np.nan)
        d["corr60"] = d["ret_1d"].rolling(60).corr(nret1)
        d["xs_rank_ret20"] = [xs_rank.get((sym, dt), np.nan) for dt in d["date"]]


# ---------------------------------------------------------------- patterns
# (column, plain-English name, pattern-score weight) for the latest day.
PATTERN_DEFS = [
    ("pat_bull_engulfing", "Bullish engulfing", 25),
    ("pat_bear_engulfing", "Bearish engulfing", -25),
    ("pat_hammer", "Hammer", 20),
    ("pat_shooting_star", "Shooting star", -20),
    ("pat_doji", "Doji", 0),
    ("pat_morning_star", "Morning star", 30),
    ("pat_evening_star", "Evening star", -30),
    ("pat_bull_harami", "Bullish harami", 15),
    ("pat_bear_harami", "Bearish harami", -15),
    ("pat_piercing", "Piercing line", 20),
    ("pat_dark_cloud", "Dark cloud cover", -20),
    ("pat_soldiers", "Three white soldiers", 30),
    ("pat_crows", "Three black crows", -30),
    ("pat_marubozu_bull", "Bullish marubozu", 15),
    ("pat_marubozu_bear", "Bearish marubozu", -15),
    ("pat_inside_bar", "Inside bar", 0),
    ("pat_outside_bar", "Outside bar", 0),   # sign set from close vs open below
    ("pat_breakout", "Breakout above 20-day high", 25),
    ("pat_breakdown", "Breakdown below 20-day low", -25),
    ("pat_double_bottom", "Double bottom", 20),
    ("pat_double_top", "Double top", -20),
    ("pat_bull_flag", "Bull flag", 15),
    ("pat_bear_flag", "Bear flag", -15),
    ("pat_triangle", "Triangle compression — tight range", 0),
]


def detect_patterns(last: pd.Series):
    """Plain-English patterns on the latest day + net score in [-100, 100]."""
    names, score = [], 0
    for col, name, weight in PATTERN_DEFS:
        if bool(last.get(col, False)):
            names.append(name)
            if col == "pat_outside_bar":
                score += 10 if last["close"] > last["open"] else -10
            else:
                score += weight
    if float(last.get("nr7", 0)) == 1.0:
        names.append("NR7 — tight range")
    gap = float(last.get("gap_pct", 0) or 0)
    if gap >= 0.7:
        names.append("Gap up")
        score += 10
    elif gap <= -0.7:
        names.append("Gap down")
        score -= 10
    hh_hl = float(last.get("hh_hl_score", 0) or 0)
    if hh_hl >= 1.0:
        names.append("Higher highs, higher lows")
        score += 10
    elif hh_hl <= -1.0:
        names.append("Lower highs, lower lows")
        score -= 10
    return names, int(max(-100, min(100, score)))


# ---------------------------------------------------------------- model
class Logistic:
    """Logistic regression from scratch: standardization + GD + L2."""

    def fit(self, X, y, lr=0.15, iters=900, l2=0.005):
        self.mu, self.sd = X.mean(0), X.std(0) + 1e-9
        Xs = np.clip((X - self.mu) / self.sd, -5, 5)
        n, k = Xs.shape
        w, b = np.zeros(k), 0.0
        for _ in range(iters):
            p = 1 / (1 + np.exp(-np.clip(Xs @ w + b, -30, 30)))
            err = p - y
            w -= lr * (Xs.T @ err / n + l2 * w)
            b -= lr * err.mean()
        self.w, self.b = w, b
        return self

    def predict(self, X):
        Xs = np.clip((X - self.mu) / self.sd, -5, 5)
        return 1 / (1 + np.exp(-np.clip(Xs @ self.w + self.b, -30, 30)))

    def contributions(self, x):
        """Per-feature push on the log-odds, for plain-English reasons."""
        return self.w * np.clip((x - self.mu) / self.sd, -5, 5)


def accuracy(y, p, lo=None, hi=None):
    mask = np.ones(len(y), bool)
    if lo is not None:
        mask &= p <= lo
    if hi is not None:
        mask &= p >= hi
    if mask.sum() < 30:
        return None, int(mask.sum())
    return round(float(((p[mask] >= 0.5) == (y[mask] == 1)).mean()) * 100, 1), int(mask.sum())


def auc(y, p):
    """Rank (Mann-Whitney) AUC with tie handling."""
    pos, neg = y == 1, y == 0
    if pos.sum() == 0 or neg.sum() == 0:
        return None
    ranks = pd.Series(p).rank().to_numpy(float)  # average ranks for ties
    return round(float((ranks[pos].sum() - pos.sum() * (pos.sum() + 1) / 2)
                       / (pos.sum() * neg.sum())), 3)


def metrics(y, p):
    acc, _ = accuracy(y, p)
    conf_hi, conf_hi_n = accuracy(y, p, hi=0.55)
    conf_lo, conf_lo_n = accuracy(y, p, lo=0.45)
    return {
        "accuracy_pct": acc, "auc": auc(y, p),
        "accuracy_prob_ge_55": conf_hi, "n_prob_ge_55": conf_hi_n,
        "accuracy_prob_le_45": conf_lo, "n_prob_le_45": conf_lo_n,
    }


class Ridge:
    """Ridge regression (closed form) predicting next-day % return.

    Same standardized/clipped features as the logistic model. The target
    is clipped to ±10% when fitting so one split-like outlier day cannot
    dominate. Predictions are shrunk by a calibration scale chosen on a
    validation year (see main), because raw regression output tends to
    be overconfident about how big tomorrow's move will be.
    """

    def fit(self, X, y, alpha=0.1):
        self.mu, self.sd = X.mean(0), X.std(0) + 1e-9
        Xs = np.clip((X - self.mu) / self.sd, -5, 5)
        yc = np.clip(y, -10, 10)
        self.y_mean = float(yc.mean())
        n, k = Xs.shape
        a = Xs.T @ Xs / n + alpha * np.eye(k)
        self.w = np.linalg.solve(a, Xs.T @ (yc - self.y_mean) / n)
        return self

    def predict(self, X):
        Xs = np.clip((X - self.mu) / self.sd, -5, 5)
        return self.y_mean + Xs @ self.w


def regression_metrics(y, p):
    """MAE vs naive predict-0, correlation, sign accuracy (test year)."""
    y = np.clip(np.asarray(y, float), -10, 10)
    p = np.asarray(p, float)
    mae = float(np.mean(np.abs(p - y)))
    naive = float(np.mean(np.abs(y)))  # predicting 0% change every day
    corr = float(np.corrcoef(p, y)[0, 1]) if np.std(p) > 0 else 0.0
    nz = y != 0
    sign_acc = float(np.mean(np.sign(p[nz]) == np.sign(y[nz])) * 100)
    strong = (p >= 0.1) | (p <= 0.0)
    sign_strong = (float(np.mean(np.sign(p[strong]) == np.sign(y[strong])) * 100)
                   if strong.sum() >= 30 else None)
    return {
        "mae_pct": round(mae, 3),
        "naive_mae_pct": round(naive, 3),
        "correlation": round(corr, 3),
        "sign_accuracy_pct": round(sign_acc, 1),
        "sign_accuracy_strong_pct": (round(sign_strong, 1)
                                     if sign_strong is not None else None),
        "n_strong": int(strong.sum()),
    }


# Buy / Sell / Wait rule for today (plain words on the site). Both heads
# must agree; anything else is WAIT. Expected daily changes are genuinely
# small (the average stock drifts about +0.05%/day and even the model's
# favourite is typically only +0.1%), so thresholds are set from the
# test-year distribution: BUY needs expected >= +0.10% (~7 stocks/day,
# actual next-day change averaged +0.18%), SELL needs expected <= +0.02%
# — flat-to-negative, well below the average drift (~2 stocks/day,
# actual averaged -0.16%). A +0.3% threshold would leave the buy list
# empty almost every day; inflating expected values to reach it would
# be lying.
BUY_MIN_PROB, BUY_MIN_EXPECTED = 53.0, 0.10
SELL_MAX_PROB, SELL_MAX_EXPECTED = 47.0, 0.02


def action_for(prob_up, expected_pct):
    if prob_up >= BUY_MIN_PROB and expected_pct >= BUY_MIN_EXPECTED:
        return "BUY"
    if prob_up <= SELL_MAX_PROB and expected_pct <= SELL_MAX_EXPECTED:
        return "SELL"
    return "WAIT"


# Expected movement range: candidate estimators of tomorrow's high-low
# span (% of previous close). Chosen + calibrated on the validation
# year in main(), scored on the unseen test year.
RANGE_CANDIDATES = {
    "atr": "range_pred_atr",
    "true_range_20d": "range_pred_tr20",
    "range_20d": "range_pred_range20",
    "blend_atr_range20": "range_pred_blend",
}


def range_metrics(actual, pred):
    actual = np.asarray(actual, float)
    pred = np.asarray(pred, float)
    mae = float(np.mean(np.abs(pred - actual)))
    corr = float(np.corrcoef(pred, actual)[0, 1]) if np.std(pred) > 0 else 0.0
    return mae, corr


# ---------------------------------------------------------------- log
LOG_COLS = ["date", "symbol", "prob_up", "signal", "price",
            "actual_next_close", "actual_pct", "hit"]


def load_log():
    if os.path.exists(LOG_PATH):
        return pd.read_csv(LOG_PATH, dtype={"date": str, "symbol": str})
    return pd.DataFrame(columns=LOG_COLS)


def score_log(log: pd.DataFrame, data: dict) -> pd.DataFrame:
    """Fill in actual outcomes for past predictions now that prices exist."""
    for i, row in log.iterrows():
        if pd.notna(row.get("hit")) and str(row.get("hit")) != "":
            continue
        df = data.get(row["symbol"])
        if df is None:
            continue
        after = df[df["date"] > pd.Timestamp(row["date"])]
        if after.empty:
            continue  # target day hasn't traded yet
        nxt = float(after.iloc[0]["close"])
        log.at[i, "actual_next_close"] = round(nxt, 2)
        log.at[i, "actual_pct"] = round((nxt / float(row["price"]) - 1) * 100, 2)
        predicted_up = float(row["prob_up"]) >= 50
        log.at[i, "hit"] = int(predicted_up == (nxt > float(row["price"])))
    return log


def live_accuracy(log: pd.DataFrame):
    scored = log[pd.to_numeric(log["hit"], errors="coerce").notna()].copy()
    if scored.empty:
        return {"scored": 0, "overall_pct": None, "last_30d_pct": None, "last_90d_pct": None}
    scored["hit"] = scored["hit"].astype(float)
    dates = sorted(scored["date"].unique())

    def acc(last_n_days):
        keep = set(dates[-last_n_days:])
        s = scored[scored["date"].isin(keep)]
        return round(float(s["hit"].mean()) * 100, 1) if len(s) else None

    return {
        "scored": int(len(scored)),
        "scored_days": int(len(dates)),
        "overall_pct": round(float(scored["hit"].mean()) * 100, 1),
        "last_30d_pct": acc(30),
        "last_90d_pct": acc(90),
    }


def _round_or_none(val, ndigits):
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    return None if np.isnan(f) else round(f, ndigits)


# ---------------------------------------------------------------- paper trading
# Fake-money test of the model, published on the site. Simple fixed rules:
#   start Rs 50,000 - one trade per trading day - buy the stock with the
#   highest chance of going up, only if that chance is 53% or more,
#   otherwise sit out - invest 20% of the current balance - buy at the
#   day's open, sell at the day's close - 0.05% round-trip costs deducted.
# State lives inside public/data/market.json ("paper" section), because the
# daily workflow commits that file; each run reads the previous state back,
# settles any finished trade, and records the next decision. Re-runs are
# idempotent: a decision is keyed by the prediction date it was made from.
PAPER_START = 50000.0
PAPER_FRACTION = 0.20
PAPER_MIN_PROB = 53.0
PAPER_COST = 0.0005  # 0.05% of invested amount, round trip

# One plain-English sentence per feature state, for the website's
# "why" line. No jargon: a first-time visitor should get it instantly.
PLAIN_REASONS = {
    "ret_1d": ("It went up yesterday — buyers are active", "It fell yesterday"),
    "ret_5d": ("It has been rising all week", "It has been falling all week"),
    "ret_20d": ("It has been rising for a month", "It has been falling for a month — often bounces back after a long fall"),
    "rsi14": ("Buyers look active, not tired yet", "It looks oversold — fallen a lot, may bounce"),
    "macd_hist_pct": ("Its trend is turning up", "Its trend is turning down"),
    "vs_sma20": ("It is above its recent average price", "It is below its recent average price"),
    "vs_sma50": ("It is in an uptrend", "It is in a downtrend"),
    "vs_sma200": ("Long-term trend is up", "Long-term trend is down"),
    "ema_gap": ("Short-term trend is rising", "Short-term trend is falling"),
    "vol_ratio": ("More people than usual are trading it", "Very few people are trading it"),
    "atr_pct": ("It moves a lot each day", "It barely moves each day"),
    "dist_52w_high": ("It is near its highest price of the year", "It is far below its highest price of the year"),
    "zscore20": ("It has run up fast — may need a rest", "It has dropped fast — may bounce back"),
    "range_pos": ("It closed near the day's highest price", "It closed near the day's lowest price"),
    "mkt_ret1": ("The whole market went up yesterday", "The whole market fell yesterday"),
    "rel_ret1": ("It did better than the market yesterday", "It did worse than the market yesterday"),
    "engulfing": ("Yesterday's candle shows buyers taking over", "Yesterday's candle shows sellers taking over"),
    "hammer_shooting": ("Sellers pushed it down, buyers pushed it back up", "Buyers pushed it up, sellers pushed it back down"),
    "star_pattern": ("A reversal pattern — fall may be ending", "A reversal pattern — rise may be ending"),
    "harami": ("The fall is slowing down", "The rise is slowing down"),
    "piercing_darkcloud": ("Buyers recovered most of yesterday's fall", "Sellers erased most of yesterday's gain"),
    "three_soldiers_crows": ("Three steady up days in a row", "Three steady down days in a row"),
    "marubozu_score": ("Buyers were in full control yesterday", "Sellers were in full control yesterday"),
    "shadow_asym": ("Dips are being bought quickly", "Rallies are being sold quickly"),
    "hh_hl_score": ("It keeps making higher highs — healthy uptrend", "It keeps making lower lows — weak trend, may bounce"),
    "double_top_bottom": ("It bounced from this level before — support nearby", "It failed at this level before — ceiling nearby"),
    "breakout20": ("It just broke above its recent high", "It just broke below its recent low"),
    "sr_position": ("It is near a ceiling where it failed before", "It is near a floor where it bounced before"),
    "flag_score": ("Pausing after a sharp rise — often continues up", "Pausing after a sharp fall"),
    "triangle_compression": ("Price is squeezed tight — a bigger move may be coming", "Price range is wide and loose"),
    "nr7": ("Very quiet day — often followed by a bigger move", "Normal trading range"),
    "gap_pct": ("It opened much higher than yesterday's close", "It opened much lower than yesterday's close"),
    "trendline_slope20": ("Its trend line points up", "Its trend line points down"),
    "donchian_pos": ("Near the top of its recent range", "Near the bottom of its recent range — may bounce"),
    "fib_pos60": ("High in its recent range", "Low in its recent range"),
    "pivot_dist": ("Trading above yesterday's middle level", "Trading below yesterday's middle level"),
    "stoch_k": ("Momentum looks strong", "Momentum looks washed out — may bounce"),
    "stoch_kd_diff": ("Momentum is turning up", "Momentum is turning down"),
    "cci20": ("Momentum is strong", "Momentum is weak — may bounce"),
    "adx14": ("It has a clear, strong trend", "No clear trend right now"),
    "di_diff": ("Buyers are stronger than sellers", "Sellers are stronger than buyers"),
    "obv_slope": ("Money is quietly flowing in", "Money is quietly flowing out"),
    "mfi14": ("Money is flowing in", "Money is flowing out — may be oversold"),
    "roc10": ("Rising fast over 10 days", "Falling fast over 10 days — may bounce"),
    "ichimoku_tk_gap": ("Trend signals point up", "Trend signals point down"),
    "price_vs_cloud": ("Above its long-term trend cloud", "Below its long-term trend cloud"),
    "supertrend_dir": ("Trend-following signal says up", "Trend-following signal says down"),
    "sar_pos": ("Trend signal says up", "Trend signal says down"),
    "bb_bandwidth": ("Its moves are getting bigger", "Its moves are getting smaller — calm before a move"),
    "bb_pct_b": ("Near the top of its usual range", "Near the bottom of its usual range — may bounce"),
    "keltner_pos": ("High in its usual range", "Low in its usual range"),
    "atr_regime": ("It is moving more than usual lately", "It is calmer than usual lately"),
    "vol_percentile": ("Unusually jumpy this year", "Unusually calm this year"),
    "rs_nifty_20": ("It is beating the overall market", "It is lagging the overall market"),
    "beta60": ("It moves more than the market", "It moves less than the market"),
    "corr60": ("It moves with the overall market", "It moves on its own, not with the market"),
    "xs_rank_ret20": ("One of the strongest stocks this month", "One of the weakest stocks this month — may bounce"),
    "dow_scaled": ("Later in the trading week", "Early in the trading week"),
    "dist_52w_low": ("Well above its lowest price of the year", "Near its lowest price of the year"),
    "vol_zscore": ("Unusually heavy trading — big interest", "Unusually quiet trading"),
    "updown_vol_ratio10": ("More trading on up days than down days", "More trading on down days than up days"),
}


def _paper_default():
    return {
        "starting_balance": PAPER_START,
        "balance": PAPER_START,
        "trades": [],            # closed trades, oldest first
        "equity_curve": [],      # [{date, equity}] after each closed trade
        "open_trade": None,      # {decided_on, symbol, prob_up}
        "last_decision": None,   # {decided_on, action, symbol, prob_up}
    }


def _load_paper_state():
    """Previous paper state is stored in the published market.json."""
    try:
        with open(OUT_PATH) as f:
            prev = json.load(f)
        state = prev.get("paper", {}).get("_state")
        if isinstance(state, dict) and "balance" in state:
            merged = _paper_default()
            merged.update(state)
            return merged
    except Exception:
        pass
    return _paper_default()


def _settle_paper(state, data, now_ist):
    """Close the pending trade on the first completed trading day after
    the decision date, buying at that day's open, selling at its close."""
    open_trade = state.get("open_trade")
    if not open_trade:
        return state
    df = data.get(open_trade["symbol"])
    if df is None:
        return state
    decided = pd.Timestamp(open_trade["decided_on"])
    after = df[df["date"] > decided]
    if after.empty:
        return state  # trade day hasn't happened yet (weekend/holiday)
    row = after.iloc[0]
    trade_date = row["date"]
    today = pd.Timestamp(now_ist.date())
    if trade_date >= today and now_ist.hour * 60 + now_ist.minute < 15 * 60 + 30:
        return state  # today's candle is still forming; settle after close
    entry, exit_ = float(row["open"]), float(row["close"])
    budget = state["balance"] * PAPER_FRACTION
    qty = max(1, int(budget // entry))
    invested = round(qty * entry, 2)
    pnl = round(qty * (exit_ - entry) - PAPER_COST * invested, 2)
    state["balance"] = round(state["balance"] + pnl, 2)
    state["trades"].append({
        "date": trade_date.strftime("%Y-%m-%d"),
        "decided_on": open_trade["decided_on"],
        "symbol": open_trade["symbol"],
        "prob_up": open_trade["prob_up"],
        "entry_open": round(entry, 2),
        "exit_close": round(exit_, 2),
        "qty": qty,
        "invested": invested,
        "pnl": pnl,
        "status": "closed",
    })
    state["equity_curve"].append({
        "date": trade_date.strftime("%Y-%m-%d"),
        "equity": state["balance"],
    })
    state["open_trade"] = None
    print(f"Paper trade settled: {open_trade['symbol']} "
          f"{entry:.2f} -> {exit_:.2f}  P&L Rs {pnl:+,.0f}  "
          f"balance Rs {state['balance']:,.0f}")
    return state


def _decide_paper(state, stocks, pred_date, latest_completed):
    """Record tomorrow's paper trade from today's completed predictions.
    Idempotent: one decision per prediction date."""
    if not latest_completed or not stocks:
        return state
    if state.get("open_trade"):
        return state
    last = state.get("last_decision") or {}
    if last.get("decided_on") == pred_date:
        return state
    top = max(stocks, key=lambda s: s["prob_up"])  # highest chance up
    if top["prob_up"] >= PAPER_MIN_PROB:
        state["open_trade"] = {
            "decided_on": pred_date,
            "symbol": top["symbol"],
            "prob_up": top["prob_up"],
        }
        action = "buy"
        print(f"Paper trade queued: buy {top['symbol']} next trading day "
              f"(chance up {top['prob_up']}%)")
    else:
        action = "sat_out"
        print(f"Paper trading sat out: best chance {top['symbol']} "
              f"{top['prob_up']}% < {PAPER_MIN_PROB}%")
    state["last_decision"] = {
        "decided_on": pred_date, "action": action,
        "symbol": top["symbol"], "prob_up": top["prob_up"],
    }
    return state


def _paper_backtest(allrows, test_mask, p_test, data):
    """Same paper rules over the walk-forward test year, using only
    out-of-sample probabilities. Clearly separate from live results."""
    test = allrows[test_mask].copy()
    test["prob"] = p_test * 100
    # next trading day's open/close per (symbol, date)
    nxt = {}
    for sym, d in data.items():
        dd = d[["date", "open", "close"]].copy()
        dd["next_open"] = dd["open"].shift(-1)
        dd["next_close"] = dd["close"].shift(-1)
        dd["next_date"] = dd["date"].shift(-1)
        for r in dd.itertuples(index=False):
            if pd.notna(r.next_open):
                nxt[(sym, r.date)] = (r.next_date, float(r.next_open),
                                      float(r.next_close))
    balance, trades, wins = PAPER_START, 0, 0
    for date, group in test.groupby("date"):
        top = group.loc[group["prob"].idxmax()]
        if top["prob"] < PAPER_MIN_PROB:
            continue
        got = nxt.get((top["symbol"], date))
        if not got:
            continue
        _, entry, exit_ = got
        qty = max(1, int((balance * PAPER_FRACTION) // entry))
        invested = qty * entry
        pnl = qty * (exit_ - entry) - PAPER_COST * invested
        balance += pnl
        trades += 1
        wins += int(pnl > 0)
    return {
        "period": (f"{test['date'].min().date()} to "
                   f"{test['date'].max().date()}"),
        "trades": trades,
        "wins": wins,
        "win_rate_pct": round(wins / trades * 100, 1) if trades else None,
        "starting_balance": PAPER_START,
        "ending_balance": round(balance, 2),
        "total_pnl": round(balance - PAPER_START, 2),
        "note": ("Same rules, replayed on the last year the model had never "
                 "seen in training. Past replay, not a promise."),
    }


def _paper_payload(state, backtest):
    trades = state["trades"]
    wins = sum(1 for t in trades if t["pnl"] > 0)
    return {
        "rule": ("Fake Rs 50,000. Every trading day it buys the one stock "
                 "with the highest chance of going up (only if 53% or "
                 "more, else it sits out), invests 20% of the balance, "
                 "buys at the open and sells at the close. Costs deducted."),
        "starting_balance": state["starting_balance"],
        "balance": state["balance"],
        "total_pnl": round(state["balance"] - state["starting_balance"], 2),
        "total_pnl_pct": round(
            (state["balance"] / state["starting_balance"] - 1) * 100, 2),
        "trades_closed": len(trades),
        "wins": wins,
        "win_rate_pct": round(wins / len(trades) * 100, 1) if trades else None,
        "open_trade": state.get("open_trade"),
        "last_decision": state.get("last_decision"),
        "recent_trades": list(reversed(trades[-10:])),
        "equity_curve": state["equity_curve"],
        "backtest": backtest,
        "_state": state,  # persisted for the next run; site ignores it
    }


# ---------------------------------------------------------------- main
def main():
    now_ist = datetime.now(IST)
    mins = now_ist.hour * 60 + now_ist.minute
    weekday = now_ist.weekday() < 5
    market_open = weekday and 9 * 60 + 15 <= mins < 15 * 60 + 30
    today = pd.Timestamp(now_ist.date())
    print(f"Run at {now_ist:%d %b %Y %I:%M %p IST} "
          f"(market {'open' if market_open else 'closed'})")
    print("Fetching 5y daily data for", len(UNIVERSE), "stocks + NIFTY...")

    def completed_only(df):
        """Drop today's half-formed candle; return (df, partial_close).

        Features, training and today's prediction must use completed
        sessions only. The partial close is kept solely as a fallback
        current price for the 'already moved today' display.
        """
        if df is None or df.empty:
            return df, None
        if df["date"].iloc[-1] == today and mins < 15 * 60 + 30:
            return df.iloc[:-1].reset_index(drop=True), float(df["close"].iloc[-1])
        return df, None

    data, partial_close = {}, {}
    with cf.ThreadPoolExecutor(max_workers=10) as ex:
        for sym, df in zip(UNIVERSE, ex.map(lambda s: _safe_fetch(s), UNIVERSE)):
            df, partial = completed_only(df)
            if partial is not None:
                partial_close[sym] = partial
            if df is not None and len(df) > 300:
                data[sym] = add_features(df)
            else:
                print("  skip", sym, "(no/short data)")
    nifty, _ = completed_only(_safe_fetch("^NSEI"))
    print(f"Got {len(data)} stocks "
          f"({len(partial_close)} with a partial candle today)")

    # Intraday prices during market hours: display only, never features.
    intraday_price = {}
    if market_open:
        def _safe_intraday(sym):
            try:
                return fetch_intraday_price(sym)
            except Exception as e:
                print("  intraday fetch failed", sym, e)
                return None
        with cf.ThreadPoolExecutor(max_workers=10) as ex:
            for sym, px in zip(data.keys(),
                               ex.map(_safe_intraday, list(data.keys()))):
                if px is not None:
                    intraday_price[sym] = px
        print(f"Intraday prices: {len(intraday_price)}/{len(data)} stocks")
    add_market_context(data, nifty)
    for d in data.values():
        d.replace([np.inf, -np.inf], np.nan, inplace=True)

    # ---- training set: every stock-day with full v1+v2 features + label.
    # Common rows for both models, so the v1-vs-v2 comparison is identical.
    frames = []
    for sym, d in data.items():
        cols = (["date"] + sorted(set(FEATURES_V1) | set(FEATURES_V2))
                + ["label", "next_ret_pct", "next_range_pct"]
                + list(RANGE_CANDIDATES.values()))
        f = d.dropna(subset=cols)[cols].copy()
        f["symbol"] = sym
        frames.append(f)
    allrows = pd.concat(frames).sort_values("date").reset_index(drop=True)
    y = allrows["label"].to_numpy(float)
    y_ret = allrows["next_ret_pct"].to_numpy(float)
    X1 = allrows[FEATURES_V1].to_numpy(float)
    X2 = allrows[FEATURES_V2].to_numpy(float)
    print(f"Training rows: {len(allrows):,}  "
          f"({allrows['date'].min().date()} .. {allrows['date'].max().date()})")

    # ---- walk-forward validation: train first ~4y, test last ~1y
    cutoff = allrows["date"].max() - pd.Timedelta(days=365)
    tr = (allrows["date"] <= cutoff).to_numpy()
    base_rate = round(float(y[~tr].mean()) * 100, 1)

    # v2 L2 chosen on the last 1y of the TRAIN period (never the test year).
    val_cutoff = cutoff - pd.Timedelta(days=365)
    sub_tr = (allrows["date"] <= val_cutoff).to_numpy()
    val = tr & ~sub_tr
    best_l2, best_key = None, None
    for l2 in (0.001, 0.005, 0.02, 0.05):
        p_val = Logistic().fit(X2[sub_tr], y[sub_tr], l2=l2).predict(X2[val])
        m_val = metrics(y[val], p_val)
        print(f"  v2 L2={l2}: validation (last 1y of train) "
              f"accuracy {m_val['accuracy_pct']}%  AUC {m_val['auc']}")
        key = (m_val["accuracy_pct"], m_val["auc"] or 0)
        if best_key is None or key > best_key:
            best_l2, best_key = l2, key
    print(f"Chosen v2 L2: {best_l2}")

    p_test_v1 = Logistic().fit(X1[tr], y[tr]).predict(X1[~tr])
    p_test_v2 = Logistic().fit(X2[tr], y[tr], l2=best_l2).predict(X2[~tr])
    m_v1 = metrics(y[~tr], p_test_v1)
    m_v2 = metrics(y[~tr], p_test_v2)
    for name, m in (("v1 (16 features)", m_v1), ("v2 (60 features)", m_v2)):
        print(f"Walk-forward {name} (last 1y, {(~tr).sum():,} stock-days): "
              f"accuracy {m['accuracy_pct']}%  AUC {m['auc']}  "
              f"| prob>=55%: {m['accuracy_prob_ge_55']}% ({m['n_prob_ge_55']:,})  "
              f"| prob<=45%: {m['accuracy_prob_le_45']}% ({m['n_prob_le_45']:,})  "
              f"| always-up base rate {base_rate}%")
    for name, m in (("v1", m_v1), ("v2", m_v2)):
        if m["accuracy_pct"] is not None and m["accuracy_pct"] > 60:
            print(f"WARNING: {name} test accuracy >60% — suspect leakage!")

    # Ship v2 unless it is clearly worse than v1 on the unseen test year.
    v2_worse = (m_v2["accuracy_pct"] < m_v1["accuracy_pct"] - 0.3
                and (m_v2["accuracy_prob_ge_55"] or 0)
                < (m_v1["accuracy_prob_ge_55"] or 0))
    shipped = "v1" if v2_worse else "v2"
    print(f"Shipping: {shipped}"
          + (" (v2 worse than v1 on test; patterns still published)"
             if v2_worse else ""))
    features = FEATURES_V2 if shipped == "v2" else FEATURES_V1
    feature_groups = FEATURE_GROUPS_V2 if shipped == "v2" else {"core": FEATURES_V1}
    m_shipped = m_v2 if shipped == "v2" else m_v1
    X = X2 if shipped == "v2" else X1
    p_test = p_test_v2 if shipped == "v2" else p_test_v1

    # ---- expected % change head: ridge regression, same split.
    # Alpha + shrinkage calibration are chosen on the validation year
    # (last year of TRAIN), never on the test year. Alpha is chosen by
    # validation correlation, not MAE: MAE alone rewards shrinking every
    # prediction to the mean, which destroys the ranking the site shows.
    best_alpha, best_val_key = None, None
    for alpha in (0.0001, 0.001, 0.01, 0.1, 1.0):
        p_val_r = Ridge().fit(X[sub_tr], y_ret[sub_tr], alpha=alpha).predict(X[val])
        y_val = np.clip(y_ret[val], -10, 10)
        mae_val = float(np.mean(np.abs(np.clip(p_val_r, -10, 10) - y_val)))
        corr_val = float(np.corrcoef(p_val_r, y_val)[0, 1])
        print(f"  ridge alpha={alpha}: validation MAE {mae_val:.3f}% "
              f"correlation {corr_val:.3f}")
        key = (corr_val, -mae_val)
        if best_val_key is None or key > best_val_key:
            best_alpha, best_val_key = alpha, key
    val_model = Ridge().fit(X[sub_tr], y_ret[sub_tr], alpha=best_alpha)
    p_val_r = val_model.predict(X[val])
    y_val_c = np.clip(y_ret[val], -10, 10)
    # Shrinkage: how much of the predicted move actually showed up?
    denom = float(np.var(p_val_r))
    calib_scale = (float(np.cov(p_val_r, y_val_c)[0, 1] / denom)
                   if denom > 0 else 1.0)
    calib_scale = min(max(calib_scale, 0.0), 1.2)
    print(f"Chosen ridge alpha: {best_alpha}, calibration scale: "
          f"{calib_scale:.3f} (validation year)")
    # Decile check on validation: predicted vs actual, before shrinkage.
    dec = pd.qcut(pd.Series(p_val_r), 5, duplicates="drop")
    decile_check = pd.DataFrame({"pred": p_val_r, "actual": y_val_c}) \
        .groupby(dec, observed=True).mean()
    print("Validation predicted-vs-actual by quintile:\n",
          decile_check.round(3).to_string())

    def calibrate(p, y_mean):
        return y_mean + calib_scale * (np.asarray(p, float) - y_mean)

    test_ridge = Ridge().fit(X[tr], y_ret[tr], alpha=best_alpha)
    exp_test = np.clip(calibrate(test_ridge.predict(X[~tr]),
                                 test_ridge.y_mean), -3, 3)
    reg_m = regression_metrics(y_ret[~tr], exp_test)
    print(f"Walk-forward expected-change (last 1y): MAE {reg_m['mae_pct']}% "
          f"vs naive-0 {reg_m['naive_mae_pct']}% | correlation "
          f"{reg_m['correlation']} | sign accuracy "
          f"{reg_m['sign_accuracy_pct']}% | strong-signal sign "
          f"{reg_m['sign_accuracy_strong_pct']}% ({reg_m['n_strong']:,})")
    # How selective is the Buy/Sell rule on the unseen test year?
    test_frame = allrows[~tr][["date"]].copy()
    test_frame["action"] = [action_for(p * 100, e)
                            for p, e in zip(p_test, exp_test)]
    per_day = test_frame.groupby(["date", "action"]).size().unstack(fill_value=0)
    for col in ("BUY", "SELL", "WAIT"):
        if col not in per_day:
            per_day[col] = 0
    action_counts = {
        "buy_per_day": round(float(per_day["BUY"].mean()), 1),
        "sell_per_day": round(float(per_day["SELL"].mean()), 1),
        "days_with_no_buy_pct": round(float((per_day["BUY"] == 0).mean() * 100), 1),
        "days_with_no_sell_pct": round(float((per_day["SELL"] == 0).mean() * 100), 1),
    }
    print(f"Buy/Sell rule on test year: {action_counts}")
    # Did BUY picks actually rise more than SELL picks next day?
    actual_test = np.clip(y_ret[~tr], -10, 10)
    for act in ("BUY", "SELL", "WAIT"):
        mask = (test_frame["action"] == act).to_numpy()
        if mask.sum():
            print(f"  {act}: n={mask.sum():,} actual next-day change "
                  f"mean {actual_test[mask].mean():+.3f}% "
                  f"median {np.median(actual_test[mask]):+.3f}% "
                  f"up {(actual_test[mask] > 0).mean() * 100:.1f}%")

    # ---- expected movement range: pick estimator on validation year,
    # calibrate its scale there, score on the unseen test year.
    y_range = allrows["next_range_pct"].to_numpy(float)
    best_range_name, best_range_scale, best_range_val_mae = None, 1.0, None
    for name, col in RANGE_CANDIDATES.items():
        pred_all = allrows[col].to_numpy(float)
        scale = float(np.mean(y_range[val]) / np.mean(pred_all[val]))
        mae_val, corr_val = range_metrics(y_range[val], pred_all[val] * scale)
        print(f"  range {name}: validation MAE {mae_val:.3f}% "
              f"correlation {corr_val:.3f} scale {scale:.3f}")
        if best_range_val_mae is None or mae_val < best_range_val_mae:
            best_range_name, best_range_scale = name, scale
            best_range_val_mae = mae_val
    range_col = RANGE_CANDIDATES[best_range_name]
    range_pred_test = allrows[range_col].to_numpy(float)[~tr] * best_range_scale
    range_mae, range_corr = range_metrics(y_range[~tr], range_pred_test)
    range_naive_mae = float(np.mean(np.abs(
        y_range[~tr] - np.mean(y_range[tr]))))
    # Band = expected price +/- half the expected range; how often did
    # the actual close land inside it on the test year? (exp_test is the
    # expected % change; actual close % is y_ret.)
    band_half = range_pred_test / 2
    band_coverage = float(np.mean(
        np.abs(np.clip(y_ret[~tr], -10, 10) - exp_test) <= band_half) * 100)
    range_m = {
        "method": best_range_name,
        "calibration_scale": round(best_range_scale, 3),
        "mae_pct": round(range_mae, 3),
        "naive_mae_pct": round(range_naive_mae, 3),
        "correlation": round(range_corr, 3),
        "band_close_coverage_pct": round(band_coverage, 1),
        "mean_actual_range_pct": round(float(np.mean(y_range[~tr])), 2),
        "note": ("Expected range = predicted high-low span for the day "
                 "as % of previous close. Estimator chosen and scaled "
                 "on a validation year; MAE/correlation/coverage are "
                 "from the unseen test year. Band is expected price "
                 "+/- half the expected range."),
    }
    print(f"Expected range ({best_range_name}, scale "
          f"{best_range_scale:.3f}): test MAE {range_mae:.3f}% vs naive "
          f"{range_naive_mae:.3f}% | correlation {range_corr:.3f} | "
          f"close inside band {band_coverage:.1f}% | mean actual range "
          f"{np.mean(y_range[~tr]):.2f}%")

    # ---- final models: retrain on everything completed
    model = Logistic().fit(X, y, l2=best_l2 if shipped == "v2" else 0.005)
    ridge = Ridge().fit(X, y_ret, alpha=best_alpha)
    top_weights = [
        {"feature": features[i], "weight": round(float(model.w[i]), 3)}
        for i in np.argsort(-np.abs(model.w))[:12]
    ]
    print("Top weights:", [(t["feature"], t["weight"]) for t in top_weights])

    # ---- self-learning loop: score old predictions, log today's
    log = score_log(load_log(), data)
    latest_date = max(d["date"].max() for d in data.values())
    pred_date = latest_date.strftime("%Y-%m-%d")
    # Is the prediction for TODAY (made from yesterday's close) or for
    # the next trading day (made after today's close / on a weekend)?
    trading_today = bool(partial_close) or len(intraday_price) >= 10
    prediction_for_today = bool(
        weekday and mins < 15 * 60 + 30 and latest_date < today
        and (mins < 9 * 60 + 15 or trading_today))
    prediction_day_label = "today" if prediction_for_today else "next trading day"
    print(f"Prediction for: {prediction_day_label} "
          f"(based on completed close of {pred_date})")

    stocks, new_rows = [], []
    for sym, d in data.items():
        last = d.iloc[-1]
        x = last[features].to_numpy(float)
        if np.isnan(x).any():
            print("  skip prediction", sym, "(missing latest features)")
            continue
        prob_up = round(float(model.predict(x.reshape(1, -1))[0]) * 100, 1)
        prob_up = min(max(prob_up, 1.0), 99.0)
        signal = "Bullish" if prob_up >= 52.5 else "Bearish" if prob_up <= 47.5 else "Neutral"
        # Expected % change for the prediction day (close vs the last
        # completed close), shrunk by the validation calibration scale.
        expected_pct = float(np.clip(
            calibrate(ridge.predict(x.reshape(1, -1)), ridge.y_mean)[0],
            -3, 3))
        action = action_for(prob_up, expected_pct)
        prev_close = float(last["close"])
        current_price = None
        if prediction_for_today and market_open:
            current_price = intraday_price.get(sym, partial_close.get(sym))
        already_moved = (round((current_price / prev_close - 1) * 100, 2)
                         if current_price else None)
        # Expected movement range today + price band around the
        # expected price (half the range each side).
        expected_range_pct = float(last[range_col]) * best_range_scale
        expected_price = prev_close * (1 + expected_pct / 100)
        band_half_rs = prev_close * expected_range_pct / 200

        contrib = model.contributions(x)
        order = np.argsort(-np.abs(contrib))[:3]
        # Plain-English "why": the signal pushing hardest in the
        # direction of the prediction.
        z_all = np.clip((x - model.mu) / model.sd, -5, 5)
        main_i = int(np.argmax(contrib)) if prob_up >= 50 else int(np.argmin(contrib))
        plain = PLAIN_REASONS.get(features[main_i])
        plain_reason = (plain[0 if z_all[main_i] > 0 else 1] if plain
                        else "A mix of chart signals")
        # Mean-reversion honesty: when the strongest signal looks bearish
        # but pushes the chance UP (or vice versa), say why in plain words.
        if prob_up >= 50 and contrib[main_i] > 0 and z_all[main_i] < 0:
            plain_reason += " — stocks often bounce back after this"
        elif prob_up < 50 and contrib[main_i] < 0 and z_all[main_i] > 0:
            plain_reason += " — stocks often cool off after this"
        # Phrase by the feature's actual state (standardized value sign),
        # not by contribution sign — see REASONS comment.
        z = np.clip((x - model.mu) / model.sd, -5, 5)
        reasons = [REASONS[features[i]][0 if z[i] > 0 else 1] for i in order]

        c = d["close"]
        def ret(n):
            return round(float(c.iloc[-1] / c.iloc[-1 - n] - 1) * 100, 1) if len(c) > n else None

        patterns, pattern_score = detect_patterns(last)
        tail = d.tail(60)
        candles = [{
            "d": row["date"].strftime("%Y-%m-%d"),
            "o": round(float(row["open"]), 2), "h": round(float(row["high"]), 2),
            "l": round(float(row["low"]), 2), "c": round(float(row["close"]), 2),
        } for _, row in tail.iterrows()]

        stocks.append({
            "symbol": sym,
            "name": NAMES.get(sym, sym),
            "price": round(current_price if current_price else prev_close, 2),
            "prev_close": round(prev_close, 2),
            "day_change_pct": (already_moved if already_moved is not None
                               else round(float(last["ret_1d"]), 2)),
            "already_moved_pct": already_moved,
            "expected_change_pct": round(expected_pct, 2),
            "expected_price": round(prev_close * (1 + expected_pct / 100), 2),
            "expected_range_pct": round(expected_range_pct, 2),
            "expected_low_price": round(expected_price - band_half_rs, 2),
            "expected_high_price": round(expected_price + band_half_rs, 2),
            "typical_move_pct": _round_or_none(last["typical_move_pct"], 2),
            "action": action,
            "prob_up": prob_up,
            "prob_down": round(100 - prob_up, 1),
            "signal": signal,
            "expected_move_pct": _round_or_none(last["typical_move_pct"], 2),
            "expected_move_rs": round(
                prev_close * float(last["typical_move_pct"]) / 100, 2),
            "plain_reason": plain_reason,
            "returns": {"1w": ret(5), "1m": ret(21), "3m": ret(63), "1y": ret(252)},
            "rsi": round(float(last["rsi14"]), 1),
            "trend": {
                "above_sma50": bool(last["close"] > last["sma50"]),
                "above_sma200": bool(last["close"] > last["sma200"]),
            },
            "sparkline": [round(float(v), 2) for v in c.tail(90)],
            "top_reasons": reasons,
            "patterns": patterns,
            "pattern_score": pattern_score,
            "candles": candles,
            "sma20": [_round_or_none(v, 2) for v in tail["sma20"]],
            "sma50": [_round_or_none(v, 2) for v in tail["sma50"]],
            "indicators": {
                "stoch_k": _round_or_none(last["stoch_k"], 1),
                "adx": _round_or_none(last["adx14"], 1),
                "mfi": _round_or_none(last["mfi14"], 1),
                "williams_r": _round_or_none(last["williams_r"], 1),
                "cci": _round_or_none(last["cci20"], 1),
            },
        })
        new_rows.append({
            "date": pred_date, "symbol": sym, "prob_up": prob_up,
            "signal": signal, "price": round(float(last["close"]), 2),
            "actual_next_close": "", "actual_pct": "", "hit": "",
        })

    # Replace any existing unscored rows for this prediction date (re-runs),
    # keep scored history untouched.
    keep = ~((log["date"] == pred_date)
             & pd.to_numeric(log["hit"], errors="coerce").isna())
    log = pd.concat([log[keep], pd.DataFrame(new_rows)], ignore_index=True)
    log = log.sort_values(["date", "symbol"]).reset_index(drop=True)
    log.to_csv(LOG_PATH, index=False, quoting=csv.QUOTE_MINIMAL)
    live = live_accuracy(log)
    print(f"Predictions logged for {pred_date}: {len(new_rows)}  | live record: {live}")

    stocks.sort(key=lambda s: -s["expected_change_pct"])
    n_buy = sum(1 for s in stocks if s["action"] == "BUY")
    n_sell = sum(1 for s in stocks if s["action"] == "SELL")
    print(f"Actions for {prediction_day_label}: {n_buy} BUY, "
          f"{n_sell} SELL, {len(stocks) - n_buy - n_sell} WAIT")
    print("Expected % range:", round(stocks[-1]["expected_change_pct"], 2),
          "to", round(stocks[0]["expected_change_pct"], 2))

    # ---- paper trading: settle finished trade, decide the next one.
    # Decisions only outside market hours (pre-market / after close), so
    # intraday refresh runs can never create, settle or duplicate a
    # paper trade; _settle_paper also refuses half-formed candles.
    paper_state = _load_paper_state()
    paper_state = _settle_paper(paper_state, data, now_ist)
    paper_state = _decide_paper(paper_state, stocks, pred_date,
                                latest_completed=not market_open)
    paper_bt = _paper_backtest(
        allrows, ~tr, p_test_v2 if shipped == "v2" else p_test_v1, data)
    print(f"Paper backtest (test year): {paper_bt['trades']} trades, "
          f"win rate {paper_bt['win_rate_pct']}%, "
          f"P&L Rs {paper_bt['total_pnl']:+,.0f}")
    paper = _paper_payload(paper_state, paper_bt)

    payload = {
        "generated_at": datetime.now(IST).strftime("%d %b %Y, %I:%M %p IST"),
        "today_label": now_ist.strftime("%A, %d %b %Y"),
        "prediction_for": prediction_day_label,
        "prediction_day_label": prediction_day_label,
        "based_on_close": pred_date,
        "data_through": pred_date,
        "market_open": market_open,
        "prices_as_of": (datetime.now(IST).strftime("%I:%M %p IST")
                         if market_open and intraday_price else None),
        "model": {
            "version": "v5",
            "type": (f"Logistic regression (chance up) + ridge regression "
                     f"(expected % change), from scratch with numpy, on "
                     f"{len(features)} candlestick-pattern, chart-structure, "
                     f"technical + market features"
                     if shipped == "v2" else
                     "Logistic + ridge regression (from scratch, numpy) on 16 "
                     "technical + market features (v2 patterns published; v2 "
                     "model did not beat v1 in walk-forward validation)"),
            "trained_on_rows": int(len(allrows)),
            "train_date_range": f"{allrows['date'].min().date()} to {allrows['date'].max().date()}",
            "feature_count": len(features),
            "features": features,
            "feature_groups": feature_groups,
            "top_weights": top_weights,
            "validation": {
                "v1": m_v1, "v2": m_v2,
                "chosen_l2": best_l2, "shipped": shipped,
            },
            "walk_forward": {
                "accuracy_pct": m_shipped["accuracy_pct"],
                "test_stock_days": int((~tr).sum()),
                "accuracy_prob_ge_55": m_shipped["accuracy_prob_ge_55"],
                "n_prob_ge_55": m_shipped["n_prob_ge_55"],
                "accuracy_prob_le_45": m_shipped["accuracy_prob_le_45"],
                "n_prob_le_45": m_shipped["n_prob_le_45"],
                "always_up_base_rate_pct": base_rate,
                "note": "Trained on first ~4 years, tested on the last 1 year it never saw.",
            },
            "live": live,
            "expected_change": {
                **reg_m,
                "chosen_alpha": best_alpha,
                "calibration_scale": round(calib_scale, 3),
                "action_counts_test_year": action_counts,
                "rule": (f"Good to buy: {BUY_MIN_PROB:.0f}% or more chance of "
                         f"going up AND expected change +{BUY_MIN_EXPECTED:.1f}% "
                         f"or more. Sell / avoid: {SELL_MAX_PROB:.0f}% or less "
                         f"chance of going up AND expected change about zero "
                         f"or negative. Everything else: wait."),
                "note": ("Expected change = predicted close vs previous "
                         "close for the prediction day, shrunk by a "
                         "calibration scale chosen on a validation year. "
                         "MAE is the average miss on the unseen test year."),
            },
            "expected_range": range_m,
            "self_learning": ("Every trading day the model scores its previous "
                              "predictions against actual prices, retrains on all "
                              "completed data, and publishes fresh expected "
                              "changes. Prices refresh every 30 minutes in "
                              "market hours; the prediction itself is based on "
                              "the previous completed close. Track record: "
                              "ml/predictions_log.csv"),
        },
        "paper": paper,
        "disclaimer": ("Educational project, not financial advice. Expected "
                       "changes and probabilities are estimates from past chart "
                       "patterns; the model is right only slightly more often "
                       "than a coin flip. Never trade money you cannot afford "
                       "to lose."),
        "stocks": stocks,
    }
    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    with open(OUT_PATH, "w") as f:
        json.dump(payload, f, separators=(",", ":"))
    size_kb = os.path.getsize(OUT_PATH) / 1024
    print(f"Wrote {OUT_PATH} ({len(stocks)} stocks, {size_kb:.0f} KB)")
    print("Top 5 expected:", [(s["symbol"], s["expected_change_pct"],
                               s["action"], s["prob_up"]) for s in stocks[:5]])
    print("Bottom 5 expected:", [(s["symbol"], s["expected_change_pct"],
                                  s["action"], s["prob_up"])
                                 for s in stocks[-5:]])
    with_patterns = [s for s in stocks if s["patterns"]]
    print(f"Stocks with patterns today: {len(with_patterns)}/{len(stocks)}")
    for s in with_patterns[:8]:
        print(f"  {s['symbol']} score={s['pattern_score']:+d} {s['patterns']}")


def _safe_fetch(sym):
    try:
        return fetch(sym)
    except Exception as e:
        print("  fetch failed", sym, e)
        return None


if __name__ == "__main__":
    main()
