#!/usr/bin/env python3
"""
Stock Pulse (Future Stock Buddy) — self-learning next-day direction model.

What it does, every run:
  1. Fetches 5 years of daily OHLCV for 50 liquid NSE stocks (Yahoo Finance).
  2. Scores yesterday's predictions against what actually happened
     (ml/predictions_log.csv — the model's public track record).
  3. Retrains a logistic-regression model on ALL data including the newest
     trading day, so the model literally learns from each day's outcome.
  4. Publishes today's up/down probabilities for every stock to
     public/data/market.json for the website.

Honesty notes:
  - Walk-forward validation (train ~4y, test last ~1y, never seen in
    training) is reported in the JSON and on the site. Expect ~50-53%
    accuracy (vs ~48% for always guessing 'up' in the test year). Daily stock direction is mostly noise; anyone claiming
    80%+ is leaking data or lying.
  - Educational project by Devesh Mulani. Not financial advice.
    No trades are placed by this code, ever.

Only numpy + pandas. Logistic regression is implemented from scratch
(gradient descent + L2 regularization + feature standardization).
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

FEATURES = [
    "ret_1d", "ret_5d", "ret_20d", "rsi14", "macd_hist_pct",
    "vs_sma20", "vs_sma50", "vs_sma200", "ema_gap", "vol_ratio",
    "atr_pct", "dist_52w_high", "zscore20", "range_pos",
    "mkt_ret1", "rel_ret1",
]

# Plain-English explanation when a feature pushes probability UP / DOWN.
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
}


# ---------------------------------------------------------------- data
def fetch(symbol: str) -> pd.DataFrame:
    sym = urllib.parse.quote(f"{symbol}.NS", safe="")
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


def add_features(df: pd.DataFrame) -> pd.DataFrame:
    d = df.copy()
    c, h, l, v = d["close"], d["high"], d["low"], d["volume"].fillna(0)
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

    prev_c = c.shift(1)
    tr = pd.concat([h - l, (h - prev_c).abs(), (l - prev_c).abs()], axis=1).max(axis=1)
    d["atr14"] = tr.ewm(alpha=1 / 14, adjust=False).mean()
    d["atr_pct"] = d["atr14"] / c * 100

    d["dist_52w_high"] = (c / h.rolling(252).max() - 1) * 100
    sma20, sd20 = c.rolling(20).mean(), c.rolling(20).std()
    d["zscore20"] = (c - sma20) / sd20
    d["range_pos"] = (c - l) / (h - l).replace(0, np.nan)

    d["sma50"] = c.rolling(50).mean()
    d["sma200"] = c.rolling(200).mean()
    # Label: does tomorrow close higher than today? (shifted, no leakage)
    d["label"] = (c.shift(-1) > c).astype(float)
    d.loc[d.index[-1], "label"] = np.nan
    return d


# ---------------------------------------------------------------- model
class Logistic:
    """Logistic regression from scratch: standardization + GD + L2."""

    def fit(self, X, y, lr=0.15, iters=900, l2=0.005):
        self.mu, self.sd = X.mean(0), X.std(0) + 1e-9
        Xs = np.clip((X - self.mu) / self.sd, -5, 5)
        n, k = Xs.shape
        w, b = np.zeros(k), 0.0
        for _ in range(iters):
            p = 1 / (1 + np.exp(-(Xs @ w + b)))
            err = p - y
            w -= lr * (Xs.T @ err / n + l2 * w)
            b -= lr * err.mean()
        self.w, self.b = w, b
        return self

    def predict(self, X):
        Xs = np.clip((X - self.mu) / self.sd, -5, 5)
        return 1 / (1 + np.exp(-(Xs @ self.w + self.b)))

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


# ---------------------------------------------------------------- main
def main():
    print("Fetching 5y daily data for", len(UNIVERSE), "stocks...")
    data = {}
    with cf.ThreadPoolExecutor(max_workers=10) as ex:
        for sym, df in zip(UNIVERSE, ex.map(lambda s: _safe_fetch(s), UNIVERSE)):
            if df is not None and len(df) > 300:
                data[sym] = add_features(df)
            else:
                print("  skip", sym, "(no/short data)")
    print(f"Got {len(data)} stocks")

    # Cross-sectional market features: how the whole universe moved, and
    # whether this stock beat it. Computed per date from same-day data only.
    mkt = (pd.concat([d[["date", "ret_1d"]] for d in data.values()])
           .groupby("date")["ret_1d"].mean())
    for d in data.values():
        d["mkt_ret1"] = d["date"].map(mkt)
        d["rel_ret1"] = d["ret_1d"] - d["mkt_ret1"]

    # ---- training set: every stock-day with full features + known label
    frames = []
    for sym, d in data.items():
        f = d.dropna(subset=FEATURES + ["label"])[["date"] + FEATURES + ["label"]].copy()
        f["symbol"] = sym
        frames.append(f)
    allrows = pd.concat(frames).sort_values("date").reset_index(drop=True)
    X = allrows[FEATURES].to_numpy(float)
    y = allrows["label"].to_numpy(float)
    print(f"Training rows: {len(allrows):,}  "
          f"({allrows['date'].min().date()} .. {allrows['date'].max().date()})")

    # ---- walk-forward validation: train first ~4y, test last ~1y
    cutoff = allrows["date"].max() - pd.Timedelta(days=365)
    tr = (allrows["date"] <= cutoff).to_numpy()
    val_model = Logistic().fit(X[tr], y[tr])
    p_test = val_model.predict(X[~tr])
    wf_acc, wf_n = accuracy(y[~tr], p_test)
    conf_hi, conf_hi_n = accuracy(y[~tr], p_test, hi=0.55)
    conf_lo, conf_lo_n = accuracy(y[~tr], p_test, lo=0.45)
    base_rate = round(float(y[~tr].mean()) * 100, 1)
    print(f"Walk-forward (last 1y, {wf_n:,} stock-days): accuracy {wf_acc}%  "
          f"| prob>=55%: {conf_hi}% ({conf_hi_n:,})  | prob<=45%: {conf_lo}% ({conf_lo_n:,})  "
          f"| always-up base rate {base_rate}%")

    # ---- final model: retrain on everything, including the newest day
    model = Logistic().fit(X, y)

    # ---- self-learning loop: score old predictions, log today's
    log = score_log(load_log(), data)
    latest_date = max(d["date"].max() for d in data.values())
    pred_date = latest_date.strftime("%Y-%m-%d")

    stocks, new_rows = [], []
    for sym, d in data.items():
        last = d.iloc[-1]
        x = last[FEATURES].to_numpy(float)
        if np.isnan(x).any():
            continue
        prob_up = round(float(model.predict(x.reshape(1, -1))[0]) * 100, 1)
        prob_up = min(max(prob_up, 1.0), 99.0)
        signal = "Bullish" if prob_up >= 52.5 else "Bearish" if prob_up <= 47.5 else "Neutral"

        contrib = model.contributions(x)
        order = np.argsort(-np.abs(contrib))[:3]
        reasons = [REASONS[FEATURES[i]][0 if contrib[i] > 0 else 1] for i in order]

        c = d["close"]
        def ret(n):
            return round(float(c.iloc[-1] / c.iloc[-1 - n] - 1) * 100, 1) if len(c) > n else None

        stocks.append({
            "symbol": sym,
            "name": NAMES.get(sym, sym),
            "price": round(float(last["close"]), 2),
            "day_change_pct": round(float(last["ret_1d"]), 2),
            "prob_up": prob_up,
            "prob_down": round(100 - prob_up, 1),
            "signal": signal,
            "expected_move_pct": round(float(last["atr_pct"]) * 0.8, 2),
            "returns": {"1w": ret(5), "1m": ret(21), "3m": ret(63), "1y": ret(252)},
            "rsi": round(float(last["rsi14"]), 1),
            "trend": {
                "above_sma50": bool(last["close"] > last["sma50"]),
                "above_sma200": bool(last["close"] > last["sma200"]),
            },
            "sparkline": [round(float(v), 2) for v in c.tail(90)],
            "top_reasons": reasons,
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

    stocks.sort(key=lambda s: -s["prob_up"])
    payload = {
        "generated_at": datetime.now(IST).strftime("%d %b %Y, %I:%M %p IST"),
        "prediction_for": "next trading day after " + pred_date,
        "data_through": pred_date,
        "model": {
            "type": "Logistic regression (from scratch, numpy) on 16 technical + market features",
            "trained_on_rows": int(len(allrows)),
            "train_date_range": f"{allrows['date'].min().date()} to {allrows['date'].max().date()}",
            "features": FEATURES,
            "walk_forward": {
                "accuracy_pct": wf_acc, "test_stock_days": wf_n,
                "accuracy_prob_ge_55": conf_hi, "n_prob_ge_55": conf_hi_n,
                "accuracy_prob_le_45": conf_lo, "n_prob_le_45": conf_lo_n,
                "always_up_base_rate_pct": base_rate,
                "note": "Trained on first ~4 years, tested on the last 1 year it never saw.",
            },
            "live": live,
            "self_learning": ("Every trading day the model scores its previous "
                              "predictions against actual prices, retrains on all "
                              "data including the newest day, and publishes fresh "
                              "probabilities. Track record: ml/predictions_log.csv"),
        },
        "disclaimer": ("Educational project, not financial advice. Probabilities are "
                       "estimates from past chart patterns; the model is right only "
                       "slightly more often than a coin flip. Never trade money you "
                       "cannot afford to lose."),
        "stocks": stocks,
    }
    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    with open(OUT_PATH, "w") as f:
        json.dump(payload, f, indent=1)
    print(f"Wrote {OUT_PATH} ({len(stocks)} stocks)")
    print("Top 5:", [(s["symbol"], s["prob_up"]) for s in stocks[:5]])
    print("Bottom 5:", [(s["symbol"], s["prob_up"]) for s in stocks[-5:]])


def _safe_fetch(sym):
    try:
        return fetch(sym)
    except Exception as e:
        print("  fetch failed", sym, e)
        return None


if __name__ == "__main__":
    main()
