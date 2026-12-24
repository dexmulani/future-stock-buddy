import { useEffect, useMemo, useState } from "react";
import { Search, X } from "lucide-react";

/* Stock Pulse v3 — minimalist.
   One idea per section, plain words, big numbers.
   Technical detail lives behind "Advanced details", closed by default. */

type Candle = { d: string; o: number; h: number; l: number; c: number };

type Stock = {
  symbol: string;
  name: string;
  price: number;
  day_change_pct: number;
  prob_up: number;
  prob_down?: number;
  expected_move_pct: number;
  expected_move_rs?: number;
  plain_reason?: string;
  returns: { "1w": number | null; "1m": number | null; "3m": number | null; "1y": number | null };
  rsi?: number;
  sparkline?: number[];
  top_reasons?: string[];
  patterns?: string[];
  candles?: Candle[];
  indicators?: Record<string, number | null>;
};

type PaperTrade = {
  date: string;
  symbol: string;
  prob_up: number;
  entry_open: number;
  exit_close: number;
  qty: number;
  invested: number;
  pnl: number;
};

type Paper = {
  rule: string;
  starting_balance: number;
  balance: number;
  total_pnl: number;
  total_pnl_pct: number;
  trades_closed: number;
  wins: number;
  win_rate_pct: number | null;
  open_trade: { decided_on: string; symbol: string; prob_up: number } | null;
  last_decision: { decided_on: string; action: string; symbol: string; prob_up: number } | null;
  recent_trades: PaperTrade[];
  equity_curve: { date: string; equity: number }[];
  backtest?: {
    period: string;
    trades: number;
    win_rate_pct: number | null;
    total_pnl: number;
    ending_balance: number;
  };
};

type Data = {
  generated_at: string;
  prediction_for?: string;
  disclaimer?: string;
  paper?: Paper;
  model: {
    version?: string;
    feature_count?: number;
    trained_on_rows?: number;
    top_weights?: { feature: string; weight: number }[];
    walk_forward?: { accuracy_pct: number; always_up_base_rate_pct?: number };
    live?: { scored: number; overall_pct: number | null };
  };
  stocks: Stock[];
};

/* Pattern names -> one plain sentence. */
const PATTERN_PLAIN: Record<string, string> = {
  "Bullish engulfing": "Buyers took over strongly yesterday.",
  "Bearish engulfing": "Sellers took over strongly yesterday.",
  Hammer: "Sellers pushed the price down, buyers pushed it back up.",
  "Shooting star": "Buyers pushed the price up, sellers pushed it back down.",
  Doji: "Buyers and sellers are evenly matched — undecided.",
  "Morning star": "A fall may be ending; buyers are returning.",
  "Evening star": "A rise may be ending; sellers are returning.",
  "Bullish harami": "The fall is slowing down.",
  "Bearish harami": "The rise is slowing down.",
  "Piercing line": "Buyers recovered most of the previous fall.",
  "Dark cloud cover": "Sellers erased most of the previous gain.",
  "Three white soldiers": "Three steady up days in a row.",
  "Three black crows": "Three steady down days in a row.",
  "Bullish marubozu": "Buyers were in full control yesterday.",
  "Bearish marubozu": "Sellers were in full control yesterday.",
  "Inside bar": "A quiet day inside yesterday's range — waiting.",
  "Outside bar": "A wild day — price swung beyond yesterday's range.",
  "Breakout above 20-day high": "It just rose above its recent highest price.",
  "Breakdown below 20-day low": "It just fell below its recent lowest price.",
  "Double bottom": "It bounced from this level before — a floor nearby.",
  "Double top": "It failed at this level before — a ceiling nearby.",
  "Bull flag": "Pausing after a sharp rise — often continues up.",
  "Bear flag": "Pausing after a sharp fall — often continues down.",
  "Triangle compression — tight range": "Price is squeezed tight — a bigger move may be coming.",
  "NR7 — tight range": "Very quiet day — often followed by a bigger move.",
  "Gap up": "It opened much higher than yesterday's close.",
  "Gap down": "It opened much lower than yesterday's close.",
  "Higher highs, higher lows": "It keeps making higher highs — healthy uptrend.",
  "Lower highs, lower lows": "It keeps making lower lows — weak trend.",
};

const inr = (n: number) =>
  "₹" + n.toLocaleString("en-IN", { maximumFractionDigits: n >= 1000 ? 0 : 2 });
const signedInr = (n: number) => (n >= 0 ? "+" : "−") + inr(Math.abs(n));
const signedPct = (n: number | null | undefined) =>
  n == null ? "—" : `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`;

