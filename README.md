# 📈 Stock Pulse — Future Stock Buddy

**Live site: https://dexmulani.github.io/future-stock-buddy/**

A self-learning machine-learning model that scans **50 liquid NSE stocks** and
answers, in plain words: **which stocks look good to buy today, which are
better to sell/avoid, and how much % change is expected in each price
today** (e.g. "INFY — Good to buy, +0.13% expected today, ₹1,106 → about
₹1,107; usually moves about 2.8% in a day, today likely between ₹1,092
and ₹1,123; 55% chance up, already −1.98% today"). Expected changes are
shown with **two decimals** so stocks visibly differ (+0.13% vs +0.11% vs
−0.02%), and every stock also shows its **expected movement range** — how
much it will likely move today, high to low — because the *size* of the
move is genuinely predictable even when the exact closing % is not. Prices refresh **every 30
minutes in market hours**; the expected change is the morning view, based
on yesterday's completed close. The site is deliberately **minimalist**:
buy list, sell list, a live **paper-trading** test with fake money, and a
simple searchable list of all 50 stocks. Technical detail hides behind an
"Advanced details" toggle.

Built by **Devesh Mulani** — B.E. Artificial Intelligence & Data Science.

> ⚠️ Educational project, **not financial advice**. Daily stock direction is
> mostly noise. This model is right only slightly more often than a coin flip,
> and it says so on the site. No trades are placed by this code.

---

## 🧠 How the model learns (the self-learning loop)

Every trading day, a GitHub Actions workflow runs `ml/train.py` pre-market,
every 30 minutes during market hours, and after the close. It:

1. **Fetches** 5 years of daily OHLCV data for 50 NSE stocks (Yahoo Finance).
2. **Scores its own past predictions** against actual prices — every prediction
   and its real outcome is kept forever in
   [`ml/predictions_log.csv`](ml/predictions_log.csv), the model's public
   track record (hit/miss, actual % move).
3. **Retrains from scratch on all data including the newest trading day** —
   so each day's market outcome becomes part of what the model has learned.
4. **Settles yesterday's paper trade and picks today's** (see below).
5. **Publishes fresh expected % changes + Buy/Sell/Wait** for all 50 stocks
   to `public/data/market.json`, rebuilds the site, and deploys it to
   GitHub Pages. Intraday runs refresh current prices and "already moved
   today" only — they never use today's half-formed candle as a feature
   and never create/settle/duplicate a paper trade.

Schedule (Mon–Fri): **8:45am IST** pre-market predictions, **every 30
minutes 9:15am–3:15pm IST** price refresh, **4:15pm IST** score the day,
retrain, predict tomorrow. GitHub cron can run a few minutes late; the
site shows its "Updated" time.

## 🤖 The model

- **Algorithms (three outputs, same features):** logistic regression for
  the **chance of going up today**, ridge regression (closed-form) for the
  **expected % price change today** (today's close vs yesterday's close),
  and an **expected movement range** estimator (today's high–low span as %
  of yesterday's close; ATR-based, chosen and calibrated on a validation
  year against true-range/range-20d alternatives). The site shows the
  resulting price band: expected price ± half the expected range.
  Both implemented **from scratch** with NumPy — feature standardization,
  L2 regularization, no sklearn. Expected changes are shrunk by a
  calibration scale (0.26) chosen on a validation year, because raw
  regression output overstates how big tomorrow's move will be.
- **Training data:** ~45,700 stock-days (50 stocks × ~4 years of daily bars).
- **Labels:** does the stock close higher tomorrow than today, and by how
  much %?
- **Buy / Sell / Wait rule:** *Good to buy* = 53%+ chance up **and**
  expected change +0.1% or more. *Sell / avoid* = 47% or less chance up
  **and** expected change about zero or negative (the average stock drifts
  ≈ +0.05%/day, so flat is already a negative tilt). Everything else:
  *Wait*. Thresholds were set from the test-year distribution — a +0.3%
  bar would leave the buy list empty almost every day, because honest
  expected daily changes really are this small.
- **60 features per stock-day (v2), in 5 groups:**
  - *Core (15):* 1/5/20-day returns, RSI-14, MACD histogram, price vs
    20/50/200-day averages, EMA 9/21 gap, volume ratio, ATR, distance from
    52-week high, Bollinger z-score, close position in the day's range,
    whole-market return.
  - *Candlestick patterns (8):* engulfing, hammer/shooting star,
    morning/evening star, harami, piercing line / dark cloud cover,
    three white soldiers / black crows, marubozu, candle shadow ratios.
  - *Chart structure (12):* higher-highs/higher-lows sequence, double
    top/bottom proximity, 20-day breakout/breakdown, support/resistance
    position, flag, triangle compression, NR7, gap, 20-day trendline slope,
    Donchian channel position, Fibonacci retracement position, pivot distance.
  - *Indicators (17):* Stochastic %K/%D, CCI, ADX + DI difference, OBV slope,
    MFI, ROC, Ichimoku tenkan–kijun gap + cloud position, Supertrend,
    Parabolic SAR, Bollinger bandwidth + %B, Keltner position, ATR regime,
    volatility percentile.
  - *Market context (8):* relative strength vs NIFTY, beta and correlation
    with NIFTY, cross-sectional return rank within the 50 stocks, day of
    week, distance from 52-week low, volume climax (z-score), up/down
    volume ratio.
- **Pattern detection for display:** every stock page lists the patterns the
  chart is showing today (e.g. *"Bullish engulfing"*, *"NR7 — tight range"*)
  with a net pattern score from −100 (bearish) to +100 (bullish).
- **Explainability:** each prediction shows its top drivers (feature × weight
  contributions) in plain English, e.g. *"closed near the day's high"*,
  *"stretched below its average (dip)"*.

## 📊 Honest validation (walk-forward)

Both model versions were trained on the first ~4 years and tested on the
**last 1 year they had never seen**, on identical rows (9,297 stock-days):

| Model | Accuracy | AUC | When confident (≥55% up) |
|---|---|---|---|
| v1 — 16 features | 51.6% | 0.534 | 52.2% right |
| **v2 — 60 features (patterns + indicators + market context)** | **51.8%** | **0.536** | **54.5% right** |
| Always guessing "up" | 47.8% | — | — |
| Coin flip | 50.0% | 0.500 | — |

The v2 gain is small overall (+0.2 points) and clearer on confident picks.
L2 regularization strength was chosen on a validation slice of the training
period only, never on the test year.

**Expected-change head, same unseen test year:** average miss (MAE)
**±1.15%**, vs ±1.15% for always predicting 0% — the size of tomorrow's
move is essentially unpredictable, and the site says so ("usually off by
about ±1.2%"). What the head does provide is ranking: correlation 0.036,
and the Buy/Sell rule separated outcomes — BUY picks (6.9/day) actually
averaged **+0.18%** next day (52.4% up), SELL picks (1.9/day) averaged
**−0.16%** (41.2% up), WAIT averaged +0.00%. Expected values are
deliberately small (+0.1% for a favourite) rather than inflated to look
exciting.

**Expected-range estimator, same unseen test year:** predicted daily
high–low range was off by **±0.70%** on average vs ±0.73% for always
guessing the average range (correlation 0.28; mean actual range 2.12%).
The closing price landed inside the shown band on **58%** of test days.
Big stocks normally move 1–3% in a day — that range, not a fake-precise
closing %, is the honest answer to "how much will it change today?"

A small edge, honestly measured — that is what real daily-direction prediction
looks like. Anyone claiming 80–90% accuracy on this task is leaking future
data. The live track record on the site updates as predictions get scored.

## 💸 Paper trading — fake money, real test

Accuracy percentages are abstract, so the model also **paper-trades** itself
in public, with rules fixed in code (`ml/train.py`):

- Starts with **₹50,000 of fake money**. No real trades, ever.
- Every trading day it buys the **one stock with the highest chance of going
  up** — only if that chance is **53% or more**, otherwise it **sits out**.
- It invests **20% of the current balance**, buys at the day's **open**,
  sells at the day's **close**, and deducts **0.05% round-trip costs**.
- Balance, profit/loss, win rate, balance chart and every trade are shown on
  the site and update after each market close. Decisions are keyed by date,
  so re-runs can never duplicate a trade, and a trade is never settled on a
  half-formed candle (weekends/holidays simply roll to the next trading day).
- State is stored inside `public/data/market.json` (the file the daily
  workflow already commits), so the record survives every automated run.

**Honest replay:** running the exact same rules over the walk-forward test
year (out-of-sample probabilities only) gave **183 trades, 50.3% wins,
−₹990** on ₹50,000. That is the truth about a ~52%-accurate daily model with
costs — the live paper record on the site is the real, ongoing test, shown
separately from the replay.


## 🖥️ The website

React + TypeScript + Tailwind, deployed on GitHub Pages. Designed to be
understood in 10 seconds, in plain words:

- **Good to buy today / Better to sell-avoid today** — big cards with one
  big number: the **expected % change today** (two decimals), the expected
  closing price in rupees, **how much it usually moves in a day** with
  today's likely price band (₹low–₹high), how much it has **already moved
  today**, the chance up, and one plain sentence explaining why
- **Paper trading** — live fake-money balance, profit/loss, win rate,
  balance chart and recent trades (rules above)
- **All 50 stocks** — one clean searchable list sorted by expected change,
  showing expected today %, usual daily move %, already moved today, and
  Buy / Sell / Wait filters
- **Stock detail** (tap any stock) — expected change + expected price,
  expected range with a low–expected–high band visual (price-now marker),
  already-moved, chance up, candlestick chart, last week/month/year
  performance, patterns explained in plain words
- **Honesty up front** — backtest accuracy in one line; everything technical
  (indicators, feature weights, validation) is behind a collapsed
  "Advanced details" toggle

## ▶️ Run it yourself

```bash
# 1. Train the model + generate today's probabilities
pip install numpy pandas
python3 ml/train.py

# 2. Run the website locally
npm install
npm run dev
```

## 🛠️ Tech stack

Python (NumPy, pandas) · React · TypeScript · Vite · Tailwind CSS ·
GitHub Actions (daily training + deployment) · GitHub Pages

## 👤 Author

**Devesh Mulani** — [GitHub](https://github.com/dexmulani) ·
[Portfolio](https://dexmulani.github.io/)
