"use client";
// Hardware drawn as SVG. Every port is a real element you can click.
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { createContext, memo, useContext } from "react";
import { ClientIcon } from "@/components/icons";
import { cn } from "@/components/ui";
import type { Device, Port } from "@/lib/types";
import { geometry, RACK_PAD, RACK_W, type Box, type Geometry } from "./geometry";

export const PortClick = createContext<(device: string, port: string) => void>(() => {});
export interface HwData extends Record<string, unknown> { device: Device; dim: boolean; selected: boolean; activePort: string | null }

const LED_OK = "#35d07f", LED_SLOW = "#f5a524", LED_OFF = "#59616c", LED_BAD = "#f0484d", LED_BLUE = "#3d9bff";
const rand = (s: string) => [...s].reduce((a, c) => (a * 33 + c.charCodeAt(0)) % 997, 5) / 997;

/** Busier ports blink faster. */
function Led({ x, y, on, color, busy, seed, r = 1.7 }: { x: number; y: number; on: boolean; color: string; busy: number; seed: string; r?: number }) {
  const s = Math.max(0.18, 1.8 - Math.log10(busy / 1e4 + 1) * 0.42);
  return <circle cx={x} cy={y} r={r} fill={on ? color : LED_OFF} className={on && busy > 1000 ? "led" : undefined} style={{ animationDuration: `${s.toFixed(1)}s`, animationDelay: `-${rand(seed).toFixed(2)}s` }} />;
}

function PortShape({ d, p, b, active }: { d: Device; p: Port; b: Box; active: boolean }) {
  const click = useContext(PortClick);
  const color = !p.enabled ? LED_BAD : p.speed >= 1000 ? LED_OK : LED_SLOW, busy = p.rxBps + p.txBps;
  const title = `${p.label || p.name}: ${!p.enabled ? "disabled" : p.up ? `${p.speed >= 1000 ? p.speed / 1000 + " Gbps" : p.speed + " Mbps"}${p.poeW ? `, PoE ${p.poeW.toFixed(1)} W` : ""}` : "no link"}`;
  const open = () => click(d.id, p.id);
  return (
    <g role="button" data-device={d.id} data-port={p.id} tabIndex={0} aria-label={`${d.name} ${title}`} className="nodrag cursor-pointer outline-offset-1" onClick={(e) => { e.stopPropagation(); open(); }} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); open(); } }}>
      <title>{title}</title>
      {p.media === "sfp" ? (
        <>
          <rect x={b.x} y={b.y} width={b.w} height={b.h} rx={1.5} fill="var(--metal-2)" stroke={active ? "var(--accent)" : "#8b939e"} strokeWidth={active ? 2 : 1} />
          <rect x={b.x + 3} y={b.y + 3} width={b.w - 6} height={b.h - 7} rx={1} fill={p.up ? "#0d5f73" : "var(--jack)"} />
          <Led x={b.x + 5} y={b.y + b.h - 2} on={p.up} color={LED_BLUE} busy={busy} seed={d.id + p.id} />
        </>
      ) : (
        <>
          <rect x={b.x} y={b.y} width={b.w} height={b.h} rx={2} fill={p.poeW ? "#f5a52455" : "var(--metal-2)"} stroke={active ? "var(--accent)" : "#8b939e"} strokeWidth={active ? 2 : 0.8} />
          <path d={`M${b.x + 3} ${b.y + b.h - 3}v-8h3v-3h3v-2h2v2h3v3h3v8z`} fill={p.up ? "#101418" : "var(--jack)"} opacity={p.up ? 1 : 0.6} />
          {p.up && <path d={`M${b.x + 6} ${b.y + b.h - 4}h8v-4h-8z`} fill="#6f8fb8" />}
          <Led x={b.x + 3} y={b.y + 3} on={p.up || !p.enabled} color={color} busy={busy} seed={d.id + p.id} />
          <Led x={b.x + b.w - 3} y={b.y + 3} on={!!p.poeW} color={LED_SLOW} busy={0} seed={p.id} />
        </>
      )}
      <rect x={b.x - 1} y={b.y - 1} width={b.w + 2} height={b.h + 2} fill="transparent" />
    </g>
  );
}