function marketOpenNow(): boolean {
  const ist = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
  const day = ist.getDay();
  const mins = ist.getHours() * 60 + ist.getMinutes();
  return day >= 1 && day <= 5 && mins >= 9 * 60 + 15 && mins <= 15 * 60 + 30;
}

function ChanceBar({ prob }: { prob: number }) {
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-red-500/25">
      <div
        className="h-full rounded-full bg-emerald-400 transition-all duration-700"
        style={{ width: `${prob}%` }}
      />
    </div>
  );
}

function Sparkline({ values }: { values?: number[] }) {
  if (!values || values.length < 2) return <span className="w-16" />;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const pts = values
    .map((v, i) => `${(i / (values.length - 1)) * 64},${22 - ((v - min) / range) * 20}`)
    .join(" ");
  const up = values[values.length - 1] >= values[0];
  return (
    <svg width="64" height="24" className="shrink-0" aria-hidden>
      <polyline points={pts} fill="none" strokeWidth="1.8"
        stroke={up ? "#34d399" : "#f87171"} strokeLinejoin="round" />
    </svg>
  );
}

function CandleChart({ candles }: { candles: Candle[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 720, H = 260, PAD = 8;
  const max = Math.max(...candles.map((c) => c.h));
  const min = Math.min(...candles.map((c) => c.l));
  const range = max - min || 1;
  const y = (v: number) => PAD + ((max - v) / range) * (H - PAD * 2);
  const step = (W - PAD * 2) / candles.length;
  const bw = Math.max(2, step * 0.6);
  const shown = hover != null ? candles[hover] : candles[candles.length - 1];
  const pick = (clientX: number, el: SVGSVGElement) => {
    const r = el.getBoundingClientRect();
    const i = Math.floor(((clientX - r.left) / r.width) * candles.length);
    setHover(Math.max(0, Math.min(candles.length - 1, i)));
  };
  return (
    <div>
      <div className="mb-1 text-sm text-zinc-400">
        {shown.d} · Open {inr(shown.o)} · High {inr(shown.h)} · Low {inr(shown.l)} ·{" "}
        Close <span className="text-zinc-100">{inr(shown.c)}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full touch-none"
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => pick(e.clientX, e.currentTarget)}
        onTouchMove={(e) => pick(e.touches[0].clientX, e.currentTarget)}>
        {candles.map((c, i) => {
          const x = PAD + i * step + step / 2;
          const color = c.c >= c.o ? "#34d399" : "#f87171";
          return (
            <g key={c.d} opacity={hover == null || hover === i ? 1 : 0.45}>
              <line x1={x} x2={x} y1={y(c.h)} y2={y(c.l)} stroke={color} strokeWidth="1" />
              <rect x={x - bw / 2} width={bw} y={y(Math.max(c.o, c.c))}
                height={Math.max(1.5, Math.abs(y(c.o) - y(c.c)))} fill={color} rx="1" />
            </g>
          );
        })}
      </svg>
      <div className="text-xs text-zinc-500">Last {candles.length} trading days. Hover or tap to inspect.</div>
    </div>
  );
}

function EquityLine({ curve, start }: { curve: { date: string; equity: number }[]; start: number }) {
  const points = [{ date: "start", equity: start }, ...curve];
  if (points.length < 2) return null;
  const W = 720, H = 120, PAD = 10;
  const vals = points.map((p) => p.equity);
  const max = Math.max(...vals), min = Math.min(...vals);
  const range = max - min || 1;
  const pts = points
    .map((p, i) => `${PAD + (i / (points.length - 1)) * (W - PAD * 2)},${PAD + ((max - p.equity) / range) * (H - PAD * 2)}`)
    .join(" ");
  const up = vals[vals.length - 1] >= start;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" aria-label="Paper trading balance over time">
      <polyline points={pts} fill="none" strokeWidth="2.5"
        stroke={up ? "#34d399" : "#f87171"} strokeLinejoin="round" />
    </svg>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 antialiased">
      <main className="mx-auto max-w-5xl px-5">{children}</main>
    </div>
  );
}

function Stat({ label, value, tone, big }: {
  label: string; value: string; tone?: "good" | "bad"; big?: boolean;
}) {
  return (
    <div>
      <div className={`${big ? "text-3xl" : "text-xl"} font-bold ${tone === "good" ? "text-emerald-400" : tone === "bad" ? "text-red-400" : ""}`}>
        {value}
      </div>
      <div className="mt-1 text-sm text-zinc-500">{label}</div>
    </div>
  );
}

