# 📈 Stock Pulse — Future Stock Buddy

**Live site: https://dexmulani.github.io/future-stock-buddy/**

A self-learning machine-learning model that scans **50 liquid NSE stocks** every
trading day and shows each stock's **probability of closing higher next trading
day** (e.g. 53.5% up / 46.5% down), with plain-English reasons, detected
chart patterns, performance history (1 week → 1 year), candlestick charts,
a market heatmap, stock comparison, and search.

Built by **Devesh Mulani** — B.E. Artificial Intelligence & Data Science.

> ⚠️ Educational project, **not financial advice**. Daily stock direction is
> mostly noise. This model is right only slightly more often than a coin flip,
> and it says so on the site. No trades are placed by this code.

---

## 🧠 How the model learns (the self-learning loop)

Twice every trading day, a GitHub Actions workflow runs `ml/train.py`, which:

1. **Fetches** 5 years of daily OHLCV data for 50 NSE stocks (Yahoo Finance).
2. **Scores its own past predictions** against actual prices — every prediction
   and its real outcome is kept forever in
   [`ml/predictions_log.csv`](ml/predictions_log.csv), the model's public
   track record (hit/miss, actual % move).
3. **Retrains from scratch on all data including the newest trading day** —
   so each day's market outcome becomes part of what the model has learned.
4. **Publishes fresh probabilities** for all 50 stocks to
   `public/data/market.json`, rebuilds the site, and deploys it to GitHub Pages.

Schedule: **8:45am IST** (pre-market predictions) and **4:15pm IST**
(score the day, retrain, predict tomorrow), Monday–Friday.

## 🤖 The model

- **Algorithm:** Logistic regression implemented **from scratch** with NumPy —
  feature standardization, gradient descent, L2 regularization. No sklearn.
- **Training data:** ~45,700 stock-days (50 stocks × ~4 years of daily bars).
- **Label:** does the stock close higher tomorrow than today?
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

A small edge, honestly measured — that is what real daily-direction prediction
looks like. Anyone claiming 80–90% accuracy on this task is leaking future
data. The live track record on the site updates as predictions get scored.

## 🖥️ The website

React + TypeScript + Tailwind + Recharts, deployed on GitHub Pages:

- **Market heatmap** — all 50 stocks as green/red tiles by probability,
  click any tile to inspect it
- **Top picks today** — highest probability-up stocks with animated up/down
  bars and pattern badges
- **Search + filters** — press `/` to search; filter Bullish / Bearish /
  Pattern detected / Top movers
- **Stock detail** — 60-day candlestick chart with hover crosshair and
  SMA20/SMA50 toggles, probability gauge, pattern badges with explanations,
  pattern-score meter, indicator panel (RSI, Stochastic, ADX, MFI…),
  1w/1m/3m/1y returns, model reasons
- **Compare mode** — two stocks side by side with a normalized price overlay
- **"What the model learned"** — feature-importance bars and v1 vs v2
  validation, shown openly
- **Market status + accuracy badges** — NSE open/closed pill, backtest
  accuracy and live track record, up front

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

Python (NumPy, pandas) · React · TypeScript · Vite · Tailwind CSS · Recharts ·
GitHub Actions (daily training + deployment) · GitHub Pages

## 👤 Author

**Devesh Mulani** — [GitHub](https://github.com/dexmulani) ·
[Portfolio](https://dexmulani.github.io/)