const Chassis = ({ g, ears }: { g: Geometry; ears?: boolean }) => (
  <>
    <rect x={0.5} y={g.bodyY + 0.5} width={g.w - 1} height={g.bodyH - 1} rx={4} fill="var(--metal)" stroke="#8b939e66" />
    <rect x={1} y={g.bodyY + 1} width={g.w - 2} height={3} rx={1.5} fill="#ffffff" opacity={0.25} />
    {ears && [10, g.w - 10].flatMap((x) => [g.bodyY + 9, g.bodyY + g.bodyH - 9].map((y) => <circle key={`${x}${y}`} cx={x} cy={y} r={2.4} fill="#8b939e" />))}
  </>
);

function Body({ d, g }: { d: Device; g: Geometry }) {
  const y = g.bodyY, h = g.bodyH, on = d.online;
  const ink = "var(--metal-ink)";
  switch (d.kind) {
    case "switch": case "patch":
      return <><Chassis g={g} ears={g.w >= RACK_W} />{d.kind === "switch"
        ? <><rect x={24} y={y + 14} width={54} height={30} rx={3} fill="#0b1524" /><rect x={29} y={y + 21} width={(44 * Math.min(100, d.cpu ?? 0)) / 100} height={4} rx={2} fill={LED_BLUE} /><rect x={29} y={y + 21} width={44} height={4} rx={2} fill={LED_BLUE} opacity={0.2} /><text x={29} y={y + 38} fontSize={8.5} fill="#cfe3ff">{on ? "ONLINE" : "OFFLINE"}</text></>
        : <text x={24} y={y + 33} fontSize={11} fontWeight={600} fill={ink}>24 × RJ45</text>}</>;
    case "gateway":
      return (
        <><Chassis g={g} ears />
          <circle cx={51} cy={y + h / 2} r={22} fill="#0b1524" /><circle cx={51} cy={y + h / 2} r={18} fill="none" stroke={on ? LED_BLUE : LED_BAD} strokeWidth={2} strokeDasharray="28 12" className="spin-slow" style={{ animationDuration: "9s" }} />
          <text x={51} y={y + h / 2 + 3} fontSize={9} textAnchor="middle" fill="#cfe3ff">{Math.round(d.cpu ?? 0)}%</text>
        </>
      );
    case "modem":
      return <><Chassis g={g} ears={g.w >= RACK_W} />{["PWR", "PON", "LAN", "NET"].map((t, i) => <g key={t}><Led x={34 + i * 27} y={y + 24} r={3} on={on} color={LED_OK} busy={i > 1 ? 5e7 : 0} seed={t} /><text x={34 + i * 27} y={y + 41} fontSize={8.5} textAnchor="middle" fill={ink}>{t}</text></g>)}</>;
    case "proxmox": case "nas": {
      const n = 8, w = d.kind === "nas" ? 40 : 38, busy = d.cpu ?? 0;
      return (
        <>
          {busy > 35 && on && <rect x={-5} y={y - 5} width={g.w + 10} height={h + 10} rx={9} fill="none" stroke="#f47230" strokeWidth={4} className="halo" style={{ animationDuration: `${(3.6 - busy / 45).toFixed(1)}s` }} />}
          <Chassis g={g} ears />
          {Array.from({ length: n }, (_, i) => {
            const cols = d.kind === "nas" ? 8 : 4, bw = d.kind === "nas" ? w : 82, bh = d.kind === "nas" ? h - 16 : (h - 20) / 2;
            const x = 22 + (i % cols) * (bw + 4), by = y + 8 + Math.floor(i / cols) * (bh + 4);
            return (
              <g key={i}>
                <rect x={x} y={by} width={bw} height={bh} rx={2} fill="var(--metal-2)" stroke="#8b939e88" />
                {d.kind === "nas" ? <path d={`M${x + 8} ${by + 10}h${bw - 16}M${x + 8} ${by + 15}h${bw - 16}M${x + 8} ${by + 20}h${bw - 16}`} stroke="#8b939e" /> : <path d={`M${x + 8} ${by + bh / 2 - 3}h${bw - 32}M${x + 8} ${by + bh / 2 + 3}h${bw - 32}`} stroke="#8b939e" />}
                <Led x={x + bw - 7} y={by + bh - 7} on={on} color={LED_OK} busy={i % 3 === 2 ? 0 : 2e5 * (i + 1) * (busy + 5)} seed={`${d.id}${i}`} r={2.1} />
              </g>
            );
          })}
          <circle cx={RACK_W - 68} cy={y + 22} r={6} fill="none" stroke={on ? LED_BLUE : LED_BAD} strokeWidth={2} />
          <g className={on ? "spin-slow" : undefined} style={{ animationDuration: `${(4 - busy / 35).toFixed(1)}s` }}><circle cx={RACK_W - 68} cy={y + 54} r={11} fill="var(--metal-2)" stroke="#8b939e" /><path d={`M${RACK_W - 68} ${y + 54}m0 -9a9 9 0 0 1 4 8zm9 9a9 9 0 0 1 -8 4zm-9 9a9 9 0 0 1 -4 -8zm-9 -9a9 9 0 0 1 8 -4z`} fill="#8b939e" /></g>
        </>
      );
    }
    case "ap":
      return (
        <>
          {on && [0, 1].map((i) => <circle key={i} cx={56} cy={y + 52} r={49 + i * 5} fill="none" stroke={LED_BLUE} strokeWidth={1.5} className="halo" style={{ animationDelay: `${i * 0.7}s` }} />)}
          <circle cx={56} cy={y + 52} r={44} fill="var(--surface)" stroke="#8b939e88" />
          <circle cx={56} cy={y + 52} r={25} fill="none" stroke={on ? LED_BLUE : LED_OFF} strokeWidth={2.5} />
          <text x={56} y={y + 56} fontSize={10} textAnchor="middle" fill="var(--muted)">{d.model.split(" ")[0]}</text>
        </>
      );
    case "docker": case "server":
      return (
        <>
          <rect x={0.5} y={y + 0.5} width={g.w - 1} height={h - 1} rx={9} fill="var(--metal)" stroke="#8b939e66" />
          {d.kind === "docker" ? <g fill="#2496ed">{[[0, 2], [1, 2], [2, 2], [3, 2], [1, 1], [2, 1], [2, 0]].map(([c, r]) => <rect key={`${c}${r}`} x={18 + c * 12} y={y + 14 + r * 11} width={10} height={9} rx={1} />)}</g> : <path d={`M18 ${y + 20}h60M18 ${y + 30}h60M18 ${y + 40}h60`} stroke="#8b939e" strokeWidth={2} />}
          <Led x={92} y={y + 31} r={3} on={on} color={LED_OK} busy={(d.cpu ?? 0) * 1e6} seed={d.id} />
        </>
      );
    case "internet":
      return (
        <>
          <path d="M44 74h84c20 0 33-13 33-29 0-15-12-26-27-27C129 6 116 1 102 1 84 1 71 10 66 23 61 20 56 19 51 19 34 19 20 31 20 47c0 16 11 27 24 27z" fill="var(--surface)" stroke={on ? LED_BLUE : LED_BAD} strokeWidth={2} />
          <text x={90} y={42} fontSize={13} fontWeight={600} textAnchor="middle" fill="var(--ink)">{d.name}</text>
          <text x={90} y={58} fontSize={9.5} textAnchor="middle" fill="var(--muted)">{d.model.slice(0, 24)}</text>
        </>
      );
    default: return null;
  }
}

