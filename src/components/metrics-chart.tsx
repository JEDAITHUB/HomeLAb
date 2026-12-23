"use client";
import { useState } from "react";
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fmtBps, useApi, useSession } from "@/lib/client";
import type { Agg, MetricPoint } from "@/lib/types";
import { Card, cn, Loading, Segmented } from "./ui";

type Key = "down" | "up" | "latency" | "loss" | "connections";
const SERIES: Record<Key, { label: string; color: string; fmt: (v: number) => string }> = {
  down: { label: "Avg. Download", color: "var(--s-down)", fmt: fmtBps },
  up: { label: "Avg. Upload", color: "var(--s-up)", fmt: fmtBps },
  latency: { label: "Latency", color: "var(--s-latency)", fmt: (v) => `${v.toFixed(1)} ms` },
  loss: { label: "Packet loss", color: "var(--s-loss)", fmt: (v) => `${v.toFixed(2)}%` },
  connections: { label: "Active connections", color: "var(--s-conn)", fmt: (v) => String(Math.round(v)) },
};
const KEYS = Object.keys(SERIES) as Key[];
// Measures with different units get their own strip: one chart never carries two y-axes.
const PANELS: Key[][] = [["down", "up"], ["latency"], ["loss"], ["connections"]];
const RANGES = [["1h", "1H"], ["1d", "1D"], ["1w", "1W"], ["1m", "1M"]] as const;

export function MetricsChart() {
  const { timezone } = useSession();
  const [range, setRange] = useState<"1h" | "1d" | "1w" | "1m">("1d");
  const [on, setOn] = useState<Record<Key, boolean>>({ down: true, up: true, latency: true, loss: false, connections: false });
  const [panel, setPanel] = useState(0), [table, setTable] = useState(false);
  const { data, error } = useApi<MetricPoint[]>(`/api/metrics?range=${range}`, { refreshInterval: 60_000, keepPreviousData: true });
  const time = (t: number, full = false) => new Intl.DateTimeFormat(undefined, {
    timeZone: timezone, ...(full || range === "1w" || range === "1m" ? { month: "short", day: "numeric" } : {}), ...(full || range === "1h" || range === "1d" ? { hour: "2-digit", minute: "2-digit" } : {}),
  }).format(t);
  const panels = PANELS.map((p) => p.filter((k) => on[k])).filter((p) => p.length);
  const shown = KEYS.filter((k) => on[k]);

  return (
    <Card title="Internet activity" action={
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setTable(!table)} className="text-xs text-accent hover:underline">{table ? "Show chart" : "Show table"}</button>
        <Segmented label="Time range" value={range} onChange={setRange} options={RANGES} />
      </div>
    }>
      <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Series">
        {KEYS.map((k) => (
          <button key={k} type="button" aria-pressed={on[k]} onClick={() => setOn({ ...on, [k]: !on[k] })} className={cn("inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-xs", on[k] ? "bg-raised" : "text-muted opacity-60")}>
            <span className="h-0.5 w-3 rounded" style={{ background: on[k] ? SERIES[k].color : "var(--muted)" }} />{SERIES[k].label}
          </button>
        ))}
      </div>
      {!data ? <Loading error={error} /> : !data.length ? <p className="py-16 text-center text-muted">No measurements yet. They appear a few minutes after the gateway is connected.</p>
        : !panels.length ? <p className="py-16 text-center text-muted">Choose at least one series.</p>
        : table ? (
          <div className="max-h-80 overflow-auto">
            <table className="w-full text-right text-xs tabular-nums [&_td]:px-3 [&_td]:py-1 [&_th]:px-3 [&_th]:py-1">
              <thead className="sticky top-0 bg-surface text-muted"><tr><th className="text-left">Time</th>{shown.map((k) => <th key={k}>{SERIES[k].label}</th>)}</tr></thead>
              <tbody>{data.map((d) => <tr key={d.t} className="border-t border-line"><td className="text-left">{time(d.t, true)}</td>{shown.map((k) => <td key={k}>{SERIES[k].fmt(d[k].avg)}</td>)}</tr>)}</tbody>
            </table>
          </div>
        ) : panels.map((keys, i) => (
          <div key={keys.join()} onMouseEnter={() => setPanel(i)} style={{ height: (keys.includes("down") || keys.includes("up") ? 210 : 80) + (i === panels.length - 1 ? 22 : 0) }}>
            <ResponsiveContainer>
              <ComposedChart data={data} syncId="net" margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--line)" />
                <XAxis dataKey="t" type="number" domain={["dataMin", "dataMax"]} hide={i !== panels.length - 1} height={22} tickFormatter={(t) => time(t)} tick={{ fontSize: 11, fill: "var(--muted)" }} axisLine={false} tickLine={false} minTickGap={50} />
                <YAxis width={70} tickCount={keys.length > 1 || keys[0] === "down" || keys[0] === "up" ? 5 : 3} tickFormatter={(v) => (keys[0] === "loss" ? `${v}%` : keys[0] === "latency" ? `${Math.round(v)} ms` : SERIES[keys[0]].fmt(v))} tick={{ fontSize: 11, fill: "var(--muted)" }} axisLine={false} tickLine={false} />
                <Tooltip isAnimationActive={false} cursor={{ stroke: "var(--muted)", strokeWidth: 1 }} wrapperStyle={{ zIndex: 20 }} allowEscapeViewBox={{ y: true }}
                  content={({ active, payload }) => active && i === panel && payload?.[0] ? <Tip point={payload[0].payload as MetricPoint} keys={shown} time={time} /> : null} />
                {keys.map((k) => k === "down"
                  ? <Area key={k} dataKey="down.avg" stroke={SERIES[k].color} fill={SERIES[k].color} fillOpacity={0.12} strokeWidth={2} dot={false} isAnimationActive={false} type="monotone" />
                  : <Line key={k} dataKey={`${k}.avg`} stroke={SERIES[k].color} strokeWidth={2} dot={false} isAnimationActive={false} type="monotone" />)}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        ))}
    </Card>
  );
}

function Tip({ point, keys, time }: { point: MetricPoint; keys: Key[]; time: (t: number, full?: boolean) => string }) {
  const cell = (k: Key, a: keyof Agg) => SERIES[k].fmt(point[k][a]);
  return (
    <div className="rounded-lg bg-[#16181c] px-3 py-2 text-xs text-[#e7e9ec] shadow-xl">
      <p className="mb-1 font-semibold">{time(point.t, true)}</p>
      <table className="tabular-nums [&_td]:py-0.5 [&_td]:pl-3 [&_td]:text-right">
        <thead className="text-[#9aa2ad]"><tr><td /><td>Avg</td><td>Min</td><td>Max</td></tr></thead>
        <tbody>{keys.map((k) => (
          <tr key={k}>
            <th className="flex items-center gap-1.5 whitespace-nowrap py-0.5 text-left font-normal"><span className="h-0.5 w-3 rounded" style={{ background: SERIES[k].color }} />{SERIES[k].label}</th>
            <td className="whitespace-nowrap font-semibold">{cell(k, "avg")}</td><td className="whitespace-nowrap">{cell(k, "min")}</td><td className="whitespace-nowrap">{cell(k, "max")}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}
