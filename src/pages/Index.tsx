import { useEffect, useMemo, useRef, useState } from "react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Brain,
  Database,
  Layers,
  LayoutGrid,
  Scale,
  Search,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
  Zap,
} from "lucide-react";

/* ------------------------------------------------------------------ types */
type Candle = { d: string; o: number; h: number; l: number; c: number };

type Stock = {
  symbol: string;
  name: string;
  price: number;
  day_change_pct: number;
  prob_up: number;
  prob_down?: number;
  signal: "Bullish" | "Neutral" | "Bearish" | string;
  expected_move_pct: number;
  returns: { "1w": number | null; "1m": number | null; "3m": number | null; "1y": number | null };
  rsi: number;
  trend: { above_sma50: boolean; above_sma200: boolean };
  sparkline: number[];
  top_reasons: string[];
  /* v2 additions — all optional so v1 data still renders */
  patterns?: string[];
  pattern_score?: number | null;
  candles?: Candle[];
  sma20?: (number | null)[];
  sma50?: (number | null)[];
  indicators?: {
    stoch_k?: number | null;
    adx?: number | null;
    mfi?: number | null;
    williams_r?: number | null;
    cci?: number | null;
  };
};

type ValidationBlock = { accuracy_pct?: number; auc?: number; [k: string]: unknown };

type Market = {
  generated_at: string;
  prediction_for: string;
  data_through: string;
  disclaimer: string;
  model: {
    version?: string;
    type: string;
    feature_count?: number;
    features?: string[];
    feature_groups?: Record<string, string[]>;
    top_weights?: { feature: string; weight: number }[];
    validation?: { v1?: ValidationBlock; v2?: ValidationBlock; shipped?: string };
    trained_on_rows: number;
    train_date_range: string;
    self_learning: string;
    walk_forward: {
      accuracy_pct: number;
      test_stock_days: number;
      always_up_base_rate_pct: number;
      note: string;
    };
    live: {
      scored: number;
      overall_pct: number | null;
      last_30d_pct: number | null;
      last_90d_pct: number | null;
    };
  };
  stocks: Stock[];
};

type Filter = "all" | "bullish" | "bearish" | "pattern" | "movers";

/* ---------------------------------------------------------------- helpers */
const inr = (n: number) =>
  "₹" + n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const pct = (n: number | null | undefined) =>
  n === null || n === undefined || Number.isNaN(n)
    ? "—"
    : `${n > 0 ? "+" : ""}${n.toFixed(1)}%`;
const color = (n: number | null | undefined) =>
  n === null || n === undefined
    ? "text-slate-400"
    : n > 0
      ? "text-emerald-400"
      : n < 0
        ? "text-rose-400"
        : "text-slate-300";
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Plain-English one-liners for common chart patterns (tooltip text). */
const PATTERN_INFO: [string, string][] = [
  ["golden cross", "50-day average crossed above the 200-day average — a classic long-term uptrend signal."],
  ["death cross", "50-day average crossed below the 200-day average — a classic long-term downtrend warning."],
  ["bullish engulfing", "A strong green candle fully swallowed yesterday's red one — buyers took control."],
  ["bearish engulfing", "A strong red candle fully swallowed yesterday's green one — sellers took control."],
  ["morning star", "Three-candle bottoming pattern — selling is exhausting, buyers stepping in."],
  ["evening star", "Three-candle topping pattern — buying is exhausting, sellers stepping in."],
  ["three white soldiers", "Three strong green candles in a row — steady, confident buying."],
  ["three black crows", "Three strong red candles in a row — steady, confident selling."],
  ["hammer", "Long lower wick after a fall — buyers rejected lower prices; possible bounce."],
  ["shooting star", "Long upper wick after a rise — sellers rejected higher prices; possible pullback."],
  ["doji", "Open ≈ close — buyers and sellers are deadlocked; a turn may be near."],
  ["double bottom", "Price bounced twice off the same low — that level is acting as strong support."],
  ["double top", "Price was rejected twice at the same high — that level is acting as strong resistance."],
  ["higher highs", "Each rally peaks higher than the last — an uptrend structure."],
  ["higher lows", "Each dip stops higher than the last — buyers are defending higher levels."],
  ["lower lows", "Each dip goes deeper than the last — a downtrend structure."],
  ["lower highs", "Each rally peaks lower than the last — sellers keep capping the price."],
  ["breakout", "Price pushed through a level it couldn't cross before — momentum may follow."],
  ["breakdown", "Price fell through a level that used to hold it up — weakness may follow."],
  ["52-week high", "Trading at its highest price of the past year — strong momentum, no overhead supply."],
  ["52-week low", "Trading at its lowest price of the past year — weak momentum, deep drawdown."],
  ["oversold", "Momentum gauges say it has fallen unusually fast — bounces get more likely."],
  ["overbought", "Momentum gauges say it has risen unusually fast — pullbacks get more likely."],
  ["bullish divergence", "Price made a new low but momentum didn't — selling pressure is fading."],
  ["bearish divergence", "Price made a new high but momentum didn't — buying pressure is fading."],
  ["gap up", "Opened well above yesterday's close — strong overnight demand."],
  ["gap down", "Opened well below yesterday's close — strong overnight selling."],
  ["volume spike", "Trading volume jumped far above normal — big players are active here."],
  ["uptrend", "Price is trending upward over recent weeks."],
  ["downtrend", "Price is trending downward over recent weeks."],
  ["support", "Price is sitting near a level where buyers have stepped in before."],
  ["resistance", "Price is sitting near a level where sellers have stepped in before."],
  ["squeeze", "Volatility has compressed to a tight range — a bigger move often follows."],
  ["inside bar", "Today's range fits inside yesterday's — a pause before the next move."],
  ["marubozu", "A full-bodied candle with almost no wicks — one side dominated the day."],
  ["spinning top", "Small body, long wicks — indecision between buyers and sellers."],
  ["pin bar", "Long wick rejecting a price level — a possible reversal sign."],
  ["bounce", "Price is rebounding after a sharp fall."],
  ["pullback", "Price is dipping after a strong rise — normal profit-booking territory."],
];

function patternInfo(p: string): string {
  const key = p.toLowerCase();
  for (const [k, v] of PATTERN_INFO) if (key.includes(k)) return v;
  return "A chart pattern the model detected in recent price action. Patterns are clues, not guarantees.";
}

const isBullishPattern = (p: string) =>
  /(bullish|golden|hammer|morning|breakout|higher|double bottom|oversold|bounce|gap up|white soldiers|52-week high|uptrend)/i.test(p);
const isBearishPattern = (p: string) =>
  /(bearish|death|shooting|evening|breakdown|lower|double top|overbought|gap down|black crows|52-week low|downtrend|pullback)/i.test(p);