function Detail({ stock: s, onClose }: { stock: Stock; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/70 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="mx-auto my-8 max-w-2xl rounded-3xl bg-zinc-900 p-6 ring-1 ring-zinc-800 sm:p-8"
        onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between">
          <div>
            <h3 className="text-3xl font-bold">{s.symbol}</h3>
            <p className="text-zinc-500">{s.name} · {inr(s.price)}{" "}
              <span className={s.day_change_pct >= 0 ? "text-emerald-400" : "text-red-400"}>
                {signedPct(s.day_change_pct)} today
              </span>
            </p>
          </div>
          <button onClick={onClose} aria-label="Close"
            className="rounded-full bg-zinc-800 p-2 text-zinc-300 hover:bg-zinc-700">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-8 flex items-end justify-between">
          <div>
            <div className="text-6xl font-bold text-emerald-400">{s.prob_up.toFixed(0)}%</div>
            <div className="mt-1 text-zinc-500">chance it goes up next trading day</div>
          </div>
          <div className="text-right">
            <div className="text-2xl font-semibold text-red-400">
              {(s.prob_down ?? 100 - s.prob_up).toFixed(0)}%
            </div>
            <div className="text-sm text-zinc-500">chance down</div>
          </div>
        </div>
        <div className="mt-4"><ChanceBar prob={s.prob_up} /></div>
        <p className="mt-4 text-lg leading-relaxed text-zinc-200">
          {s.plain_reason ?? "A mix of chart signals."}
        </p>
        {s.expected_move_rs != null && (
          <p className="mt-2 text-zinc-400">
            On a normal day it moves about {inr(s.expected_move_rs)} up or down.
          </p>
        )}

        {s.candles && s.candles.length > 1 && (
          <div className="mt-8"><CandleChart candles={s.candles} /></div>
        )}

        <div className="mt-8 grid grid-cols-3 gap-4 text-center">
          <Stat label="Last 1 week" value={signedPct(s.returns["1w"])}
            tone={(s.returns["1w"] ?? 0) >= 0 ? "good" : "bad"} />
          <Stat label="Last 1 month" value={signedPct(s.returns["1m"])}
            tone={(s.returns["1m"] ?? 0) >= 0 ? "good" : "bad"} />
          <Stat label="Last 1 year" value={signedPct(s.returns["1y"])}
            tone={(s.returns["1y"] ?? 0) >= 0 ? "good" : "bad"} />
        </div>

        {s.patterns && s.patterns.length > 0 && (
          <div className="mt-8">
            <h4 className="font-semibold">Patterns the model sees</h4>
            <ul className="mt-3 space-y-2">
              {s.patterns.slice(0, 4).map((p) => (
                <li key={p} className="rounded-2xl bg-zinc-800/60 px-4 py-3">
                  <span className="font-medium">{p}</span>
                  {PATTERN_PLAIN[p] && <span className="text-zinc-400"> — {PATTERN_PLAIN[p]}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}

        <details className="mt-8 rounded-2xl bg-zinc-800/40 p-4">
          <summary className="cursor-pointer text-sm font-medium text-zinc-400">Advanced details</summary>
          <div className="mt-3 space-y-1 text-sm text-zinc-400">
            {s.top_reasons?.map((r) => <p key={r}>• {r}</p>)}
            {s.rsi != null && <p>RSI: {s.rsi}</p>}
            {s.indicators && Object.entries(s.indicators).map(([k, v]) => (
              <p key={k}>{k}: {v ?? "—"}</p>
            ))}
          </div>
        </details>
      </div>
    </div>
  );
}

export default function Index() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "up" | "down">("all");
  const [selected, setSelected] = useState<Stock | null>(null);

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}data/market.json`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(setData)
      .catch(() => setError("Could not load today's data. Please refresh in a bit."));
  }, []);

  const stocks = useMemo(() => data?.stocks ?? [], [data]);
  const top5 = stocks.slice(0, 5);
  const shown = stocks.filter((s) => {
    if (filter === "up" && s.prob_up < 52) return false;
    if (filter === "down" && s.prob_up > 48) return false;
    const q = query.trim().toLowerCase();
    return !q || s.symbol.toLowerCase().includes(q) || s.name.toLowerCase().includes(q);
  });

  if (error) return <Shell><p className="py-24 text-center text-zinc-300">{error}</p></Shell>;
  if (!data) return <Shell><p className="py-24 text-center text-zinc-400">Loading today's chances…</p></Shell>;

  const paper = data.paper;
  const accuracy = data.model.walk_forward?.accuracy_pct;

  return (
    <Shell>
      <header className="pb-10 pt-12 text-center">
        <h1 className="text-5xl font-bold tracking-tight">Stock Pulse</h1>
        <p className="mx-auto mt-4 max-w-xl text-lg text-zinc-400">
          AI checks 50 big Indian stocks every morning and tells you which
          look likely to go up today.
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3 text-sm text-zinc-500">
          <span className={`rounded-full px-3 py-1 font-medium ${marketOpenNow() ? "bg-emerald-500/15 text-emerald-300" : "bg-zinc-800 text-zinc-400"}`}>
            {marketOpenNow() ? "● Market open" : "○ Market closed"}
          </span>
          <span>Updated {data.generated_at}</span>
        </div>
      </header>

      <section>
        <h2 className="text-2xl font-semibold">Today's best chances</h2>
        <p className="mt-1 text-zinc-500">
          The 5 stocks the model likes most for the next trading day. Tap one to see more.
        </p>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {top5.map((s) => (
            <button key={s.symbol} onClick={() => setSelected(s)}
              className="rounded-3xl bg-zinc-900 p-6 text-left ring-1 ring-zinc-800 transition hover:ring-emerald-500/50">
              <div className="flex items-start justify-between">
                <div>
                  <div className="text-xl font-bold">{s.symbol}</div>
                  <div className="text-sm text-zinc-500">{s.name}</div>
                </div>
                <div className="text-right">
                  <div className="text-4xl font-bold text-emerald-400">{s.prob_up.toFixed(0)}%</div>
                  <div className="text-xs text-zinc-500">chance up</div>
                </div>
              </div>
              <div className="mt-4"><ChanceBar prob={s.prob_up} /></div>
              <p className="mt-4 text-[15px] leading-relaxed text-zinc-300">
                {s.plain_reason ?? "A mix of chart signals."}
              </p>
              <p className="mt-3 text-sm text-zinc-500">
                {inr(s.price)}{" "}
                <span className={s.day_change_pct >= 0 ? "text-emerald-400" : "text-red-400"}>
                  {signedPct(s.day_change_pct)} today
                </span>
              </p>
            </button>
          ))}
        </div>
      </section>

      {paper && (
        <section className="mt-16 rounded-3xl bg-zinc-900 p-6 ring-1 ring-zinc-800 sm:p-8">
          <h2 className="text-2xl font-semibold">Paper trading</h2>
          <p className="mt-1 text-zinc-400">
            Fake money, real test — so we can see if the model actually works.
          </p>
          <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-zinc-400">
            Every trading day it buys the one stock with the highest chance of
            going up — only if that chance is 53% or more, otherwise it sits
            out. It invests 20% of the balance, buys at the open, sells at
            the close. Costs are deducted.
          </p>

          <div className="mt-8 grid grid-cols-2 gap-6 sm:grid-cols-4">
            <Stat label="Balance" value={inr(paper.balance)} big />
            <Stat label="Profit / loss" value={signedInr(paper.total_pnl)}
              tone={paper.total_pnl >= 0 ? "good" : "bad"} big />
            <Stat label="Trades" value={String(paper.trades_closed)} big />
            <Stat label="Win rate"
              value={paper.win_rate_pct == null ? "—" : `${paper.win_rate_pct.toFixed(0)}%`} big />
          </div>

          {paper.open_trade ? (
            <p className="mt-6 rounded-2xl bg-emerald-500/10 px-4 py-3 text-emerald-200">
              Next trade: buy <b>{paper.open_trade.symbol}</b> on the next trading
              day ({paper.open_trade.prob_up.toFixed(0)}% chance up).
            </p>
          ) : paper.last_decision?.action === "sat_out" ? (
            <p className="mt-6 rounded-2xl bg-zinc-800 px-4 py-3 text-zinc-300">
              Sitting out — no stock looked strong enough
              (best was {paper.last_decision.symbol} at {paper.last_decision.prob_up.toFixed(0)}%).
            </p>
          ) : paper.trades_closed === 0 ? (
            <p className="mt-6 rounded-2xl bg-zinc-800 px-4 py-3 text-zinc-300">
              Starts on the next trading day with {inr(paper.starting_balance)} of fake money.
            </p>
          ) : null}

          {paper.equity_curve.length > 0 && (
            <div className="mt-6">
              <EquityLine curve={paper.equity_curve} start={paper.starting_balance} />
            </div>
          )}

          {paper.recent_trades.length > 0 && (
            <ul className="mt-6 divide-y divide-zinc-800">
              {paper.recent_trades.map((t) => (
                <li key={t.date + t.symbol} className="flex items-center justify-between gap-4 py-3">
                  <div>
                    <span className="font-semibold">{t.symbol}</span>{" "}
                    <span className="text-sm text-zinc-500">{t.date}</span>
                    <div className="text-sm text-zinc-500">
                      Bought {t.qty} at {inr(t.entry_open)}, sold at {inr(t.exit_close)}
                    </div>
                  </div>
                  <div className={`text-lg font-semibold ${t.pnl >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                    {signedInr(t.pnl)}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {paper.backtest && (
            <p className="mt-6 text-sm leading-relaxed text-zinc-500">
              Honest check: replaying the same rules on last year (data the
              model had never seen) gave {paper.backtest.trades} trades,{" "}
              {paper.backtest.win_rate_pct?.toFixed(0)}% wins and{" "}
              {signedInr(paper.backtest.total_pnl)}. The live results above
              are the real test.
            </p>
          )}
        </section>
      )}

      <section className="mt-16">
        <h2 className="text-2xl font-semibold">All 50 stocks</h2>
        <div className="relative mt-5">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-zinc-500" />
          <input value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder="Search any stock… (try Reliance or TCS)"
            className="w-full rounded-2xl bg-zinc-900 py-4 pl-12 pr-4 text-lg outline-none ring-1 ring-zinc-800 placeholder:text-zinc-600 focus:ring-emerald-500/60" />
        </div>
        <div className="mt-4 flex gap-2">
          {([["all", "All"], ["up", "Likely up"], ["down", "Likely down"]] as const).map(([k, label]) => (
            <button key={k} onClick={() => setFilter(k)}
              className={`rounded-full px-4 py-2 text-sm font-medium ${filter === k ? "bg-zinc-100 text-zinc-900" : "bg-zinc-900 text-zinc-400 ring-1 ring-zinc-800"}`}>
              {label}
            </button>
          ))}
        </div>

        <ul className="mt-4 divide-y divide-zinc-900">
          {shown.map((s) => (
            <li key={s.symbol}>
              <button onClick={() => setSelected(s)}
                className="flex w-full items-center gap-4 py-4 text-left">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">{s.symbol}</div>
                  <div className="truncate text-sm text-zinc-500">{s.name} · {inr(s.price)}</div>
                </div>
                <Sparkline values={s.sparkline} />
                <div className="w-20 text-right">
                  <div className={`text-xl font-bold ${s.prob_up >= 52 ? "text-emerald-400" : s.prob_up <= 48 ? "text-red-400" : "text-zinc-300"}`}>
                    {s.prob_up.toFixed(0)}%
                  </div>
                  <div className="text-xs text-zinc-500">chance up</div>
                </div>
              </button>
            </li>
          ))}
          {shown.length === 0 && (
            <li className="py-10 text-center text-zinc-500">No stock matches that search.</li>
          )}
        </ul>
      </section>

      <footer className="mt-16 pb-16">
        <p className="text-center text-zinc-500">
          {accuracy != null && (
            <>In backtests the model was right {accuracy.toFixed(1)}% of the time — a small edge, not magic. </>
          )}
          Not financial advice.
        </p>
        <details className="mx-auto mt-8 max-w-2xl rounded-2xl bg-zinc-900 p-5 ring-1 ring-zinc-800">
          <summary className="cursor-pointer font-medium text-zinc-300">Advanced details</summary>
          <div className="mt-4 space-y-3 text-sm leading-relaxed text-zinc-400">
            <p>
              Model {data.model.version ?? ""}: logistic regression trained on{" "}
              {data.model.trained_on_rows?.toLocaleString("en-IN")} stock-days,
              watching {data.model.feature_count} chart signals (candlestick
              patterns, trend, momentum, volume, strength vs NIFTY). It scores
              its own predictions every day and retrains.
            </p>
            {data.model.live && data.model.live.scored > 0 && (
              <p>
                Live track record so far: right {data.model.live.overall_pct}% of{" "}
                {data.model.live.scored} predictions.
              </p>
            )}
            {data.model.top_weights && (
              <p>
                Signals it leans on most:{" "}
                {data.model.top_weights.slice(0, 6).map((w) => w.feature).join(", ")}.
              </p>
            )}
            <p>{data.disclaimer}</p>
            <p>Built by Devesh Mulani. Data: Yahoo Finance (may be delayed).</p>
          </div>
        </details>
      </footer>

      {selected && <Detail stock={selected} onClose={() => setSelected(null)} />}
    </Shell>
  );
}
