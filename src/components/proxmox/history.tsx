"use client";
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fmtBps, fmtBytes, useApi, useSession } from "@/lib/client";
import type { HistoryRange } from "@/lib/proxmox";
import type { HistoryPoint } from "@/lib/types";

type Key = Exclude<keyof HistoryPoint, "t">;
const percent = (v: number) => `${v > 0 && v < 10 ? v.toFixed(1) : Math.round(v)}%`, disk = (v: number) => `${fmtBytes(v)}/s`;
const CHARTS: { title: string; keys: [Key, string, string][]; fmt: (v: number) => string }[] = [
  { title: "CPU", keys: [["cpu", "CPU", "var(--s-down)"]], fmt: percent },
  { title: "Memory", keys: [["mem", "Memory", "var(--s-down)"]], fmt: percent },
  { title: "Network", keys: [["netIn", "In", "var(--s-down)"], ["netOut", "Out", "var(--s-up)"]], fmt: fmtBps },
  { title: "Disk", keys: [["diskRead", "Read", "var(--s-down)"], ["diskWrite", "Write", "var(--s-up)"]], fmt: disk },
];

export function History({ id, range }: { id: string; range: HistoryRange }) {
  const { timezone } = useSession();
  const { data, error } = useApi<HistoryPoint[]>(`/api/proxmox/history?id=${encodeURIComponent(id)}&range=${range}`, { refreshInterval: 60_000 });
  if (!data) return <p role="status" className="py-8 text-center text-muted">{error ? `Couldn't load the history: ${error.message}` : "Loading history…"}</p>;
  if (!data.length) return <p className="py-8 text-center text-muted">Proxmox has no measurements for this period.</p>;
  const time = (t: number, full = false) => new Intl.DateTimeFormat(undefined, { timeZone: timezone, ...(full || range === "7d" ? { month: "short", day: "numeric" } : {}), ...(full || range !== "7d" ? { hour: "2-digit", minute: "2-digit" } : {}) }).format(t);
  return (
    <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-4">
      {CHARTS.filter((c) => c.keys.some(([k]) => data.some((d) => d[k] !== null))).map((c) => (
        <figure key={c.title} className="min-w-0 rounded-md border border-line bg-surface p-2">
          <figcaption className="flex justify-between gap-2 px-1 text-xs"><b className="font-semibold">{c.title}</b>{c.keys.length > 1 && <span className="flex gap-3 text-muted">{c.keys.map(([k, name, color]) => <span key={k} className="flex items-center gap-1"><span className="h-0.5 w-3 rounded" style={{ background: color }} />{name}</span>)}</span>}</figcaption>
          <div className="h-32">
            <ResponsiveContainer>
              <ComposedChart data={data} syncId={`pve-${id}`} margin={{ top: 8, right: 6, bottom: 0, left: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--line)" />
                <XAxis dataKey="t" type="number" domain={["dataMin", "dataMax"]} height={18} tickFormatter={(t) => time(t)} tick={{ fontSize: 10, fill: "var(--muted)" }} axisLine={false} tickLine={false} minTickGap={40} />
                <YAxis width={62} tickCount={3} domain={[0, "auto"]} tickFormatter={c.fmt} tick={{ fontSize: 10, fill: "var(--muted)" }} axisLine={false} tickLine={false} />
                <Tooltip isAnimationActive={false} cursor={{ stroke: "var(--muted)" }} wrapperStyle={{ zIndex: 20 }} content={({ active, payload }) => {
                  const d = payload?.[0]?.payload as HistoryPoint | undefined;
                  return active && d ? <div className="rounded-md bg-[#16181c] px-2.5 py-1.5 text-xs tabular-nums text-[#e7e9ec] shadow-lg"><p className="text-[#9aa2ad]">{time(d.t, true)}</p>{c.keys.map(([k, name]) => <p key={k}>{name}: <b>{d[k] === null ? "–" : c.fmt(d[k])}</b></p>)}</div> : null;
                }} />
                {c.keys.map(([k, , color], i) => i
                  ? <Line key={k} dataKey={k} stroke={color} strokeWidth={2} dot={false} isAnimationActive={false} type="monotone" />
                  : <Area key={k} dataKey={k} stroke={color} fill={color} fillOpacity={0.12} strokeWidth={2} dot={false} isAnimationActive={false} type="monotone" />)}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </figure>
      ))}
    </div>
  );
}