/** NSE regular session: Mon–Fri 9:15–15:30 IST (holidays not accounted). */
function marketStatus(now = new Date()): { open: boolean; label: string; ist: string } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const weekday = get("weekday");
  const mins = parseInt(get("hour"), 10) * 60 + parseInt(get("minute"), 10);
  const ist = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(now);
  const weekdayOpen = !["Sat", "Sun"].includes(weekday);
  if (weekdayOpen && mins >= 9 * 60 + 15 && mins < 15 * 60 + 30)
    return { open: true, label: "NSE open now", ist };
  if (weekdayOpen && mins < 9 * 60 + 15)
    return { open: false, label: "NSE opens 9:15 AM IST today", ist };
  return { open: false, label: "NSE closed · opens 9:15 AM IST next trading day", ist };
}

/** Candles for the chart: real v2 candles, else derived from the sparkline. */
function getCandles(s: Stock): Candle[] {
  if (s.candles && s.candles.length > 1) return s.candles.slice(-60);
  const closes = (s.sparkline ?? []).slice(-60);
  return closes.map((c, i) => {
    const o = i === 0 ? c : closes[i - 1];
    return { d: `Day ${i + 1}`, o, h: Math.max(o, c), l: Math.min(o, c), c };
  });
}

function smaSeries(values: number[], period: number): (number | null)[] {
  return values.map((_, i) => {
    if (i < period - 1) return null;
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += values[j];
    return sum / period;
  });
}

/* ------------------------------------------------------------- components */
function Counter({
  value,
  decimals = 0,
  suffix = "",
}: {
  value: number;
  decimals?: number;
  suffix?: string;
}) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    let raf = 0;
    const start = performance.now();
    const dur = 1100;
    const tick = (t: number) => {
      const p = clamp((t - start) / dur, 0, 1);
      setShown(value * (1 - Math.pow(1 - p, 3)));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return (
    <span>
      {shown.toLocaleString("en-IN", {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      })}
      {suffix}
    </span>
  );
}

function ProbBar({ up, big = false }: { up: number; big?: boolean }) {
  const [w, setW] = useState(0);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setW(clamp(up, 0, 100)));
    return () => cancelAnimationFrame(raf);
  }, [up]);
  return (
    <div>
      <div
        className={`flex w-full overflow-hidden rounded-full bg-rose-500/60 ${big ? "h-3.5" : "h-2.5"}`}
      >
        <div
          className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-emerald-300 transition-[width] duration-700 ease-out"
          style={{ width: `${w}%` }}
        />
      </div>
      <div className="mt-1 flex justify-between text-xs">
        <span className="font-semibold text-emerald-400">▲ {up.toFixed(1)}% up</span>
        <span className="font-semibold text-rose-400">{(100 - up).toFixed(1)}% down ▼</span>
      </div>
    </div>
  );
}

