import { useEffect, useMemo, useState } from "react";
import { Search, X } from "lucide-react";

/* Stock Pulse v5 — minimalist, plain words, big numbers.
   The big number is the EXPECTED % PRICE CHANGE for today (or the next
   trading day), with a clear Good to buy / Sell-avoid / Wait badge.
   Chance-up is secondary. Technical detail lives behind
   "Advanced details", closed by default. */

type Candle = { d: string; o: number; h: number; l: number; c: number };

type Stock = {
  symbol: string;
  name: string;
  price: number;
  prev_close?: number;
  day_change_pct: number;
  already_moved_pct?: number | null;
  expected_change_pct?: number;
  expected_price?: number;
  expected_range_pct?: number;
  expected_low_price?: number;
  expected_high_price?: number;
  typical_move_pct?: number | null;
  action?: "BUY" | "SELL" | "WAIT";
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
  today_label?: string;
  prediction_for?: string;
  prediction_day_label?: string;
  based_on_close?: string;
  prices_as_of?: string | null;
  disclaimer?: string;
  paper?: Paper;
  model: {
    version?: string;
    feature_count?: number;
    trained_on_rows?: number;
    top_weights?: { feature: string; weight: number }[];
    walk_forward?: { accuracy_pct: number; always_up_base_rate_pct?: number };
    expected_change?: {
      mae_pct: number;
      naive_mae_pct?: number;
      correlation?: number;
      rule?: string;
    };
    expected_range?: {
      method?: string;
      mae_pct: number;
      naive_mae_pct?: number;
      correlation?: number;
      band_close_coverage_pct?: number;
    };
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
const signedPct = (n: number | null | undefined, digits = 1) =>
  n == null ? "—" : `${n >= 0 ? "+" : ""}${n.toFixed(digits)}%`;

/* Expected change is small by nature (usually ±0.1%), so ALWAYS show
   2 decimals — at 1 decimal every stock reads "+0.1%" and they look
   identical when they are not (+0.13% vs +0.11% vs -0.02%). */
const expectedPct = (n: number | null | undefined) =>
  n == null ? "—" : `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;

/* "How much will it move today?" — the expected high-low range, which
   is genuinely predictable (about 1-3% for big stocks), unlike the
   exact closing %. */
function RangeLine({ stock: s, dayLabel }: { stock: Stock; dayLabel: string }) {
  if (s.expected_range_pct == null) return null;
  return (
    <p className="mt-3 text-[15px] leading-relaxed text-zinc-300">
      Usually moves about{" "}
      <span className="font-semibold text-zinc-100">
        {s.expected_range_pct.toFixed(1)}%
      </span>{" "}
      in a day (high to low)
      {s.expected_low_price != null && s.expected_high_price != null && (
        <>
          {" "}— {dayLabel === "today" ? "today" : "that day"} likely
          between {inr(s.expected_low_price)} and {inr(s.expected_high_price)}
        </>
      )}
      .
    </p>
  );
}

/* Simple band visual: low ---- expected ---- high, with now marker. */
function RangeBand({ stock: s }: { stock: Stock }) {
  const lo = s.expected_low_price, hi = s.expected_high_price;
  const exp = s.expected_price;
  if (lo == null || hi == null || exp == null || hi <= lo) return null;
  const pad = (hi - lo) * 0.15;
  const min = Math.min(lo, s.price) - pad;
  const max = Math.max(hi, s.price) + pad;
  const pos = (v: number) => `${((v - min) / (max - min)) * 100}%`;
  return (
    <div className="mt-5">
      <div className="relative h-3 rounded-full bg-zinc-800">
        <div className="absolute h-full rounded-full bg-sky-500/40"
          style={{ left: pos(lo), width: `calc(${pos(hi)} - ${pos(lo)})` }} />
        <div className="absolute top-1/2 h-5 w-1 -translate-x-1/2 -translate-y-1/2 rounded bg-zinc-100"
          style={{ left: pos(exp) }} title="Expected price" />
        <div className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-zinc-950 bg-amber-400"
          style={{ left: pos(s.price) }} title="Price now" />
      </div>
      <div className="mt-2 flex justify-between text-sm text-zinc-500">
        <span>Low {inr(lo)}</span>
        <span className="text-zinc-300">Expected {inr(exp)}</span>
        <span>High {inr(hi)}</span>
      </div>
      <p className="mt-1 text-sm text-zinc-500">
        <span className="text-amber-400">●</span> price now ({inr(s.price)})
      </p>
    </div>
  );
}

type Action = "BUY" | "SELL" | "WAIT";
const actionOf = (s: Stock): Action =>
  s.action ??
  (s.prob_up >= 53 ? "BUY" : s.prob_up <= 47 ? "SELL" : "WAIT");

const ACTION_LABEL: Record<Action, string> = {
  BUY: "Good to buy",
  SELL: "Sell / avoid",
  WAIT: "Wait",
};

function ActionBadge({ action }: { action: Action }) {
  const cls =
    action === "BUY"
      ? "bg-emerald-500/15 text-emerald-300"
      : action === "SELL"
        ? "bg-red-500/15 text-red-300"
        : "bg-zinc-800 text-zinc-400";
  return (
    <span className={`inline-block rounded-full px-3 py-1 text-sm font-semibold ${cls}`}>
      {ACTION_LABEL[action]}
    </span>
  );
}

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

function ActionCard({ stock: s, dayLabel, onSelect }: {
  stock: Stock; dayLabel: string; onSelect: (s: Stock) => void;
}) {
  const action = actionOf(s);
  const exp = s.expected_change_pct ?? 0;
  return (
    <button onClick={() => onSelect(s)}
      className={`rounded-3xl bg-zinc-900 p-6 text-left ring-1 ring-zinc-800 transition ${action === "BUY" ? "hover:ring-emerald-500/50" : "hover:ring-red-500/50"}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-xl font-bold">{s.symbol}</div>
          <div className="text-sm text-zinc-500">{s.name}</div>
        </div>
        <ActionBadge action={action} />
      </div>
      <div className={`mt-5 text-5xl font-bold ${exp >= 0 ? "text-emerald-400" : "text-red-400"}`}>
        {expectedPct(s.expected_change_pct)}
      </div>
      <div className="mt-1 text-sm text-zinc-500">
        expected change {dayLabel}
        {s.prev_close != null && s.expected_price != null && (
          <> · {inr(s.prev_close)} → about {inr(s.expected_price)}</>
        )}
      </div>
      <RangeLine stock={s} dayLabel={dayLabel} />
      <p className="mt-3 text-[15px] leading-relaxed text-zinc-400">
        {s.plain_reason ?? "A mix of chart signals."}
      </p>
      <p className="mt-3 text-sm text-zinc-500">
        {s.prob_up.toFixed(0)}% chance up · now {inr(s.price)}
        {s.already_moved_pct != null && (
          <span className={s.already_moved_pct >= 0 ? "text-emerald-400" : "text-red-400"}>
            {" "}· already {signedPct(s.already_moved_pct, 2)} today
          </span>
        )}
      </p>
    </button>
  );
}

