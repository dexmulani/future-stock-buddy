# 📈 Stock Pulse — Future Stock Buddy

**Live site: https://dexmulani.github.io/future-stock-buddy/**

A self-learning machine-learning model that scans **50 liquid NSE stocks** every
trading day and shows each stock's **probability of closing higher next trading
day** (e.g. 53.5% up / 46.5% down), with plain-English reasons, performance
history (1 week → 1 year), charts, and stock search.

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
- **Training data:** ~48,700 stock-days (50 stocks × ~4 years of daily bars).
- **Label:** does the stock close higher tomorrow than today?
- **16 features per stock-day:** 1/5/20-day returns, RSI-14, MACD histogram,
  price vs 20/50/200-day moving averages, EMA 9/21 gap, volume vs 20-day
  average, ATR volatility, distance from 52-week high, Bollinger z-score,
  close position in the day's range, whole-market return, and stock-vs-market
  relative return.
- **Explainability:** each prediction shows its top drivers (feature × weight
  contributions) in plain English, e.g. *"closed near the day's high"*,
  *"stretched below its average (dip)"*.

## 📊 Honest validation (walk-forward)

The model was trained on the first ~4 years and tested on the **last 1 year it
had never seen** (12,247 stock-days):

| | Accuracy |
|---|---|
| **This model** | **50.4%** |
| Always guessing "up" | 48.3% |
| Coin flip | 50.0% |

A small edge, honestly measured — that is what real daily-direction prediction
looks like. Anyone claiming 80–90% accuracy on this task is leaking future
data. The live track record on the site updates as predictions get scored.

## 🖥️ The website

React + TypeScript + Tailwind + Recharts, deployed on GitHub Pages:

- **Top picks today** — highest probability-up stocks with up/down bars
- **Search any stock** — name or symbol → 90-day chart, 1w/1m/3m/1y returns,
  RSI, trend vs 50/200-day averages, expected daily move, model reasons
- **Whole-market table** — all 50 stocks, sortable by probability
- **Accuracy badges** — backtest accuracy and live track record, up front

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