const SMALL = new Set(["client", "vm", "lxc", "container"]);
const TAG: Record<string, string> = { vm: "VM", lxc: "LXC", container: "CTR" };

export const HardwareNode = memo(function HardwareNode({ data }: NodeProps & { data: HwData }) {
  const { device: d, dim, selected, activePort } = data;
  const g = geometry(d), small = SMALL.has(d.kind);
  return (
    <div className="relative transition-opacity" style={{ width: g.w, height: g.h, opacity: dim ? 0.13 : 1 }}>
      {!small && d.kind !== "internet" && (
        <div className="absolute inset-x-0 top-0 flex h-6 items-center gap-1.5 whitespace-nowrap text-xs">
          <span className={cn("size-2 shrink-0 rounded-full", d.online ? "bg-[#35d07f] shadow-[0_0_6px_#35d07f]" : "bg-[#f0484d] shadow-[0_0_6px_#f0484d]")} />
          <span className="font-semibold">{d.name}</span>
          {g.w > 300 && <span className="truncate text-muted">{d.model}</span>}
          {(d.kind === "proxmox" || d.kind === "nas" || d.kind === "docker") && d.cpu !== null && (
            <span className="ml-auto rounded bg-surface px-1.5 text-[10.5px] font-medium tabular-nums text-muted shadow-sm">CPU {Math.round(d.cpu)}%{d.mem !== null && ` · RAM ${Math.round(d.mem)}%`}</span>
          )}
        </div>
      )}
      {small ? (
        <div className={cn("flex h-full items-center gap-2 rounded-lg border bg-surface px-2.5", selected ? "border-accent ring-2 ring-accent" : "border-line", !d.online && "opacity-55")}>
          <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-md", d.kind === "client" ? "bg-raised text-muted" : d.kind === "container" ? "bg-[#2496ed22] text-[#1c7fd0]" : "bg-[#f4723022] text-[#c95512] dark:text-[#f79a68]")}>
            {d.kind === "client" ? <ClientIcon icon={d.icon} /> : <b className="text-[9px]">{TAG[d.kind]}</b>}
          </span>
          <span className="min-w-0 flex-1"><span className="block truncate text-[11.5px] font-semibold">{d.name}</span>
            <span className="block truncate text-[10px] tabular-nums text-muted">{!d.online ? "Offline" : d.signal !== undefined ? `${d.signal} dBm` : d.cpu !== null ? `CPU ${Math.round(d.cpu)}%` : d.ip}</span></span>
          <span className={cn("size-1.5 shrink-0 rounded-full", d.online ? "bg-[#35d07f]" : "bg-[#f0484d]")} />
        </div>
      ) : (
        <svg width={g.w} height={g.h} className="absolute inset-0 overflow-visible">
          {selected && <rect x={-4} y={g.bodyY - 4} width={g.w + 8} height={g.bodyH + 8} rx={8} fill="none" stroke="var(--accent)" strokeWidth={2} />}
          {d.image ? <image href={d.image} x={0} y={g.bodyY} width={g.w} height={g.bodyH} preserveAspectRatio="xMidYMid slice" /> : <Body d={d} g={g} />}
          {d.ports.map((p) => g.ports[p.id] && (p.media === "rj45" || p.media === "sfp") && d.kind !== "ap" && <PortShape key={p.id} d={d} p={p} b={g.ports[p.id]} active={activePort === p.id} />)}
        </svg>
      )}
      {d.ports.map((p) => {
        const b = g.ports[p.id];
        return b && <Handle key={p.id} id={p.id} type="source" position={Position.Top} isConnectable={false} className="port-handle" style={{ left: b.x + b.w / 2, top: b.y + b.h / 2 }} />;
      })}
    </div>
  );
});

/** Same positions as the handles above, given to React Flow so it can draw cables without measuring. */
export function handlesFor(d: Device) {
  const g = geometry(d);
  return d.ports.filter((p) => g.ports[p.id]).map((p) => {
    const b = g.ports[p.id];
    return { id: p.id, type: "source" as const, position: Position.Top, x: b.x + b.w / 2, y: b.y + b.h / 2, width: 1, height: 1 };
  });
}

export const RackFrame = memo(function RackFrame({ data }: NodeProps & { data: { height: number } }) {
  const w = RACK_W + RACK_PAD * 2, h = data.height;
  return (
    <svg width={w} height={h}>
      <rect x={1} y={1} width={w - 2} height={h - 2} rx={8} fill="var(--surface)" stroke="#8b939e" strokeWidth={2} />
      {[8, w - 30].map((x) => <g key={x}><rect x={x} y={14} width={22} height={h - 28} fill="var(--metal)" stroke="#8b939e66" />{Array.from({ length: Math.floor((h - 40) / 14) }, (_, i) => <rect key={i} x={x + 8} y={24 + i * 14} width={6} height={6} rx={1} fill="var(--jack)" opacity={0.7} />)}</g>)}
    </svg>
  );
});