function Detail({ stock: s, dayLabel, onClose }: {
  stock: Stock; dayLabel: string; onClose: () => void;
}) {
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
            <p className="text-zinc-500">{s.name} · now {inr(s.price)}
              {s.already_moved_pct != null && (
                <span className={s.already_moved_pct >= 0 ? "text-emerald-400" : "text-red-400"}>
                  {" "}({signedPct(s.already_moved_pct, 2)} already today)
                </span>
              )}
            </p>
          </div>
          <button onClick={onClose} aria-label="Close"
            className="rounded-full bg-zinc-800 p-2 text-zinc-300 hover:bg-zinc-700">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-8">
          <ActionBadge action={actionOf(s)} />
          <div className="mt-4 flex items-end justify-between">
            <div>
              <div className={`text-6xl font-bold ${(s.expected_change_pct ?? 0) >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                {expectedPct(s.expected_change_pct)}
              </div>
              <div className="mt-1 text-zinc-500">
                expected change {dayLabel}
                {s.prev_close != null && s.expected_price != null && (
                  <> — {inr(s.prev_close)} yesterday → about {inr(s.expected_price)} at close</>
                )}
              </div>
            </div>
            <div className="text-right">
              <div className="text-2xl font-semibold">{s.prob_up.toFixed(0)}%</div>
              <div className="text-sm text-zinc-500">chance it goes up</div>
            </div>
          </div>
          <div className="mt-4"><ChanceBar prob={s.prob_up} /></div>
          {s.already_moved_pct != null && (
            <p className="mt-3 text-zinc-400">
              Already {signedPct(s.already_moved_pct, 2)} today. The expected
              change above is the morning view for the full day, compared
              with yesterday's close.
            </p>
          )}
        </div>
        <RangeLine stock={s} dayLabel={dayLabel} />
        <RangeBand stock={s} />
        <p className="mt-4 text-lg leading-relaxed text-zinc-200">
          {s.plain_reason ?? "A mix of chart signals."}
        </p>
        {s.typical_move_pct != null && (
          <p className="mt-2 text-zinc-400">
            On a normal day its price changes by about{" "}
            {s.typical_move_pct.toFixed(1)}% (average of the last 60 days).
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
  const [filter, setFilter] = useState<"all" | "buy" | "sell" | "wait">("all");
  const [selected, setSelected] = useState<Stock | null>(null);

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}data/market.json`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(setData)
      .catch(() => setError("Could not load today's data. Please refresh in a bit."));
  }, []);

  const stocks = useMemo(
    () => [...(data?.stocks ?? [])].sort(
      (a, b) => (b.expected_change_pct ?? 0) - (a.expected_change_pct ?? 0)),
    [data]);
  const buyList = stocks.filter((s) => actionOf(s) === "BUY").slice(0, 5);
  const sellList = stocks.filter((s) => actionOf(s) === "SELL").slice(-5).reverse();
  const shown = stocks.filter((s) => {
    if (filter !== "all" && actionOf(s) !== filter.toUpperCase()) return false;
    const q = query.trim().toLowerCase();
    return !q || s.symbol.toLowerCase().includes(q) || s.name.toLowerCase().includes(q);
  });

  if (error) return <Shell><p className="py-24 text-center text-zinc-300">{error}</p></Shell>;
  if (!data) return <Shell><p className="py-24 text-center text-zinc-400">Loading today's stocks…</p></Shell>;

  const paper = data.paper;
  const accuracy = data.model.walk_forward?.accuracy_pct;
  const mae = data.model.expected_change?.mae_pct;
  const dayLabel = data.prediction_day_label ?? "today";
  const dayTitle = dayLabel === "today" ? "today" : "next trading day";

  return (
    <Shell>
      <header className="pb-10 pt-12 text-center">
        <h1 className="text-5xl font-bold tracking-tight">Stock Pulse</h1>
        <p className="mx-auto mt-4 max-w-xl text-lg text-zinc-400">
          Which stocks look good to buy or sell {dayTitle} — and how much
          their price is expected to change, in %.
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3 text-sm text-zinc-500">
          <span className={`rounded-full px-3 py-1 font-medium ${marketOpenNow() ? "bg-emerald-500/15 text-emerald-300" : "bg-zinc-800 text-zinc-400"}`}>
            {marketOpenNow() ? "● Market open" : "○ Market closed"}
          </span>
          <span>{data.today_label ?? ""}</span>
          <span>Updated {data.generated_at}</span>
        </div>
        <p className="mt-3 text-sm text-zinc-600">
          Prices refresh every 30 minutes in market hours. The expected
          change is the morning view, based on yesterday's close.
        </p>
        <p className="mx-auto mt-4 max-w-xl rounded-2xl bg-zinc-900 px-5 py-3 text-[15px] leading-relaxed text-zinc-300 ring-1 ring-zinc-800">
          Nobody can know the exact % a stock will change today. The model
          gives its best estimate (small, like +0.13%) and the usual range
          it moves in a day. Big stocks normally move 1–3% a day.
        </p>
      </header>

      <section>
        <h2 className="text-2xl font-semibold">Good to buy {dayTitle}</h2>
        <p className="mt-1 text-zinc-500">
          Expected to rise the most {dayTitle}. Tap a stock to see more.
        </p>
        {buyList.length > 0 ? (
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {buyList.map((s) => (
              <ActionCard key={s.symbol} stock={s} dayLabel={dayLabel} onSelect={setSelected} />
            ))}
          </div>
        ) : (
          <p className="mt-6 rounded-3xl bg-zinc-900 p-6 text-zinc-300 ring-1 ring-zinc-800">
            No strong buy signals {dayTitle} — waiting is fine.
          </p>
        )}
      </section>

      <section className="mt-14">
        <h2 className="text-2xl font-semibold">Better to sell / avoid {dayTitle}</h2>
        <p className="mt-1 text-zinc-500">
          Expected to fall, or stay flat while others rise. If you hold
          these, consider selling; if not, avoid buying {dayTitle}.
        </p>
        {sellList.length > 0 ? (
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {sellList.map((s) => (
              <ActionCard key={s.symbol} stock={s} dayLabel={dayLabel} onSelect={setSelected} />
            ))}
          </div>
        ) : (
          <p className="mt-6 rounded-3xl bg-zinc-900 p-6 text-zinc-300 ring-1 ring-zinc-800">
            No strong sell signals {dayTitle}.
          </p>
        )}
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
          {([["all", "All"], ["buy", "Good to buy"], ["sell", "Sell / avoid"], ["wait", "Wait"]] as const).map(([k, label]) => (
            <button key={k} onClick={() => setFilter(k)}
              className={`rounded-full px-4 py-2 text-sm font-medium ${filter === k ? "bg-zinc-100 text-zinc-900" : "bg-zinc-900 text-zinc-400 ring-1 ring-zinc-800"}`}>
              {label}
            </button>
          ))}
        </div>

        <div className="mt-6 flex items-center gap-4 px-1 text-xs uppercase tracking-wide text-zinc-600">
          <div className="min-w-0 flex-1">Stock</div>
          <div className="hidden w-16 sm:block" />
          <div className="w-24 text-right">Expected {dayTitle}</div>
          <div className="hidden w-24 text-right md:block">Usual daily move</div>
          <div className="hidden w-20 text-right sm:block">Already today</div>
          <div className="w-28 text-right">Action</div>
        </div>
        <ul className="divide-y divide-zinc-900">
          {shown.map((s) => (
            <li key={s.symbol}>
              <button onClick={() => setSelected(s)}
                className="flex w-full items-center gap-4 py-4 text-left">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">{s.symbol}</div>
                  <div className="truncate text-sm text-zinc-500">{s.name} · {inr(s.price)}</div>
                </div>
                <span className="hidden sm:block"><Sparkline values={s.sparkline} /></span>
                <div className="w-24 text-right">
                  <div className={`text-xl font-bold ${(s.expected_change_pct ?? 0) >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                    {expectedPct(s.expected_change_pct)}
                  </div>
                  <div className="text-xs text-zinc-500">{s.prob_up.toFixed(0)}% chance up</div>
                </div>
                <div className="hidden w-24 text-right font-medium text-zinc-300 md:block">
                  {s.expected_range_pct == null ? "—" : `${s.expected_range_pct.toFixed(1)}%`}
                </div>
                <div className={`hidden w-20 text-right font-medium sm:block ${s.already_moved_pct == null ? "text-zinc-600" : s.already_moved_pct >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                  {s.already_moved_pct == null ? "—" : signedPct(s.already_moved_pct, 2)}
                </div>
                <div className="w-28 text-right">
                  <ActionBadge action={actionOf(s)} />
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
        <p className="mx-auto max-w-2xl text-center leading-relaxed text-zinc-500">
          Expected changes are estimates, not promises
          {mae != null && <> — in backtests they were usually off by about ±{mae.toFixed(1)}%</>}
          {accuracy != null && <>, and the up/down call was right {accuracy.toFixed(1)}% of the time</>}.
          A small edge, not magic. Not financial advice.
        </p>
        <details className="mx-auto mt-8 max-w-2xl rounded-2xl bg-zinc-900 p-5 ring-1 ring-zinc-800">
          <summary className="cursor-pointer font-medium text-zinc-300">Advanced details</summary>
          <div className="mt-4 space-y-3 text-sm leading-relaxed text-zinc-400">
            <p>
              Model {data.model.version ?? ""}: logistic regression (chance
              up) + ridge regression (expected % change) trained on{" "}
              {data.model.trained_on_rows?.toLocaleString("en-IN")} stock-days,
              watching {data.model.feature_count} chart signals (candlestick
              patterns, trend, momentum, volume, strength vs NIFTY). It scores
              its own predictions every day and retrains. Expected changes
              look small because they are honest: even the model's favourite
              stock is usually only expected to move about +0.1% more than
              an average day.
            </p>
            {data.model.expected_change?.rule && (
              <p>Buy / sell rule: {data.model.expected_change.rule}</p>
            )}
            {mae != null && (
              <p>
                Expected-change backtest (last year, unseen): average miss
                ±{mae.toFixed(2)}%
                {data.model.expected_change?.naive_mae_pct != null && (
                  <> vs ±{data.model.expected_change.naive_mae_pct.toFixed(2)}%
                  for always predicting 0%</>
                )}.
              </p>
            )}
            {data.model.expected_range && (
              <p>
                Expected-range backtest (last year, unseen): the predicted
                daily high-low range was off by ±
                {data.model.expected_range.mae_pct.toFixed(2)}% on average
                {data.model.expected_range.naive_mae_pct != null && (
                  <> vs ±{data.model.expected_range.naive_mae_pct.toFixed(2)}%
                  for always guessing the average range</>
                )}
                {data.model.expected_range.band_close_coverage_pct != null && (
                  <>. The closing price landed inside the shown band{" "}
                  {data.model.expected_range.band_close_coverage_pct.toFixed(0)}%
                  of days</>
                )}.
              </p>
            )}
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

      {selected && (
        <Detail stock={selected} dayLabel={dayLabel} onClose={() => setSelected(null)} />
      )}
    </Shell>
  );
}
