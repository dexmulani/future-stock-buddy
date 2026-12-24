import { useEffect, useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

type Stock = {
  symbol: string;
  name: string;
  price: number;
  day_change_pct: number;
  prob_up: number;
  prob_down: number;
  signal: "Bullish" | "Neutral" | "Bearish";
  expected_move_pct: number;
  returns: { "1w": number | null; "1m": number | null; "3m": number | null; "1y": number | null };
  rsi: number;
  trend: { above_sma50: boolean; above_sma200: boolean };
  sparkline: number[];
  top_reasons: string[];
};

type Market = {
  generated_at: string;
  prediction_for: string;
  data_through: string;
  disclaimer: string;
  model: {
    type: string;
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

const inr = (n: number) =>
  "₹" + n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const pct = (n: number | null) =>
  n === null || n === undefined ? "—" : `${n > 0 ? "+" : ""}${n.toFixed(1)}%`;
const color = (n: number | null) =>
  n === null || n === undefined
    ? "text-slate-400"
    : n > 0
      ? "text-emerald-400"
      : n < 0
        ? "text-rose-400"
        : "text-slate-300";

function ProbBar({ up }: { up: number }) {
  return (
    <div>
      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-rose-500/70">
        <div className="h-full bg-emerald-400" style={{ width: `${up}%` }} />
      </div>
      <div className="mt-1 flex justify-between text-xs">
        <span className="font-semibold text-emerald-400">▲ {up.toFixed(1)}% up</span>
        <span className="font-semibold text-rose-400">{(100 - up).toFixed(1)}% down ▼</span>
      </div>
    </div>
  );
}

function Spark({ data, up }: { data: number[]; up: boolean }) {
  const w = 96, h = 32;
  const min = Math.min(...data), max = Math.max(...data);
  const pts = data
    .map((v, i) => `${(i / (data.length - 1)) * w},${h - ((v - min) / (max - min || 1)) * (h - 4) - 2}`)
    .join(" ");
  return (
    <svg width={w} height={h} className="shrink-0">
      <polyline points={pts} fill="none" strokeWidth="1.8"
        stroke={up ? "#34d399" : "#fb7185"} />
    </svg>
  );
}

function SignalBadge({ s }: { s: Stock["signal"] }) {
  const cls =
    s === "Bullish"
      ? "bg-emerald-500/15 text-emerald-300"
      : s === "Bearish"
        ? "bg-rose-500/15 text-rose-300"
        : "bg-slate-500/20 text-slate-300";
  return <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${cls}`}>{s}</span>;
}

export default function Index() {
  const [data, setData] = useState<Market | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Stock | null>(null);
  const [sortAsc, setSortAsc] = useState(false);

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}data/market.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: Market) => {
        setData(d);
        setSelected(d.stocks[0] ?? null);
      })
      .catch((e) => setError(String(e)));
  }, []);

  const filtered = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    const rows = q
      ? data.stocks.filter(
          (s) => s.symbol.toLowerCase().includes(q) || s.name.toLowerCase().includes(q),
        )
      : [...data.stocks];
    rows.sort((a, b) => (sortAsc ? a.prob_up - b.prob_up : b.prob_up - a.prob_up));
    return rows;
  }, [data, query, sortAsc]);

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
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-300">
        Loading Stock Pulse…
      </div>
    );

  const top = data.stocks.slice(0, 6);
  const wf = data.model.walk_forward;
  const live = data.model.live;
  const chartData = selected?.sparkline.map((v, i) => ({ day: i + 1, price: v })) ?? [];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <div className="mx-auto max-w-6xl px-4 py-6 sm:py-10">
        <header className="mb-6">
          <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">
            📈 Stock Pulse
            <span className="ml-2 align-middle text-base font-medium text-slate-400">
              Future Stock Buddy
            </span>
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-slate-400">
            A self-learning model scans 50 big NSE stocks every trading day, scores its own
            yesterday predictions, retrains on the newest data, and shows each stock's chance
            of closing higher next trading day.
          </p>
          <div className="mt-4 flex flex-wrap gap-2 text-xs sm:text-sm">
            <span className="rounded-full bg-slate-800 px-3 py-1.5">
              Updated: <b>{data.generated_at}</b>
            </span>
            <span className="rounded-full bg-slate-800 px-3 py-1.5">
              Prediction for: <b>{data.prediction_for}</b>
            </span>
            <span className="rounded-full bg-emerald-500/15 px-3 py-1.5 text-emerald-300">
              Backtest accuracy: <b>{wf.accuracy_pct}%</b> (always-up guess:{" "}
              {wf.always_up_base_rate_pct}%)
            </span>
            <span className="rounded-full bg-sky-500/15 px-3 py-1.5 text-sky-300">
              {live.scored > 0
                ? `Live track record: ${live.overall_pct}% over ${live.scored} scored predictions`
                : "Live track record: starts scoring from the next trading day"}
            </span>
          </div>
        </header>

        <h2 className="mb-3 text-xl font-bold">⭐ Top picks today</h2>
        <div className="mb-8 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {top.map((s) => (
            <button
              key={s.symbol}
              onClick={() => setSelected(s)}
              className="rounded-2xl border border-slate-800 bg-slate-900 p-4 text-left transition hover:border-emerald-500/50"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-bold">{s.symbol}</div>
                  <div className="text-xs text-slate-400">{s.name}</div>
                </div>
                <SignalBadge s={s.signal} />
              </div>
              <div className="mt-2 flex items-end justify-between">
                <div>
                  <div className="text-lg font-semibold">{inr(s.price)}</div>
                  <div className={`text-xs ${color(s.day_change_pct)}`}>
                    {pct(s.day_change_pct)} today
                  </div>
                </div>
                <Spark data={s.sparkline} up={s.prob_up >= 50} />
              </div>
              <div className="mt-3">
                <ProbBar up={s.prob_up} />
              </div>
            </button>
          ))}
        </div>

        <h2 className="mb-3 text-xl font-bold">🔍 Search any stock</h2>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Type a name or symbol — e.g. Reliance, TCS, HDFC…"
          className="mb-4 w-full rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-base outline-none placeholder:text-slate-500 focus:border-emerald-500"
        />
        {query && filtered.length === 0 && (
          <p className="mb-4 text-sm text-slate-400">
            No match in the 50 tracked stocks. Try another name.
          </p>
        )}

        {selected && (
          <section className="mb-8 rounded-2xl border border-slate-800 bg-slate-900 p-4 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-2xl font-extrabold">
                  {selected.symbol}{" "}
                  <span className="text-base font-medium text-slate-400">{selected.name}</span>
                </h3>
                <p className="mt-1 text-sm text-slate-400">
                  {inr(selected.price)}{" "}
                  <span className={color(selected.day_change_pct)}>
                    ({pct(selected.day_change_pct)} today)
                  </span>{" "}
                  · RSI {selected.rsi} ·{" "}
                  {selected.trend.above_sma50 ? "above" : "below"} 50-day avg ·{" "}
                  {selected.trend.above_sma200 ? "above" : "below"} 200-day avg
                </p>
              </div>
              <SignalBadge s={selected.signal} />
            </div>

            <div className="mt-4 grid grid-cols-1 gap-6 md:grid-cols-2">
              <div>
                <p className="mb-1 text-sm font-semibold text-slate-300">
                  Chance next trading day
                </p>
                <ProbBar up={selected.prob_up} />
                <p className="mt-3 text-sm text-slate-400">
                  Typical daily move: <b className="text-slate-200">
                    ±{selected.expected_move_pct}%
                  </b>{" "}
                  (from recent volatility — not a promise)
                </p>
                <p className="mt-3 text-sm font-semibold text-slate-300">Why the model says this</p>
                <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-slate-400">
                  {selected.top_reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="mb-1 text-sm font-semibold text-slate-300">
                  Price — last 90 trading days
                </p>
                <div className="h-44">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={chartData}>
                      <CartesianGrid stroke="#1e293b" />
                      <XAxis dataKey="day" tick={{ fill: "#64748b", fontSize: 11 }} />
                      <YAxis
                        domain={["auto", "auto"]}
                        tick={{ fill: "#64748b", fontSize: 11 }}
                        width={55}
                      />
                      <Tooltip
                        contentStyle={{ background: "#0f172a", border: "1px solid #334155" }}
                        formatter={(v: number) => [inr(v), "Close"]}
                        labelFormatter={(d) => `Day ${d} of 90`}
                      />
                      <Area
                        type="monotone"
                        dataKey="price"
                        stroke={selected.prob_up >= 50 ? "#34d399" : "#fb7185"}
                        fill={selected.prob_up >= 50 ? "#34d39933" : "#fb718533"}
                        strokeWidth={2}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-4 gap-2 text-center">
              {(
                [
                  ["1 week", selected.returns["1w"]],
                  ["1 month", selected.returns["1m"]],
                  ["3 months", selected.returns["3m"]],
                  ["1 year", selected.returns["1y"]],
                ] as const
              ).map(([label, v]) => (
                <div key={label} className="rounded-xl bg-slate-800/70 px-2 py-3">
                  <div className="text-xs text-slate-400">{label}</div>
                  <div className={`text-base font-bold sm:text-lg ${color(v)}`}>{pct(v)}</div>
                </div>
              ))}
            </div>
          </section>
        )}

        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-xl font-bold">🏦 Whole market ({filtered.length} stocks)</h2>
          <button
            onClick={() => setSortAsc(!sortAsc)}
            className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold hover:bg-slate-700"
          >
            Sort: {sortAsc ? "lowest ↑ chance first" : "highest ↑ chance first"}
          </button>
        </div>
        <div className="overflow-x-auto rounded-2xl border border-slate-800">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-slate-900 text-left text-xs uppercase tracking-wide text-slate-400">
              <tr>
                <th className="px-4 py-3">Stock</th>
                <th className="px-4 py-3">Price</th>
                <th className="px-4 py-3">Today</th>
                <th className="px-4 py-3">Chance up / down</th>
                <th className="px-4 py-3">Signal</th>
                <th className="px-4 py-3">1M return</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((s) => (
                <tr
                  key={s.symbol}
                  onClick={() => setSelected(s)}
                  className={`cursor-pointer border-t border-slate-800/70 hover:bg-slate-900 ${
                    selected?.symbol === s.symbol ? "bg-slate-900" : ""
                  }`}
                >
                  <td className="px-4 py-3">
                    <div className="font-semibold">{s.symbol}</div>
                    <div className="text-xs text-slate-500">{s.name}</div>
                  </td>
                  <td className="px-4 py-3">{inr(s.price)}</td>
                  <td className={`px-4 py-3 ${color(s.day_change_pct)}`}>
                    {pct(s.day_change_pct)}
                  </td>
                  <td className="w-44 px-4 py-3">
                    <ProbBar up={s.prob_up} />
                  </td>
                  <td className="px-4 py-3">
                    <SignalBadge s={s.signal} />
                  </td>
                  <td className={`px-4 py-3 ${color(s.returns["1m"])}`}>
                    {pct(s.returns["1m"])}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <section className="mt-8 rounded-2xl border border-slate-800 bg-slate-900 p-4 text-sm leading-relaxed text-slate-400 sm:p-6">
          <h2 className="mb-2 text-base font-bold text-slate-200">🧠 How the model learns</h2>
          <p>{data.model.self_learning}</p>
          <p className="mt-2">
            Model: {data.model.type}. Trained on {data.model.trained_on_rows.toLocaleString("en-IN")}{" "}
            stock-days ({data.model.train_date_range}). Backtest: {wf.note} Accuracy{" "}
            {wf.accuracy_pct}% over {wf.test_stock_days.toLocaleString("en-IN")} unseen stock-days,
            vs {wf.always_up_base_rate_pct}% for always guessing "up". Daily stock direction is
            mostly noise — a small edge, honestly measured, beats a fake 90%.
          </p>
          <p className="mt-3 border-t border-slate-800 pt-3 text-xs">{data.disclaimer}</p>
          <p className="mt-2 text-xs">
            Built by <b className="text-slate-300">Devesh Mulani</b> · Data: Yahoo Finance
            (delayed) · Prices as of {data.data_through}
          </p>
        </section>
      </div>
    </div>
  );
}