function Spark({ data, up }: { data: number[]; up: boolean }) {
  if (!data || data.length < 2) return null;
  const w = 96;
  const h = 32;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const pts = data
    .map(
      (v, i) =>
        `${(i / (data.length - 1)) * w},${h - ((v - min) / (max - min || 1)) * (h - 4) - 2}`,
    )
    .join(" ");
  return (
    <svg width={w} height={h} className="shrink-0" aria-hidden>
      <polyline
        points={pts}
        fill="none"
        strokeWidth="1.8"
        stroke={up ? "#34d399" : "#fb7185"}
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SignalBadge({ s }: { s: string }) {
  const cls =
    s === "Bullish"
      ? "bg-emerald-500/15 text-emerald-300 ring-emerald-400/30"
      : s === "Bearish"
        ? "bg-rose-500/15 text-rose-300 ring-rose-400/30"
        : "bg-slate-500/20 text-slate-300 ring-slate-400/20";
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${cls}`}>{s}</span>
  );
}

function PatternBadges({ patterns, explain = false }: { patterns?: string[]; explain?: boolean }) {
  if (!patterns || patterns.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {patterns.map((p) => {
        const cls = isBullishPattern(p)
          ? "bg-emerald-500/12 text-emerald-300 ring-emerald-400/30"
          : isBearishPattern(p)
            ? "bg-rose-500/12 text-rose-300 ring-rose-400/30"
            : "bg-sky-500/12 text-sky-300 ring-sky-400/30";
        return explain ? (
          <div
            key={p}
            title={patternInfo(p)}
            className={`rounded-xl px-2.5 py-1.5 text-xs ring-1 ${cls}`}
          >
            <span className="font-semibold">{p}</span>
            <span className="mt-0.5 block font-normal opacity-80">{patternInfo(p)}</span>
          </div>
        ) : (
          <span
            key={p}
            title={patternInfo(p)}
            className={`cursor-help rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${cls}`}
          >
            {p}
          </span>
        );
      })}
    </div>
  );
}

/** Semicircle probability gauge with animated arc + needle. */
function Gauge({ up }: { up: number }) {
  const [shown, setShown] = useState(50);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setShown(clamp(up, 0, 100)));
    return () => cancelAnimationFrame(raf);
  }, [up]);
  const r = 80;
  const arc = Math.PI * r;
  const angle = -90 + (shown / 100) * 180;
  const col = shown >= 50 ? "#34d399" : "#fb7185";
  return (
    <div className="relative mx-auto w-full max-w-[220px]">
      <svg viewBox="0 0 200 118" className="w-full" role="img" aria-label={`${up.toFixed(1)}% chance up`}>
        <path
          d={`M 20 100 A ${r} ${r} 0 0 1 180 100`}
          fill="none"
          stroke="#1e293b"
          strokeWidth="14"
          strokeLinecap="round"
        />
        <path
          d={`M 20 100 A ${r} ${r} 0 0 1 180 100`}
          fill="none"
          stroke={col}
          strokeWidth="14"
          strokeLinecap="round"
          strokeDasharray={arc}
          strokeDashoffset={arc * (1 - shown / 100)}
          style={{ transition: "stroke-dashoffset 0.9s ease, stroke 0.4s ease" }}
        />
        <g
          style={{
            transform: `rotate(${angle}deg)`,
            transformOrigin: "100px 100px",
            transition: "transform 0.9s ease",
          }}
        >
          <line x1="100" y1="100" x2="100" y2="42" stroke="#e2e8f0" strokeWidth="2.5" strokeLinecap="round" />
        </g>
        <circle cx="100" cy="100" r="5" fill="#e2e8f0" />
        <text x="18" y="116" fill="#64748b" fontSize="10">0%</text>
        <text x="92" y="14" fill="#64748b" fontSize="10">50%</text>
        <text x="164" y="116" fill="#64748b" fontSize="10">100%</text>
      </svg>
      <div className="absolute inset-x-0 bottom-0 text-center">
        <div className="text-2xl font-extrabold" style={{ color: col }}>
          {up.toFixed(1)}%
        </div>
        <div className="text-[11px] uppercase tracking-wide text-slate-400">chance up</div>
      </div>
    </div>
  );
}

/** Pattern-score meter, -100 (bearish patterns) … +100 (bullish patterns). */
function PatternMeter({ score }: { score: number | null | undefined }) {
  if (score === null || score === undefined) return null;
  const pos = ((clamp(score, -100, 100) + 100) / 200) * 100;
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-xs">
        <span className="font-semibold text-slate-300">Pattern score</span>
        <span className={score >= 0 ? "font-bold text-emerald-400" : "font-bold text-rose-400"}>
          {score > 0 ? "+" : ""}
          {Math.round(score)}
        </span>
      </div>
      <div className="relative h-2.5 rounded-full bg-gradient-to-r from-rose-500/70 via-slate-600 to-emerald-500/70">
        <div
          className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-slate-950 bg-white shadow transition-[left] duration-700 ease-out"
          style={{ left: `${pos}%` }}
        />
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-slate-500">
        <span>−100 bearish patterns</span>
        <span>0</span>
        <span>+100 bullish patterns</span>
      </div>
    </div>
  );
}

/** Custom SVG candlestick chart with hover crosshair, tooltip and SMA overlays. */
function CandleChart({ stock }: { stock: Stock }) {
  const [show20, setShow20] = useState(true);
  const [show50, setShow50] = useState(true);
  const [hover, setHover] = useState<number | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  const candles = useMemo(() => getCandles(stock), [stock]);
  const closes = useMemo(() => candles.map((c) => c.c), [candles]);
  // Prefer published SMA arrays (aligned to candles); fall back to computing
  // from the 90-day sparkline so early values exist even in v1 data.
  const sma = (published: (number | null)[] | undefined, period: number) => {
    if (published && published.length >= candles.length)
      return published.slice(published.length - candles.length);
    const src = (stock.sparkline ?? []).length >= candles.length ? stock.sparkline : closes;
    const full = smaSeries(src, period);
    return full.slice(full.length - candles.length);
  };
  const sma20 = useMemo(() => sma(stock.sma20, 20), [stock, candles, closes]); // eslint-disable-line
  const sma50 = useMemo(() => sma(stock.sma50, 50), [stock, candles, closes]); // eslint-disable-line

  const W = 820;
  const H = 320;
  const padR = 58;
  const padT = 12;
  const padB = 26;
  const plotW = W - padR - 8;
  const plotH = H - padT - padB;

  const vals: number[] = [];
  candles.forEach((c) => vals.push(c.h, c.l));
  if (show20) sma20.forEach((v) => v !== null && vals.push(v));
  if (show50) sma50.forEach((v) => v !== null && vals.push(v));
  let min = Math.min(...vals);
  let max = Math.max(...vals);
  const pad = (max - min || 1) * 0.06;
  min -= pad;
  max += pad;
  const y = (v: number) => padT + (1 - (v - min) / (max - min)) * plotH;
  const slot = plotW / Math.max(candles.length, 1);
  const x = (i: number) => 8 + slot * (i + 0.5);
  const bodyW = Math.max(3, slot * 0.62);

  const linePath = (series: (number | null)[]) => {
    let d = "";
    let pen = false;
    series.forEach((v, i) => {
      if (v === null || v === undefined) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)} `;
      pen = true;
    });
    return d;
  };

  const onMove = (clientX: number) => {
    const el = wrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const px = ((clientX - rect.left) / rect.width) * W;
    const i = clamp(Math.floor((px - 8) / slot), 0, candles.length - 1);
    setHover(i);
  };

  const hc = hover !== null ? candles[hover] : null;
  const prevClose = hover !== null && hover > 0 ? candles[hover - 1].c : hc?.o ?? 0;
  const hChange = hc && prevClose ? ((hc.c - prevClose) / prevClose) * 100 : 0;
  const gridVals = [0, 0.25, 0.5, 0.75, 1].map((f) => min + f * (max - min));

  const toggleCls = (on: boolean, col: string) =>
    `rounded-full px-2.5 py-1 text-xs font-semibold ring-1 transition ${
      on ? `${col} text-slate-950 ring-transparent` : "bg-slate-800 text-slate-400 ring-slate-700 hover:text-slate-200"
    }`;

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-slate-300">
          Candles — last {candles.length} sessions
        </span>
        <span className="ml-auto flex gap-1.5">
          <button className={toggleCls(show20, "bg-sky-400")} onClick={() => setShow20(!show20)}>
            SMA 20
          </button>
          <button className={toggleCls(show50, "bg-amber-400")} onClick={() => setShow50(!show50)}>
            SMA 50
          </button>
        </span>
      </div>
      <div
        ref={wrapRef}
        className="relative touch-pan-y select-none"
        onMouseMove={(e) => onMove(e.clientX)}
        onMouseLeave={() => setHover(null)}
        onClick={(e) => onMove(e.clientX)}
      >
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${stock.symbol} candlestick chart`}>
          {gridVals.map((v, i) => (
            <g key={i}>
              <line x1={8} x2={8 + plotW} y1={y(v)} y2={y(v)} stroke="#1e293b" strokeDasharray="3 4" />
              <text x={12 + plotW} y={y(v) + 3} fill="#64748b" fontSize="11">
                {v.toLocaleString("en-IN", { maximumFractionDigits: 0 })}
              </text>
            </g>
          ))}
          {candles.map((c, i) => {
            const upDay = c.c >= c.o;
            const col = upDay ? "#34d399" : "#fb7185";
            const top = y(Math.max(c.o, c.c));
            const height = Math.max(1.5, Math.abs(y(c.o) - y(c.c)));
            return (
              <g key={i} opacity={hover === null || hover === i ? 1 : 0.55}>
                <line x1={x(i)} x2={x(i)} y1={y(c.h)} y2={y(c.l)} stroke={col} strokeWidth="1.2" />
                <rect x={x(i) - bodyW / 2} y={top} width={bodyW} height={height} fill={col} rx="1" />
              </g>
            );
          })}
          {show20 && <path d={linePath(sma20)} fill="none" stroke="#38bdf8" strokeWidth="1.8" />}
          {show50 && <path d={linePath(sma50)} fill="none" stroke="#fbbf24" strokeWidth="1.8" />}
          {hover !== null && (
            <line
              x1={x(hover)}
              x2={x(hover)}
              y1={padT}
              y2={padT + plotH}
              stroke="#94a3b8"
              strokeDasharray="4 4"
              strokeWidth="1"
            />
          )}
          {candles.length > 0 && (
            <>
              <text x={8} y={H - 6} fill="#64748b" fontSize="11">{candles[0].d}</text>
              <text x={8 + plotW} y={H - 6} fill="#64748b" fontSize="11" textAnchor="end">
                {candles[candles.length - 1].d}
              </text>
            </>
          )}
        </svg>
        {hc && hover !== null && (
          <div
            className="pointer-events-none absolute top-1 z-10 w-44 -translate-x-1/2 rounded-xl border border-slate-700 bg-slate-950/95 p-2.5 text-xs shadow-xl"
            style={{ left: `${clamp((x(hover) / W) * 100, 16, 84)}%` }}
          >
            <div className="mb-1 flex items-center justify-between font-bold text-slate-100">
              <span>{hc.d}</span>
              <span className={color(hChange)}>{pct(hChange)}</span>
            </div>
            {(
              [
                ["Open", hc.o],
                ["High", hc.h],
                ["Low", hc.l],
                ["Close", hc.c],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="flex justify-between text-slate-400">
                <span>{k}</span>
                <span className="font-medium text-slate-200">{inr(v)}</span>
              </div>
            ))}
            {show20 && sma20[hover] !== null && (
              <div className="flex justify-between text-sky-300">
                <span>SMA 20</span>
                <span>{inr(sma20[hover] as number)}</span>
              </div>
            )}
            {show50 && sma50[hover] !== null && (
              <div className="flex justify-between text-amber-300">
                <span>SMA 50</span>
                <span>{inr(sma50[hover] as number)}</span>
              </div>
            )}
          </div>
        )}
      </div>
      <p className="mt-1 text-[11px] text-slate-500">
        Hover or tap a candle for open / high / low / close.
        {!stock.candles?.length && " Candle bodies are derived from daily closes until v2 data publishes."}
      </p>
    </div>
  );
}

function IndicatorBars({ stock }: { stock: Stock }) {
  const ind = stock.indicators ?? {};
  const rows: { label: string; value: number | null | undefined; frac: number; hint: string }[] = [
    { label: "RSI (14)", value: stock.rsi, frac: clamp((stock.rsi ?? 50) / 100, 0, 1), hint: ">70 overbought · <30 oversold" },
    { label: "Stochastic %K", value: ind.stoch_k, frac: clamp((ind.stoch_k ?? 0) / 100, 0, 1), hint: ">80 overbought · <20 oversold" },
    { label: "ADX (trend strength)", value: ind.adx, frac: clamp((ind.adx ?? 0) / 60, 0, 1), hint: ">25 = strong trend" },
    { label: "MFI (money flow)", value: ind.mfi, frac: clamp((ind.mfi ?? 0) / 100, 0, 1), hint: ">80 overbought · <20 oversold" },
    { label: "Williams %R", value: ind.williams_r, frac: clamp(((ind.williams_r ?? -50) + 100) / 100, 0, 1), hint: "−20 overbought · −80 oversold" },
    { label: "CCI", value: ind.cci, frac: clamp(((ind.cci ?? 0) + 200) / 400, 0, 1), hint: ">+100 strong up · <−100 strong down" },
  ];
  return (
    <div className="grid grid-cols-2 gap-x-5 gap-y-3 sm:grid-cols-3">
      {rows.map((r) => {
        const missing = r.value === null || r.value === undefined;
        return (
          <div key={r.label} title={r.hint}>
            <div className="flex items-baseline justify-between text-xs">
              <span className="text-slate-400">{r.label}</span>
              <span className="font-bold text-slate-100">
                {missing ? "—" : (r.value as number).toFixed(r.label === "CCI" ? 0 : 1)}
              </span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-800">
              {!missing && (
                <div
                  className="h-full rounded-full bg-gradient-to-r from-sky-500 to-emerald-400 transition-[width] duration-700 ease-out"
                  style={{ width: `${r.frac * 100}%` }}
                />
              )}
            </div>
            <div className="mt-0.5 text-[10px] text-slate-500">{missing ? "publishes with v2 data" : r.hint}</div>
          </div>
        );
      })}
    </div>
  );
}

function ComparePanel({ stocks, initial }: { stocks: Stock[]; initial: Stock }) {
  const [aSym, setASym] = useState(initial.symbol);
  const [bSym, setBSym] = useState(
    () => stocks.find((s) => s.symbol !== initial.symbol)?.symbol ?? initial.symbol,
  );
  const a = stocks.find((s) => s.symbol === aSym) ?? stocks[0];
  const b = stocks.find((s) => s.symbol === bSym) ?? stocks[1] ?? stocks[0];

  const chart = useMemo(() => {
    if (!a || !b) return [];
    const n = Math.min(a.sparkline?.length ?? 0, b.sparkline?.length ?? 0);
    if (n < 2) return [];
    const a0 = a.sparkline[a.sparkline.length - n];
    const b0 = b.sparkline[b.sparkline.length - n];
    return Array.from({ length: n }, (_, i) => ({
      day: i + 1,
      [a.symbol]: (a.sparkline[a.sparkline.length - n + i] / a0) * 100,
      [b.symbol]: (b.sparkline[b.sparkline.length - n + i] / b0) * 100,
    }));
  }, [a, b]);

  if (!a || !b) return null;
  const selectCls =
    "w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2.5 text-sm font-semibold text-slate-100 outline-none focus:border-emerald-500";
  const rows: { label: string; va: string; vb: string; better?: "a" | "b" | null }[] = [
    {
      label: "Chance up tomorrow",
      va: `${a.prob_up.toFixed(1)}%`,
      vb: `${b.prob_up.toFixed(1)}%`,
      better: a.prob_up === b.prob_up ? null : a.prob_up > b.prob_up ? "a" : "b",
    },
    { label: "Signal", va: String(a.signal), vb: String(b.signal) },
    { label: "Price", va: inr(a.price), vb: inr(b.price) },
    { label: "Today", va: pct(a.day_change_pct), vb: pct(b.day_change_pct) },
    { label: "1 week", va: pct(a.returns["1w"]), vb: pct(b.returns["1w"]) },
    { label: "1 month", va: pct(a.returns["1m"]), vb: pct(b.returns["1m"]) },
    { label: "3 months", va: pct(a.returns["3m"]), vb: pct(b.returns["3m"]) },
    { label: "1 year", va: pct(a.returns["1y"]), vb: pct(b.returns["1y"]) },
    { label: "RSI", va: a.rsi?.toFixed(1) ?? "—", vb: b.rsi?.toFixed(1) ?? "—" },
    {
      label: "Pattern score",
      va: a.pattern_score === null || a.pattern_score === undefined ? "—" : `${a.pattern_score > 0 ? "+" : ""}${Math.round(a.pattern_score)}`,
      vb: b.pattern_score === null || b.pattern_score === undefined ? "—" : `${b.pattern_score > 0 ? "+" : ""}${Math.round(b.pattern_score)}`,
      better:
        a.pattern_score == null || b.pattern_score == null || a.pattern_score === b.pattern_score
          ? null
          : a.pattern_score > b.pattern_score
            ? "a"
            : "b",
    },
    {
      label: "Patterns detected",
      va: a.patterns?.length ? a.patterns.join(", ") : "None",
      vb: b.patterns?.length ? b.patterns.join(", ") : "None",
    },
  ];

  return (
    <div className="sp-fade-up">
      <div className="grid grid-cols-1 items-center gap-3 sm:grid-cols-[1fr_auto_1fr]">
        <select aria-label="First stock to compare" className={selectCls} value={aSym} onChange={(e) => setASym(e.target.value)}>
          {stocks.map((s) => (
            <option key={s.symbol} value={s.symbol}>
              {s.symbol} — {s.name}
            </option>
          ))}
        </select>
        <span className="hidden h-9 w-9 items-center justify-center rounded-full bg-slate-800 text-xs font-extrabold text-slate-300 sm:flex">
          VS
        </span>
        <select aria-label="Second stock to compare" className={selectCls} value={bSym} onChange={(e) => setBSym(e.target.value)}>
          {stocks.map((s) => (
            <option key={s.symbol} value={s.symbol}>
              {s.symbol} — {s.name}
            </option>
          ))}
        </select>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="overflow-hidden rounded-2xl border border-slate-800">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-900 text-left">
                <th className="px-3 py-2.5 text-xs uppercase tracking-wide text-slate-400">Metric</th>
                <th className="px-3 py-2.5 font-bold text-emerald-300">{a.symbol}</th>
                <th className="px-3 py-2.5 font-bold text-sky-300">{b.symbol}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label} className="border-t border-slate-800/70">
                  <td className="px-3 py-2 text-slate-400">{r.label}</td>
                  <td className={`px-3 py-2 ${r.better === "a" ? "font-extrabold text-emerald-300" : "text-slate-200"}`}>
                    {r.va}
                    {r.better === "a" && " ★"}
                  </td>
                  <td className={`px-3 py-2 ${r.better === "b" ? "font-extrabold text-sky-300" : "text-slate-200"}`}>
                    {r.vb}
                    {r.better === "b" && " ★"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div>
          <p className="mb-1 text-sm font-semibold text-slate-300">
            Price race — last 90 sessions, both rebased to 100
          </p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chart}>
                <CartesianGrid stroke="#1e293b" />
                <XAxis dataKey="day" tick={{ fill: "#64748b", fontSize: 11 }} />
                <YAxis domain={["auto", "auto"]} tick={{ fill: "#64748b", fontSize: 11 }} width={44} />
                <Tooltip
                  contentStyle={{ background: "#0f172a", border: "1px solid #334155", borderRadius: 12 }}
                  formatter={(v: number, name: string) => [v.toFixed(1), name]}
                  labelFormatter={(d) => `Session ${d} of 90`}
                />
                <Legend />
                <Line type="monotone" dataKey={a.symbol} stroke="#34d399" strokeWidth={2.2} dot={false} />
                <Line type="monotone" dataKey={b.symbol} stroke="#38bdf8" strokeWidth={2.2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <p className="text-[11px] text-slate-500">
            Rebased: 110 means +10% since the start of the window, whatever the share price.
          </p>
        </div>
      </div>
    </div>
  );
}

function ModelSection({ data }: { data: Market }) {
  const m = data.model;
  const weights = [...(m.top_weights ?? [])]
    .sort((x, y) => Math.abs(y.weight) - Math.abs(x.weight))
    .slice(0, 14);
  const maxW = Math.max(...weights.map((w) => Math.abs(w.weight)), 0.0001);
  const groups = Object.entries(m.feature_groups ?? {});
  const val = m.validation;
  const wf = m.walk_forward;

  const valBar = (label: string, block?: ValidationBlock, shipped?: boolean) => {
    if (!block || block.accuracy_pct === undefined) return null;
    return (
      <div className="rounded-2xl bg-slate-800/60 p-4">
        <div className="flex items-center justify-between">
          <span className="font-bold text-slate-100">{label}</span>
          {shipped && (
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold text-emerald-300 ring-1 ring-emerald-400/30">
              SHIPPED
            </span>
          )}
        </div>
        <div className="mt-2 flex items-end gap-2">
          <span className="text-3xl font-extrabold text-emerald-300">
            {block.accuracy_pct.toFixed(1)}%
          </span>
          <span className="pb-1 text-xs text-slate-400">walk-forward accuracy</span>
        </div>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-700">
          <div
            className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-300 transition-[width] duration-700"
            style={{ width: `${clamp(block.accuracy_pct, 0, 100)}%` }}
          />
        </div>
        {block.auc !== undefined && (
          <p className="mt-2 text-xs text-slate-400">
            AUC <b className="text-slate-200">{block.auc.toFixed(3)}</b> (0.5 = coin flip)
          </p>
        )}
      </div>
    );
  };

  return (
    <section className="sp-fade-up mt-8 rounded-3xl border border-slate-800 bg-slate-900/70 p-4 text-sm leading-relaxed text-slate-400 sm:p-6">
      <h2 className="mb-1 flex items-center gap-2 text-lg font-bold text-slate-100">
        <Brain className="h-5 w-5 text-emerald-400" /> What the model learned
      </h2>
      <p>{m.self_learning}</p>
      <p className="mt-2">
        Model: {m.type}
        {m.version ? ` (${m.version})` : ""}. Trained on{" "}
        {m.trained_on_rows.toLocaleString("en-IN")} stock-days ({m.train_date_range}). Backtest:{" "}
        {wf.note} Accuracy {wf.accuracy_pct}% over {wf.test_stock_days.toLocaleString("en-IN")}{" "}
        unseen stock-days, vs {wf.always_up_base_rate_pct}% for always guessing “up”. Daily stock
        direction is mostly noise — a small edge, honestly measured, beats a fake 90%.
      </p>

      {val && (val.v1 || val.v2) && (
        <div className="mt-5">
          <h3 className="mb-2 font-bold text-slate-200">v1 vs v2 — same honest test</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {valBar("Model v1", val.v1, val.shipped === "v1")}
            {valBar("Model v2", val.v2, val.shipped === "v2")}
          </div>
        </div>
      )}

      <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div>
          <h3 className="mb-2 flex items-center gap-1.5 font-bold text-slate-200">
            <Zap className="h-4 w-4 text-amber-400" /> Strongest signals right now
          </h3>
          {weights.length > 0 ? (
            <>
              <div className="space-y-1.5">
                {weights.map((w) => {
                  const frac = (Math.abs(w.weight) / maxW) * 50;
                  const pos = w.weight >= 0;
                  return (
                    <div key={w.feature} className="grid grid-cols-[110px_1fr_52px] items-center gap-2 text-xs">
                      <span className="truncate font-mono text-slate-300" title={w.feature}>
                        {w.feature}
                      </span>
                      <span className="relative h-3.5 rounded bg-slate-800">
                        <span className="absolute left-1/2 top-0 h-full w-px bg-slate-600" />
                        <span
                          className={`absolute top-0 h-full rounded transition-all duration-700 ${
                            pos ? "bg-emerald-400/80" : "bg-rose-400/80"
                          }`}
                          style={
                            pos
                              ? { left: "50%", width: `${frac}%` }
                              : { right: "50%", width: `${frac}%` }
                          }
                        />
                      </span>
                      <span className={`text-right font-mono ${pos ? "text-emerald-300" : "text-rose-300"}`}>
                        {pos ? "+" : ""}
                        {w.weight.toFixed(2)}
                      </span>
                    </div>
                  );
                })}
              </div>
              <p className="mt-2 text-[11px] text-slate-500">
                Green bars push the prediction up, red bars push it down. Longer = the model
                leans on that signal more.
              </p>
            </>
          ) : (
            <p className="rounded-2xl bg-slate-800/60 p-4 text-slate-400">
              Feature weights publish with the v2 model data — check back after the next daily
              retrain.
            </p>
          )}
        </div>
        <div>
          <h3 className="mb-2 flex items-center gap-1.5 font-bold text-slate-200">
            <Layers className="h-4 w-4 text-sky-400" /> Signals the model watches
            {m.feature_count ? ` (${m.feature_count})` : m.features ? ` (${m.features.length})` : ""}
          </h3>
          {groups.length > 0 ? (
            <div className="space-y-3">
              {groups.map(([group, names]) => (
                <div key={group}>
                  <div className="mb-1 text-xs font-bold uppercase tracking-wide text-slate-500">
                    {group}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(names ?? []).map((n) => (
                      <span key={n} className="rounded-full bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-300 ring-1 ring-slate-700">
                        {n}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : m.features && m.features.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {m.features.map((n) => (
                <span key={n} className="rounded-full bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-300 ring-1 ring-slate-700">
                  {n}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-slate-500">Feature list publishes with the v2 model data.</p>
          )}
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------- page */
export default function Index() {
  const [data, setData] = useState<Market | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Stock | null>(null);
  const [sortAsc, setSortAsc] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [compareOn, setCompareOn] = useState(false);
  const [status, setStatus] = useState(() => marketStatus());
  const searchRef = useRef<HTMLInputElement>(null);
  const detailRef = useRef<HTMLElement>(null);

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}data/market.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: Market) => {
        setData(d);
        setSelected(d.stocks?.[0] ?? null);
      })
      .catch((e) => setError(String(e)));
  }, []);

  useEffect(() => {
    const t = setInterval(() => setStatus(marketStatus()), 30000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
      if (e.key === "/" && !typing) {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
      if (e.key === "Escape" && typing) (target as HTMLElement).blur();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const selectAndScroll = (s: Stock) => {
    setSelected(s);
    requestAnimationFrame(() =>
      detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  };

  const filtered = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    let rows = (data.stocks ?? []).filter(
      (s) =>
        !q || s.symbol.toLowerCase().includes(q) || s.name.toLowerCase().includes(q),
    );
    if (filter === "bullish") rows = rows.filter((s) => s.signal === "Bullish");
    if (filter === "bearish") rows = rows.filter((s) => s.signal === "Bearish");
    if (filter === "pattern") rows = rows.filter((s) => (s.patterns?.length ?? 0) > 0);
    rows = [...rows];
    if (filter === "movers")
      rows.sort((a, b) => Math.abs(b.day_change_pct) - Math.abs(a.day_change_pct));
    else rows.sort((a, b) => (sortAsc ? a.prob_up - b.prob_up : b.prob_up - a.prob_up));
    return rows;
  }, [data, query, sortAsc, filter]);

  if (error)
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 p-6 text-center text-slate-200">
        <div>
          <p className="text-xl font-bold">Couldn't load market data</p>
          <p className="mt-2 text-sm text-slate-400">{error} — please try again shortly.</p>
        </div>
      </div>
    );

  if (!data)
    return (
      <div className="min-h-screen bg-slate-950 px-4 py-10 text-slate-300">
        <div className="mx-auto max-w-6xl">
          <div className="sp-shimmer mb-3 h-10 w-64 rounded-xl" />
          <div className="sp-shimmer mb-8 h-4 w-full max-w-xl rounded" />
          <div className="mb-8 grid grid-cols-2 gap-2 sm:grid-cols-5">
            {Array.from({ length: 10 }).map((_, i) => (
              <div key={i} className="sp-shimmer h-14 rounded-xl" />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="sp-shimmer h-40 rounded-2xl" />
            ))}
          </div>
          <p className="mt-6 text-center text-sm text-slate-500">Loading Stock Pulse…</p>
        </div>
      </div>
    );

  const stocks = data.stocks ?? [];
  const top = [...stocks].sort((a, b) => b.prob_up - a.prob_up).slice(0, 6);
  const wf = data.model.walk_forward;
  const live = data.model.live;
  const featureCount = data.model.feature_count ?? data.model.features?.length ?? 0;
  const bullishCount = stocks.filter((s) => s.signal === "Bullish").length;
  const bearishCount = stocks.filter((s) => s.signal === "Bearish").length;
  const patternCount = stocks.filter((s) => (s.patterns?.length ?? 0) > 0).length;

  const filterChips: { key: Filter; label: string }[] = [
    { key: "all", label: `All (${stocks.length})` },
    { key: "bullish", label: `Bullish (${bullishCount})` },
    { key: "bearish", label: `Bearish (${bearishCount})` },
    { key: "pattern", label: `Pattern detected (${patternCount})` },
    { key: "movers", label: "Top movers" },
  ];

  const statCard = (
    label: string,
    value: React.ReactNode,
    sub: string,
    icon: React.ReactNode,
  ) => (
    <div className="sp-glass rounded-2xl p-3.5 sm:p-4">
      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
        {icon}
        {label}
      </div>
      <div className="mt-1 text-2xl font-extrabold tracking-tight text-slate-50 sm:text-3xl">
        {value}
      </div>
      <div className="mt-0.5 text-[11px] leading-snug text-slate-400">{sub}</div>
    </div>
  );

  return (
    <div className="sp-bg min-h-screen text-slate-100">
      <div className="mx-auto max-w-6xl px-4 py-6 sm:py-10">
        {/* ---------------------------------------------------------- header */}
        <header className="sp-fade-up relative overflow-hidden rounded-3xl border border-slate-800 bg-gradient-to-br from-emerald-500/15 via-slate-900 to-sky-500/15 p-5 sm:p-8">
          <div className="sp-orb pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-emerald-400/20 blur-3xl" />
          <div className="sp-orb pointer-events-none absolute -bottom-20 left-1/3 h-48 w-48 rounded-full bg-sky-400/15 blur-3xl" />
          <div className="relative">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="flex items-center gap-2 text-3xl font-extrabold tracking-tight sm:text-4xl">
                <Activity className="h-8 w-8 text-emerald-400" />
                Stock&nbsp;Pulse
              </h1>
              <span className="rounded-full bg-slate-800/80 px-2.5 py-1 text-xs font-semibold text-slate-300 ring-1 ring-slate-700">
                Future Stock Buddy{data.model.version ? ` · model ${data.model.version}` : ""}
              </span>
              <span
                className={`ml-auto inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-bold ring-1 ${
                  status.open
                    ? "bg-emerald-500/15 text-emerald-300 ring-emerald-400/40"
                    : "bg-slate-800/80 text-slate-300 ring-slate-700"
                }`}
                title="Regular NSE session Mon–Fri 9:15 AM–3:30 PM IST. Exchange holidays are not accounted for."
              >
                <span
                  className={`h-2 w-2 rounded-full ${status.open ? "sp-pulse-dot bg-emerald-400" : "bg-slate-500"}`}
                />
                {status.label} · {status.ist} IST
              </span>
            </div>
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-slate-300">
              A self-learning model scans 50 big NSE stocks every trading day, scores its own
              yesterday predictions, retrains on the newest data, and shows each stock's chance
              of closing higher next trading day.
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              Market status uses regular Mon–Fri hours; exchange holidays aren't accounted for.
            </p>

            <div className="mt-5 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
              {statCard(
                "Stocks scanned",
                <Counter value={stocks.length} />,
                "big NSE names, every trading day",
                <LayoutGrid className="h-3.5 w-3.5 text-emerald-400" />,
              )}
              {statCard(
                "Signals watched",
                <Counter value={featureCount} />,
                "technical + market features per stock",
                <Layers className="h-3.5 w-3.5 text-sky-400" />,
              )}
              {statCard(
                "Backtest accuracy",
                <Counter value={wf.accuracy_pct} decimals={1} suffix="%" />,
                `unseen year · always-up guess ${wf.always_up_base_rate_pct}%`,
                <Target className="h-3.5 w-3.5 text-amber-400" />,
              )}
              {statCard(
                "Trained on",
                <Counter value={data.model.trained_on_rows} />,
                "stock-days of history, retrained daily",
                <Database className="h-3.5 w-3.5 text-violet-400" />,
              )}
            </div>

            <div className="mt-4 flex flex-wrap gap-2 text-xs sm:text-sm">
              <span className="rounded-full bg-slate-800/80 px-3 py-1.5 ring-1 ring-slate-700">
                Updated: <b>{data.generated_at}</b>
              </span>
              <span className="rounded-full bg-slate-800/80 px-3 py-1.5 ring-1 ring-slate-700">
                Prediction for: <b>{data.prediction_for}</b>
              </span>
              <span className="rounded-full bg-sky-500/15 px-3 py-1.5 text-sky-300 ring-1 ring-sky-400/30">
                {live.scored > 0
                  ? `Live track record: ${live.overall_pct}% over ${live.scored} scored predictions${
                      live.last_30d_pct !== null ? ` · last 30d ${live.last_30d_pct}%` : ""
                    }`
                  : "Live track record: starts scoring from the next trading day"}
              </span>
            </div>
          </div>
        </header>

        {/* --------------------------------------------------- search + filter */}
        <div className="sp-fade-up mt-8" style={{ animationDelay: "60ms" }}>
          <div className="relative">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search a name or symbol — e.g. Reliance, TCS, HDFC…"
              className="w-full rounded-2xl border border-slate-700 bg-slate-900/90 py-3.5 pl-12 pr-14 text-base outline-none transition placeholder:text-slate-500 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/30"
            />
            <kbd className="pointer-events-none absolute right-4 top-1/2 hidden -translate-y-1/2 rounded-md border border-slate-700 bg-slate-800 px-2 py-0.5 text-xs font-bold text-slate-400 sm:block">
              /
            </kbd>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {filterChips.map((c) => (
              <button
                key={c.key}
                onClick={() => setFilter(c.key)}
                className={`rounded-full px-3.5 py-1.5 text-sm font-semibold transition ${
                  filter === c.key
                    ? "bg-emerald-400 text-slate-950"
                    : "bg-slate-800 text-slate-300 ring-1 ring-slate-700 hover:bg-slate-700"
                }`}
              >
                {c.label}
              </button>
            ))}
            <button
              onClick={() => setCompareOn(!compareOn)}
              className={`ml-auto inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-semibold transition ${
                compareOn
                  ? "bg-sky-400 text-slate-950"
                  : "bg-slate-800 text-slate-300 ring-1 ring-slate-700 hover:bg-slate-700"
              }`}
            >
              <Scale className="h-4 w-4" /> Compare {compareOn ? "on" : "two stocks"}
            </button>
          </div>
          {query && filtered.length === 0 && (
            <p className="mt-3 text-sm text-slate-400">
              No match in the 50 tracked stocks. Try another name.
            </p>
          )}
          {!query && filtered.length === 0 && (
            <p className="mt-3 text-sm text-slate-400">
              {filter === "pattern"
                ? "No patterns in the current data yet — pattern detection publishes with the v2 model run."
                : "No stocks match this filter right now."}
            </p>
          )}
        </div>

        {/* -------------------------------------------------------- heatmap */}
        <section className="sp-fade-up mt-6" style={{ animationDelay: "110ms" }}>
          <h2 className="mb-1 flex items-center gap-2 text-xl font-bold">
            <LayoutGrid className="h-5 w-5 text-emerald-400" /> Market heatmap
          </h2>
          <p className="mb-3 text-xs text-slate-500">
            Greener = higher chance of closing up tomorrow, redder = lower. Tap any tile for the
            full breakdown.
          </p>
          <div className="grid grid-cols-5 gap-1.5 sm:grid-cols-10">
            {filtered.map((s) => {
              const diff = s.prob_up - 50;
              const intensity = clamp(Math.abs(diff) / 8, 0, 1);
              const bg =
                diff >= 0
                  ? `rgba(16,185,129,${0.1 + intensity * 0.5})`
                  : `rgba(244,63,94,${0.1 + intensity * 0.5})`;
              const ring =
                selected?.symbol === s.symbol
                  ? "ring-2 ring-white"
                  : "ring-1 ring-slate-800 hover:ring-slate-500";
              return (
                <button
                  key={s.symbol}
                  onClick={() => selectAndScroll(s)}
                  title={`${s.name} (${s.symbol}) · ${inr(s.price)} · ${pct(s.day_change_pct)} today · ${s.prob_up.toFixed(1)}% chance up · ${s.signal}${
                    s.patterns?.length ? ` · Patterns: ${s.patterns.join(", ")}` : ""
                  }`}
                  className={`rounded-xl px-1 py-2.5 text-center transition hover:scale-[1.05] ${ring}`}
                  style={{ background: bg }}
                >
                  <span className="block truncate text-[10px] font-extrabold tracking-wide text-slate-50 sm:text-[11px]">
                    {s.symbol}
                  </span>
                  <span className="block text-[10px] font-semibold text-slate-200/90">
                    {s.prob_up.toFixed(1)}%
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* ------------------------------------------------------ top picks */}
        <section className="sp-fade-up mt-10" style={{ animationDelay: "160ms" }}>
          <h2 className="mb-3 flex items-center gap-2 text-xl font-bold">
            <Sparkles className="h-5 w-5 text-amber-400" /> Top picks today
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {top.map((s, i) => (
              <button
                key={s.symbol}
                onClick={() => selectAndScroll(s)}
                className={`group rounded-3xl border bg-slate-900/80 p-4 text-left transition hover:-translate-y-0.5 hover:border-emerald-500/60 hover:shadow-lg hover:shadow-emerald-500/10 ${
                  selected?.symbol === s.symbol ? "border-emerald-500/60" : "border-slate-800"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5 font-bold">
                      <span className="text-xs font-extrabold text-amber-400">#{i + 1}</span>
                      {s.symbol}
                    </div>
                    <div className="text-xs text-slate-400">{s.name}</div>
                  </div>
                  <SignalBadge s={s.signal} />
                </div>
                <div className="mt-2 flex items-end justify-between">
                  <div>
                    <div className="text-lg font-semibold">{inr(s.price)}</div>
                    <div className={`flex items-center gap-0.5 text-xs ${color(s.day_change_pct)}`}>
                      {s.day_change_pct >= 0 ? (
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      ) : (
                        <ArrowDownRight className="h-3.5 w-3.5" />
                      )}
                      {pct(s.day_change_pct)} today
                    </div>
                  </div>
                  <Spark data={s.sparkline} up={s.prob_up >= 50} />
                </div>
                <div className="mt-3">
                  <ProbBar up={s.prob_up} />
                </div>
                {!!s.patterns?.length && (
                  <div className="mt-2.5">
                    <PatternBadges patterns={s.patterns} />
                  </div>
                )}
              </button>
            ))}
          </div>
        </section>

        {/* --------------------------------------------------------- detail */}
        {selected && (
          <section
            ref={detailRef}
            className="sp-fade-up mt-10 scroll-mt-4 rounded-3xl border border-slate-800 bg-slate-900/80 p-4 sm:p-6"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-2xl font-extrabold tracking-tight">
                  {selected.symbol}{" "}
                  <span className="text-base font-medium text-slate-400">{selected.name}</span>
                </h3>
                <p className="mt-1 text-sm text-slate-400">
                  <span className="text-lg font-bold text-slate-100">{inr(selected.price)}</span>{" "}
                  <span className={color(selected.day_change_pct)}>
                    ({pct(selected.day_change_pct)} today)
                  </span>{" "}
                  · RSI {selected.rsi} · {selected.trend.above_sma50 ? "above" : "below"} 50-day
                  avg · {selected.trend.above_sma200 ? "above" : "below"} 200-day avg
                </p>
              </div>
              <div className="flex items-center gap-2">
                {selected.prob_up >= 50 ? (
                  <TrendingUp className="h-5 w-5 text-emerald-400" />
                ) : (
                  <TrendingDown className="h-5 w-5 text-rose-400" />
                )}
                <SignalBadge s={selected.signal} />
              </div>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-[280px_1fr]">
              <div>
                <Gauge up={selected.prob_up} />
                <p className="mt-2 text-center text-sm text-slate-400">
                  Typical daily move:{" "}
                  <b className="text-slate-200">±{selected.expected_move_pct}%</b>
                  <span className="block text-[11px] text-slate-500">
                    from recent volatility — not a promise
                  </span>
                </p>
                <div className="mt-4">
                  <PatternMeter score={selected.pattern_score} />
                </div>
                <p className="mb-1.5 mt-5 text-sm font-semibold text-slate-300">
                  Why the model says this
                </p>
                <ul className="list-disc space-y-1 pl-5 text-sm text-slate-400">
                  {(selected.top_reasons ?? []).map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </div>
              <CandleChart key={selected.symbol} stock={selected} />
            </div>

            {!!selected.patterns?.length && (
              <div className="mt-6">
                <p className="mb-2 text-sm font-semibold text-slate-300">
                  Patterns detected on this chart
                </p>
                <PatternBadges patterns={selected.patterns} explain />
              </div>
            )}

            <div className="mt-6">
              <p className="mb-2 text-sm font-semibold text-slate-300">Momentum indicators</p>
              <IndicatorBars stock={selected} />
            </div>

            <div className="mt-6 grid grid-cols-4 gap-2 text-center">
              {(
                [
                  ["1 week", selected.returns["1w"]],
                  ["1 month", selected.returns["1m"]],
                  ["3 months", selected.returns["3m"]],
                  ["1 year", selected.returns["1y"]],
                ] as const
              ).map(([label, v]) => (
                <div key={label} className="rounded-2xl bg-slate-800/70 px-2 py-3">
                  <div className="text-xs text-slate-400">{label}</div>
                  <div className={`text-base font-bold sm:text-lg ${color(v)}`}>{pct(v)}</div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* -------------------------------------------------------- compare */}
        {compareOn && selected && (
          <section className="mt-8 rounded-3xl border border-sky-500/30 bg-slate-900/80 p-4 sm:p-6">
            <h2 className="mb-3 flex items-center gap-2 text-xl font-bold">
              <Scale className="h-5 w-5 text-sky-400" /> Compare two stocks
            </h2>
            <ComparePanel stocks={stocks} initial={selected} />
          </section>
        )}

        {/* ---------------------------------------------------------- table */}
        <div className="mb-3 mt-10 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-bold">Whole market ({filtered.length} stocks)</h2>
          <button
            onClick={() => setSortAsc(!sortAsc)}
            className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold ring-1 ring-slate-700 transition hover:bg-slate-700"
          >
            {filter === "movers"
              ? "Sorted by biggest move today"
              : `Sort: ${sortAsc ? "lowest ↑ chance first" : "highest ↑ chance first"}`}
          </button>
        </div>
        <div className="overflow-x-auto rounded-3xl border border-slate-800">
          <table className="w-full min-w-[680px] text-sm">
            <thead className="bg-slate-900 text-left text-xs uppercase tracking-wide text-slate-400">
              <tr>
                <th className="px-4 py-3">Stock</th>
                <th className="px-4 py-3">Price</th>
                <th className="px-4 py-3">Today</th>
                <th className="px-4 py-3">Chance up / down</th>
                <th className="px-4 py-3">Signal</th>
                <th className="px-4 py-3">Patterns</th>
                <th className="px-4 py-3">1M return</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((s) => (
                <tr
                  key={s.symbol}
                  onClick={() => selectAndScroll(s)}
                  className={`cursor-pointer border-t border-slate-800/70 transition hover:bg-slate-900 ${
                    selected?.symbol === s.symbol ? "bg-slate-900" : ""
                  }`}
                >
                  <td className="px-4 py-3">
                    <div className="font-semibold">{s.symbol}</div>
                    <div className="text-xs text-slate-500">{s.name}</div>
                  </td>
                  <td className="px-4 py-3">{inr(s.price)}</td>
                  <td className={`px-4 py-3 font-medium ${color(s.day_change_pct)}`}>
                    {pct(s.day_change_pct)}
                  </td>
                  <td className="w-44 px-4 py-3">
                    <ProbBar up={s.prob_up} />
                  </td>
                  <td className="px-4 py-3">
                    <SignalBadge s={s.signal} />
                  </td>
                  <td className="max-w-[180px] px-4 py-3">
                    {s.patterns?.length ? (
                      <PatternBadges patterns={s.patterns.slice(0, 2)} />
                    ) : (
                      <span className="text-slate-600">—</span>
                    )}
                  </td>
                  <td className={`px-4 py-3 font-medium ${color(s.returns["1m"])}`}>
                    {pct(s.returns["1m"])}
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr className="border-t border-slate-800/70">
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    Nothing matches — try clearing the search or picking another filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* --------------------------------------------------- model + footer */}
        <ModelSection data={data} />

        <footer className="mt-6 rounded-3xl border border-slate-800 bg-slate-900/60 p-4 text-xs leading-relaxed text-slate-500 sm:p-6">
          <p>{data.disclaimer}</p>
          <p className="mt-2">
            Built by <b className="text-slate-300">Devesh Mulani</b> · Data: Yahoo Finance
            (delayed) · Prices as of {data.data_through}
          </p>
        </footer>
      </div>
    </div>
  );
}
