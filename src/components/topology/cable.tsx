"use client";
import type { EdgeProps } from "@xyflow/react";
import { memo } from "react";
import type { Cable } from "@/lib/types";

export type ColorMode = "speed" | "poe" | "vlan" | "health";
export interface CableData extends Record<string, unknown> { cable: Cable; mode: ColorMode; dim: boolean; droop: boolean; vlans: number[] }

const VLAN_COLORS = ["#257de0", "#f47230", "#00a888", "#d28e05", "#e24d8b", "#0a9a20", "#7d63e8", "#ec4647"];
const GREY = "#8b939e";

export function cableColor(c: Cable, mode: ColorMode, vlans: number[]): string {
  const physical = c.media === "copper" || c.media === "fiber";
  if (!c.up) return physical ? "#e5383d" : GREY;
  if (mode === "health") return c.health === "ok" ? "#2fae66" : "#e5383d";
  if (mode === "poe") return c.poeW > 0 ? "#f59e0b" : GREY;
  if (mode === "vlan") return c.vlan === null ? "#646b76" : VLAN_COLORS[Math.max(0, vlans.indexOf(c.vlan)) % VLAN_COLORS.length];
  return !physical ? GREY : c.speed >= 10_000 ? "#00a888" : c.speed >= 2500 ? "#7d63e8" : c.speed >= 1000 ? "#257de0" : "#f59e0b";
}
export function legend(mode: ColorMode, vlans: { id: number; name: string }[]): [string, string][] {
  switch (mode) {
    case "speed": return [["100M", "#f59e0b"], ["1G", "#257de0"], ["2.5G", "#7d63e8"], ["10G fiber", "#00a888"], ["Wi-Fi or virtual", GREY], ["Down", "#e5383d"]];
    case "poe": return [["PoE active", "#f59e0b"], ["No PoE", GREY], ["Down", "#e5383d"]];
    case "vlan": return [...vlans.map((v, i): [string, string] => [`${v.id} ${v.name}`, VLAN_COLORS[i % VLAN_COLORS.length]]), ["Trunk", "#646b76"]];
    case "health": return [["Healthy", "#2fae66"], ["Errors or down", "#e5383d"]];
  }
}

/** Seconds per dash cycle, in steps so small changes don't restart the animation. 0 = idle. */
export function flowSeconds(bps: number): number {
  if (bps < 1000) return 0;
  const level = Math.round(Math.log10(bps) * 2) / 2; // 3 (1 Kbps) .. 10 (10 Gbps)
  return Math.max(0.25, 5.2 - (level - 3) * 0.75);
}

function pathFor(x1: number, y1: number, x2: number, y2: number, droop: boolean) {
  if (droop) { // patch cords in a rack hang down from both ends
    const sag = 34 + Math.abs(x2 - x1) * 0.08, side = Math.abs(y2 - y1) * 0.16 * (x1 + x2 > 560 ? 1 : -1);
    return `M${x1} ${y1}C${x1 + side} ${y1 + sag},${x2 + side} ${y2 + sag},${x2} ${y2}`;
  }
  const k = Math.max(38, Math.abs(y2 - y1) * 0.5) * (y2 >= y1 ? 1 : -1);
  return `M${x1} ${y1}C${x1} ${y1 + k},${x2} ${y2 - k},${x2} ${y2}`;
}

export const CableEdge = memo(function CableEdge({ id, sourceX, sourceY, targetX, targetY, data }: EdgeProps & { data: CableData }) {
  const { cable: c, mode, dim, droop, vlans } = data;
  const color = cableColor(c, mode, vlans), d = pathFor(sourceX, sourceY, targetX, targetY, droop);
  const thin = c.media === "virtual" || c.media === "wifi", width = thin ? 1.6 : c.media === "fiber" ? 3 : 4;
  const down = c.downBps >= c.upBps, secs = c.up ? flowSeconds(Math.max(c.downBps, c.upBps)) : 0;
  const alarm = (!c.up && !thin) || (mode === "health" && c.health !== "ok" && !thin);
  const pulse = c.up && !thin && Math.max(c.downBps, c.upBps) > 2e7;
  const pid = `cable-${id.replace(/[^a-zA-Z0-9]/g, "_")}`;
  return (
    <g style={{ opacity: dim ? 0.07 : 1 }} className="transition-opacity">
      <path d={d} fill="none" stroke="transparent" strokeWidth={droop ? 8 : 14} className="cursor-pointer" />
      {c.poeW > 0 && mode === "poe" && <path d={d} fill="none" stroke="#f59e0b" strokeWidth={width + 6} opacity={0.25} strokeLinecap="round" />}
      {!thin && <path d={d} fill="none" stroke="#00000030" strokeWidth={width + 2} strokeLinecap="round" transform="translate(0 1.5)" />}
      <path id={pid} d={d} fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeDasharray={c.media === "wifi" ? "1 6" : !c.up ? "7 5" : undefined} opacity={thin ? 0.7 : 1} className={alarm ? "cable-alarm" : undefined} />
      {!thin && [[sourceX, sourceY], [targetX, targetY]].map(([x, y]) => <rect key={`${x},${y}`} x={x - 4} y={y - 4} width={8} height={8} rx={1.5} fill={color} stroke="#00000055" strokeWidth={0.8} />)}
      {secs > 0 && <path d={d} fill="none" stroke={thin ? color : "#ffffff"} strokeWidth={thin ? 2.4 : 1.6} strokeLinecap="round" className={down ? "cable-flow" : "cable-flow reverse"} style={{ animationDuration: `${secs}s` }} opacity={0.9} />}
      {pulse && <circle r={3.4} fill="#ffffff" stroke={color} strokeWidth={1.4} className="cable-pulse"><animateMotion dur={`${(secs * 2.4).toFixed(1)}s`} repeatCount="indefinite" keyPoints={down ? "0;1" : "1;0"} keyTimes="0;1" calcMode="linear"><mpath href={`#${pid}`} /></animateMotion></circle>}
    </g>
  );
});
