"use client";
import { Activity, Boxes, Cloud, Container as ContainerIcon, Database, Eye, EyeOff, Gamepad2, Globe, HardDrive, House, KeyRound, Monitor, Network, PlayCircle, Router, Search, Server, Shield, TriangleAlert, ZoomIn, ZoomOut, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { fmtBps, fmtBytes, fmtDuration, fmtSpeed, type Live } from "@/lib/client";
import type { Container, DockerHost, Guest, PveNode } from "@/lib/types";
import { Button, cn, IconButton, Input, Segmented } from "../ui";
import { flowSeconds } from "./cable";
import { bridgeId, curve, matches, nodeFinder, pct, problems, relations, roleOf, ROLES, storageId, subnetOf, trunk, type Rect, type Role } from "./proxmox";

const ICONS: Record<Role, LucideIcon> = {
  entry: Cloud, network: Shield, security: KeyRound, media: PlayCircle, home: House, games: Gamepad2, monitor: Activity, docker: ContainerIcon, data: Database, desktop: Monitor, other: Server,
};
const BUSY = 100_000; // bits per second worth pointing out
const ZOOMS = [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.15, 1.3, 1.5];
type Tone = "good" | "warn" | "bad" | "off";
const DOT: Record<Tone, string> = { good: "bg-good", warn: "bg-warn", bad: "bg-bad", off: "bg-muted" };

function Bar({ value, className }: { value: number; className?: string }) {
  const v = Math.max(0, Math.min(100, value));
  return <span className={cn("inline-block h-1.5 overflow-hidden rounded-full bg-line", className)}><span className={cn("block h-full rounded-full", v >= 90 ? "bg-bad" : v >= 75 ? "bg-warn" : "bg-good")} style={{ width: `${v}%` }} /></span>;
}
const Heading = ({ children, count }: { children: ReactNode; count?: number }) => <h3 className="mb-1.5 flex gap-2 text-[11px] font-semibold uppercase tracking-wide text-muted">{children}{count !== undefined && <span className="text-ink">{count}</span>}</h3>;

function Chip({ icon: I, tone, pressed, onClick, children }: { icon: LucideIcon; tone: string; pressed?: boolean; onClick?: () => void; children: ReactNode }) {
  const cls = cn("inline-flex min-h-7 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-xs font-medium", tone, pressed && "ring-2 ring-current");
  return onClick ? <button type="button" aria-pressed={pressed} onClick={onClick} className={cls}><I size={13} aria-hidden />{children}</button> : <span className={cls}><I size={13} aria-hidden />{children}</span>;
}

export function ProxmoxMap({ s, onOpen, kiosk }: { s: Live; onOpen: (device: string) => void; kiosk: boolean }) {
  const [group, setGroup] = useState<"host" | "role">("host"), [size, setSize] = useState<"detailed" | "compact">("detailed");
  const [live, setLive] = useState(true), [hidden, setHidden] = useState(false), [query, setQuery] = useState(""), [attention, setAttention] = useState(false);
  const [zoom, setZoom] = useState(1), [hover, setHover] = useState<string | null>(null), [rects, setRects] = useState<Map<string, Rect>>(new Map());
  const root = useRef<HTMLDivElement>(null), scroller = useRef<HTMLDivElement>(null);

  const m = useMemo(() => {
    const nodeOf = nodeFinder(s), role = new Map(s.guests.map((g) => [g.id, roleOf(g.name)]));
    const bridges = new Map<string, { name: string; subnets: Set<string>; gateway: string; guests: number; bps: number }>();
    const bridge = (name: string) => { let b = bridges.get(name); if (!b) bridges.set(name, (b = { name, subnets: new Set(), gateway: "", guests: 0, bps: 0 })); return b; };
    for (const n of s.nodes) for (const b of n.bridges) { const x = bridge(b.name); if (b.cidr) x.subnets.add(subnetOf(b.cidr)); x.gateway ||= b.gateway; }
    for (const g of s.guests) if (g.bridge) { const x = bridge(g.bridge); x.guests++; x.bps += g.netInBps + g.netOutBps; }
    const clusters = [...new Set(s.nodes.map((n) => n.cluster))].map((name) => {
      const nodes = s.nodes.filter((n) => n.cluster === name).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      const shared = new Map(nodes.flatMap((n) => n.storage.filter((d) => d.shared).map((d) => [storageId(n, d.name, true), d])));
      return { name, nodes, shared: [...shared].sort((a, b) => a[1].name.localeCompare(b[1].name)) };
    });
    const uplinks = new Map(s.cables.filter((c) => s.nodes.some((n) => n.id === c.b.device) && c.media !== "virtual").sort((a, b) => a.speed - b.speed).map((c) => [c.b.device, { speed: c.speed, up: c.up, via: s.devices.find((d) => d.id === c.a.device), port: c.a.port }]));
    const guests = [...s.guests].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
    const active = guests.filter((g) => g.netInBps + g.netOutBps > BUSY).sort((a, b) => b.netInBps + b.netOutBps - a.netInBps - a.netOutBps);
    return { nodeOf, role, clusters, uplinks, guests, active, bridges: [...bridges.values()].sort((a, b) => b.guests - a.guests), issues: problems(s), related: relations(s) };
  }, [s]);

  const lit = useMemo(() => {
    if (hover) return m.related(hover);
    if (query.trim()) return matches(s, query);
    return attention ? new Set(m.issues.keys()) : null;
  }, [hover, query, attention, m, s]);

  // Lines are drawn from where the browser put the boxes, so measure again whenever the layout can have changed.
  const layout = [group, size, hidden, zoom, ...s.nodes.map((n) => n.id + n.storage.length), ...s.guests.map((g) => g.id), ...s.dockerHosts.map((h) => h.id), ...s.containers.map((c) => c.id), s.services.length].join();
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      const o = el.getBoundingClientRect(), next = new Map<string, Rect>();
      for (const x of el.querySelectorAll<HTMLElement>("[data-map],[data-box]")) {
        const r = x.getBoundingClientRect();
        next.set(x.dataset.map ?? `box:${x.dataset.box}`, { x: (r.x - o.x) / zoom, y: (r.y - o.y) / zoom, w: r.width / zoom, h: r.height / zoom });
      }
      setRects(next);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [layout, zoom]);

  const fit = () => {
    const box = scroller.current, el = root.current;
    if (box && el) setZoom(Math.max(0.4, Math.min(1.5, (box.clientHeight / (el.getBoundingClientRect().height / zoom)) * 0.98)));
  };
  const step = (by: number) => setZoom((z) => (by > 0 ? ZOOMS.find((x) => x > z + 0.01) : ZOOMS.findLast((x) => x < z - 0.01)) ?? z);

  if (!s.nodes.length) return <div className="p-10 text-center text-muted">No Proxmox nodes yet. Add Proxmox in <Link className="text-accent underline" href="/settings">Settings</Link>.</div>;

  const compact = size === "compact", name = (t: string) => (hidden ? "••••••" : t), dim = (id: string) => lit !== null && !lit.has(id) && "opacity-25";
  const guestTone = (g: Guest): Tone => (g.status === "stopped" ? "off" : g.status === "restarting" || m.issues.has(g.id) ? "warn" : "good");
  const top = Math.max(BUSY, ...m.active.map((g) => g.netInBps + g.netOutBps));

  const tile = (p: { id: string; open: string | null; title: string; right?: string; sub?: ReactNode; sub2?: string; role: Role; tone: Tone; bps?: number }) => {
    const I = ICONS[p.role], busy = live && (p.bps ?? 0) > BUSY;
    return (
      <button key={p.id} type="button" data-map={p.id} onClick={() => p.open && onOpen(p.open)}
        className={cn("relative flex min-w-0 items-center gap-2 overflow-hidden rounded-md border bg-surface text-left transition-opacity", compact ? "h-8 px-1.5" : "h-12 px-2", busy || hover === p.id ? "border-accent/60 bg-accent-soft/60" : "border-line hover:border-accent/60", dim(p.id))}>
        <span className="relative shrink-0"><span className={cn("flex items-center justify-center rounded text-white", compact ? "size-5" : "size-7", p.tone === "off" && "opacity-40")} style={{ background: ROLES[p.role][1] }}><I size={compact ? 12 : 16} aria-hidden /></span>
          <span className={cn("absolute -right-1 -top-1 size-2.5 rounded-full border-2 border-surface", DOT[p.tone])} /></span>
        <span className="min-w-0 flex-1 leading-tight"><span className="block truncate font-medium">{name(p.title)}</span>{!compact && p.sub && <span className="block truncate text-[11px] text-muted">{p.sub}</span>}</span>
        {(p.right || p.sub2) && <span className="shrink-0 text-right text-[11px] leading-tight text-muted tabular-nums"><span className="block">{p.right}</span>{!compact && p.sub2 && <span className="block">{hidden ? "•••" : p.sub2}</span>}</span>}
        {busy && <span className="absolute bottom-0 left-0 h-0.5 bg-accent" style={{ width: `${Math.max(6, (p.bps! / top) * 100)}%` }} />}
      </button>
    );
  };
  const guestTile = (g: Guest, showNode?: boolean) => {
    const bps = g.netInBps + g.netOutBps, issue = m.issues.get(g.id)?.[0];
    const sub = g.status !== "running" ? (g.status === "stopped" ? "Stopped" : "Restarting") : issue ? <span className="text-warn">{issue}</span> : live && bps > BUSY ? <span className="text-accent">↓ {fmtBps(g.netInBps)} ↑ {fmtBps(g.netOutBps)}</span> : showNode ? name(g.node) : null;
    return tile({ id: g.id, open: g.id, title: g.name, right: `${g.type === "vm" ? "VM" : "CT"} ${g.vmid}`, sub2: g.ip, sub, role: m.role.get(g.id)!, tone: guestTone(g), bps });
  };
  const containerTile = (c: Container) => tile({
    id: c.id, open: c.id, title: c.name, sub: m.issues.get(c.id) ? <span className="text-warn">{m.issues.get(c.id)![0]}</span> : c.ports.length ? c.ports.map((p) => `:${p}`).join(", ") : c.status === "exited" ? "Stopped" : null,
    role: roleOf(c.name), tone: c.status === "exited" ? "off" : m.issues.has(c.id) ? "warn" : "good",
  });
  const storage = (id: string, d: PveNode["storage"][number]) => (
    <div key={id} data-map={id} className={cn("flex h-8 min-w-0 items-center gap-2 rounded-md border border-line bg-surface px-2 transition-opacity", hover === id && "border-accent/60", dim(id))}>
      <HardDrive size={13} className="shrink-0 text-muted" aria-hidden /><span className="min-w-0 flex-1 truncate">{name(d.name)} <span className="text-[11px] text-muted">{fmtBytes(d.total)}</span></span>
      <Bar value={pct(d.used, d.total)} className="w-10 shrink-0" /><span className="w-8 shrink-0 text-right text-xs tabular-nums text-muted">{Math.round(pct(d.used, d.total))}%</span>
    </div>
  );
  const cols = compact ? "grid gap-1.5 grid-cols-[repeat(auto-fill,minmax(150px,1fr))]" : "grid gap-2 grid-cols-[repeat(auto-fill,minmax(205px,1fr))]";
  const entry = m.guests.filter((g) => m.role.get(g.id) === "entry");

  const nodeCard = (n: PveNode) => {
    const own = m.guests.filter((g) => m.nodeOf(g)?.id === n.id), here = own.filter((g) => m.role.get(g.id) !== "entry"), mem = pct(n.memUsed, n.memTotal);
    const local = n.storage.filter((d) => !d.shared).sort((a, b) => a.name.localeCompare(b.name)), nvme = n.disks.filter((d) => /nvme/i.test(d.type)).length, rest = n.disks.length - nvme;
    const issues = m.issues.get(n.id);
    return (
      <section key={n.id} data-box={n.id} aria-label={name(n.name)} className={cn("flex min-w-0 flex-col rounded-lg border bg-raised", issues ? "border-warn/60" : "border-line")}>
        <button type="button" data-map={n.id} onClick={() => onOpen(n.id)} className={cn("rounded-t-lg border-b border-line px-3 py-2 text-left transition-opacity hover:bg-accent-soft/50", hover === n.id && "bg-accent-soft", dim(n.id))}>
          <span className="flex items-center gap-2"><Boxes size={16} className="text-[#d9620b]" aria-hidden /><span className="truncate text-sm font-semibold">{name(n.name)}</span><span className={cn("size-2 shrink-0 rounded-full", n.online ? "bg-good" : "bg-bad")} />
            <span className="ml-auto flex shrink-0 items-center gap-3 text-xs">{live && <span className="font-medium text-accent tabular-nums">{fmtBps(n.netInBps + n.netOutBps)}</span>}<span className="rounded border border-line bg-surface px-1.5 py-0.5">{own.length} {own.length === 1 ? "guest" : "guests"}</span></span></span>
          <span className="mt-1 flex flex-wrap items-center gap-x-3 text-[11px] text-muted tabular-nums"><span className="mr-auto">{n.online ? `${n.cores} cores · ${fmtBytes(n.memTotal)}${n.version ? ` · PVE ${n.version}` : ""}` : "Offline"}</span>
            <span className="flex items-center gap-1.5">CPU <Bar value={n.cpu} className="w-9" /> {Math.round(n.cpu)}%</span><span className="flex items-center gap-1.5">Memory <Bar value={mem} className="w-9" /> {Math.round(mem)}%</span></span>
          {issues && <span className="mt-1 flex items-center gap-1 text-[11px] font-medium text-warn"><TriangleAlert size={12} aria-hidden />{issues.join(" · ")}</span>}
        </button>
        <div className="flex-1 space-y-3 p-3">
          {(["vm", "lxc"] as const).map((t) => { const list = here.filter((g) => g.type === t); return !!list.length && <div key={t}><Heading count={list.length}>{t === "vm" ? "Virtual machines" : "LXC containers"}</Heading><div className={cols}>{list.map((g) => guestTile(g))}</div></div>; })}
          {!own.length && <p className="text-xs text-muted">{n.cores ? "Nothing runs here." : "Proxmox sent only this node's name. Give the API token itself the PVEAuditor role on path /, or turn off its Privilege Separation."}</p>}
        </div>
        {!compact && !!local.length && <div className="border-t border-line p-3"><Heading>Storage</Heading><div className={cols}>{local.map((d) => storage(storageId(n, d.name, false), d))}</div></div>}
        {!compact && !!n.disks.length && <p className="flex justify-between border-t border-line px-3 py-1.5 text-[11px] text-muted"><span>Disks: {[nvme && `${nvme} NVMe`, rest && `${rest} other`].filter(Boolean).join(", ")}</span><span className={n.disks.every((d) => d.healthy) ? "" : "font-medium text-bad"}>{n.disks.every((d) => d.healthy) ? "Healthy" : "A disk is failing"}</span></p>}
      </section>
    );
  };
  const dockerCard = (h: DockerHost) => {
    const list = s.containers.filter((c) => c.hostId === h.id).sort((a, b) => a.name.localeCompare(b.name)), stacks = [...new Set(list.map((c) => c.stack))].sort((a, b) => Number(!a) - Number(!b) || a.localeCompare(b));
    const g = s.guests.find((x) => x.id === h.guestId), open = s.devices.some((d) => d.id === h.id) ? h.id : h.guestId;
    return (
      <section key={h.id} data-box={h.id} aria-label={name(h.name)} className="flex min-w-0 flex-col rounded-lg border border-line bg-raised">
        <button type="button" data-map={h.id} onClick={() => open && onOpen(open)} className={cn("rounded-t-lg border-b border-line px-3 py-2 text-left transition-opacity hover:bg-accent-soft/50", hover === h.id && "bg-accent-soft", dim(h.id))}>
          <span className="flex items-center gap-2"><ContainerIcon size={16} className="text-[#0a6cab]" aria-hidden /><span className="truncate text-sm font-semibold">{name(h.name)}</span><span className={cn("size-2 shrink-0 rounded-full", h.online ? "bg-good" : "bg-bad")} /><span className="ml-auto shrink-0 rounded border border-line bg-surface px-1.5 py-0.5 text-xs">{list.length} {list.length === 1 ? "container" : "containers"}</span></span>
          <span className="mt-1 block truncate text-[11px] text-muted">Docker {h.version}{g && ` · runs in ${g.type === "vm" ? "VM" : "CT"} ${g.vmid} on ${name(g.node)}`}</span>
        </button>
        <div className="space-y-3 p-3">{stacks.map((k) => <div key={k}><Heading count={list.filter((c) => c.stack === k).length}>{k ? name(k) : "Containers"}</Heading><div className={cols}>{list.filter((c) => c.stack === k).map(containerTile)}</div></div>)}</div>
      </section>
    );
  };

  // ---- lines ----
  const bar = rects.get("box:bar"), byHost = group === "host";
  const boxes = [...s.nodes, ...s.dockerHosts].flatMap(({ id }) => { const rect = rects.get(`box:${id}`); return rect ? [{ id, rect }] : []; });
  const lines = byHost && bar && boxes.length ? trunk(bar, boxes, 14) : null;
  const flowOf = (id: string) => { const n = s.nodes.find((x) => x.id === id); return n ? n.netInBps + n.netOutBps : s.guests.filter((g) => g.id === s.dockerHosts.find((h) => h.id === id)?.guestId).reduce((a, g) => a + g.netInBps + g.netOutBps, 0); };
  const link = (a: string, b: string) => { const p = rects.get(a), q = rects.get(b); return p && q ? curve(p, q).d : null; };
  const uplines = [link("internet", "box:entry"), entry.length ? link("box:entry", "box:bar") : link("internet", "box:bar"), link("gateway", "box:bar")].filter(Boolean) as string[];
  // Lines to things inside the same box are kept faint, because they run over other tiles.
  const own = hover ? rects.get(`box:${hover}`) : undefined, inside = (r: Rect) => !!own && r.x >= own.x && r.y >= own.y && r.x + r.w <= own.x + own.w && r.y + r.h <= own.y + own.h;
  const from = hover ? rects.get(hover) : undefined, ties = from ? [...lit!].filter((id) => id !== hover && rects.has(id)).map((id) => ({ id, faint: inside(rects.get(id)!), ...curve(from, rects.get(id)!) })) : [];

  // ---- footer ----
  const info = (): ReactNode[] | null => {
    if (!hover) return null;
    const issues = m.issues.get(hover) ?? [], warn = issues.length ? [<b key="w" className="text-warn">{issues.join(" · ")}</b>] : [];
    const n = s.nodes.find((x) => x.id === hover), g = s.guests.find((x) => x.id === hover), c = s.containers.find((x) => x.id === hover), h = s.dockerHosts.find((x) => x.id === hover);
    if (n) { const u = m.uplinks.get(n.id); return [name(n.name), "Proxmox node", ...warn, `CPU ${Math.round(n.cpu)}%`, `Memory ${Math.round(pct(n.memUsed, n.memTotal))}%`, `Network ↓ ${fmtBps(n.netInBps)} ↑ ${fmtBps(n.netOutBps)}`, n.ip && name(n.ip), u && `${name(u.via?.name ?? "")} ${u.via?.ports.find((p) => p.id === u.port)?.name ?? u.port}, ${fmtSpeed(u.speed)}`, n.uptimeS > 0 && `Up ${fmtDuration(n.uptimeS)}`]; }
    if (g) return [name(g.name), `${g.type === "vm" ? "VM" : "LXC"} ${g.vmid} on ${name(g.node)}`, ...warn, g.status === "running" ? `CPU ${Math.round(g.cpu)}% of ${g.cores} cores` : "Stopped", `Memory ${fmtBytes(g.memUsed)} of ${fmtBytes(g.memTotal)}`, `Network ↓ ${fmtBps(g.netInBps)} ↑ ${fmtBps(g.netOutBps)}`, `Disk ${fmtBytes(g.diskReadBps)}/s read, ${fmtBytes(g.diskWriteBps)}/s write`, g.ip && name(g.ip), g.bridge && `${g.bridge}${g.vlan !== null ? `, VLAN ${g.vlan}` : ""}`];
    if (c) return [name(c.name), c.image, ...warn, c.status === "running" ? "Running" : c.status === "exited" ? "Stopped" : "Restarting", c.cpu !== null && `CPU ${c.cpu.toFixed(1)}%`, c.memUsed !== null && `Memory ${fmtBytes(c.memUsed)}`, `On ${name(c.hostName)}`];
    if (h) return [name(h.name), `Docker ${h.version}`, ...warn, `${h.images} images`, `${h.volumes} volumes`];
    const d = s.nodes.flatMap((x) => x.storage.map((y) => ({ id: storageId(x, y.name, y.shared), y }))).find((x) => x.id === hover)?.y;
    if (d) return [name(d.name), `${d.shared ? "Shared storage" : "Storage"}, ${d.type}`, ...warn, `${fmtBytes(d.used)} of ${fmtBytes(d.total)} used`];
    const b = m.bridges.find((x) => bridgeId(x.name) === hover);
    return b ? [b.name, "Network bridge", ...[...b.subnets].map(name), `${b.guests} guests`, fmtBps(b.bps)] : null;
  };
  const details = info()?.filter(Boolean), busiest = m.active[0], gateway = m.bridges.find((b) => b.gateway)?.gateway, online = s.internet.isp || s.internet.online;

  return (
    <div className="flex h-full flex-col">
      {!kiosk && <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-4 py-2">
        {m.issues.size > 0 ? <Chip icon={TriangleAlert} tone="bg-warn-soft text-warn" pressed={attention} onClick={() => setAttention(!attention)}>{m.issues.size} need attention</Chip> : <Chip icon={Activity} tone="bg-good-soft text-good">All good</Chip>}
        {live && busiest && <Chip icon={Activity} tone="bg-accent-soft text-accent" onClick={() => onOpen(busiest.id)}>Busiest: {name(busiest.name)}, {fmtBps(busiest.netInBps + busiest.netOutBps)}</Chip>}
        <div className="relative ml-auto w-44"><Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" aria-hidden /><Input className="w-full pl-8" type="search" aria-label="Search the map" placeholder="Search the map" value={query} onChange={(e) => setQuery(e.target.value)} /></div>
        <Segmented label="Group" value={group} onChange={setGroup} options={[["host", "By host"], ["role", "By role"]]} />
        <Segmented label="Detail" value={size} onChange={setSize} options={[["detailed", "Detailed"], ["compact", "Compact"]]} />
        <Button aria-pressed={live} onClick={() => setLive(!live)}><Activity size={14} />{live ? "Hide traffic" : "Show traffic"}</Button>
        <Button aria-pressed={hidden} onClick={() => setHidden(!hidden)}>{hidden ? <Eye size={14} /> : <EyeOff size={14} />}{hidden ? "Show names" : "Hide names"}</Button>
        <div className="flex items-center"><IconButton label="Zoom out" onClick={() => step(-1)}><ZoomOut size={15} /></IconButton><button type="button" onClick={() => setZoom(1)} title="Back to 100%" className="w-11 text-center text-xs tabular-nums">{Math.round(zoom * 100)}%</button><IconButton label="Zoom in" onClick={() => step(1)}><ZoomIn size={15} /></IconButton><Button onClick={fit}>Fit</Button></div>
      </div>}
      <div ref={scroller} className="min-h-0 flex-1 overflow-auto bg-[var(--canvas)]">
        <div ref={root} style={{ zoom }} className="relative mx-auto min-w-[340px] max-w-[1720px] px-8 py-5"
          onMouseOver={(e) => setHover((e.target as Element).closest<HTMLElement>("[data-map]")?.dataset.map ?? null)} onMouseLeave={() => setHover(null)}
          onFocus={(e) => { if (e.target.matches(":focus-visible")) setHover(e.target.closest<HTMLElement>("[data-map]")?.dataset.map ?? null); }} onBlur={() => setHover(null)}>
          <svg aria-hidden className="pointer-events-none absolute inset-0 size-full">
            <g fill="none" stroke="var(--accent)" strokeWidth={1.6} strokeDasharray="5 4" opacity={lit ? 0.25 : 0.7}>{uplines.map((d) => <path key={d} d={d} />)}</g>
          </svg>
          <div className="relative flex flex-wrap items-center justify-center gap-x-14 gap-y-4">
            <div data-map="internet" className={cn("flex h-12 w-52 items-center gap-2 rounded-lg border border-dashed border-line bg-surface px-3 leading-tight transition-opacity", dim("internet"))}><Globe size={18} className={online ? "text-accent" : "text-muted"} aria-hidden /><span className="min-w-0"><span className="block font-medium">Internet</span><span className="block truncate text-[11px] text-muted">{s.internet.online ? `↓ ${fmtBps(s.internet.downBps)} ↑ ${fmtBps(s.internet.upBps)}` : online ? "Offline" : "Not monitored"}</span></span></div>
            {!!entry.length && <section data-box="entry" aria-label="Ways in" className="min-w-0 rounded-lg border border-line bg-raised p-3"><Heading count={entry.length}>Ways in</Heading><div className={cn("grid gap-2", entry.length > 1 && "sm:grid-cols-2")}>{entry.map((g) => <div key={g.id} className="grid w-60">{guestTile(g, true)}</div>)}</div></section>}
            {gateway && <div data-map="gateway" className={cn("flex h-12 w-52 items-center gap-2 rounded-lg border border-dashed border-line bg-surface px-3 leading-tight transition-opacity", dim("gateway"))}><Router size={18} className="text-muted" aria-hidden /><span className="min-w-0"><span className="block truncate font-medium">{name(s.gateway.name || gateway)}</span><span className="block truncate text-[11px] text-muted">{s.gateway.name ? name(gateway) : "Default gateway"}</span></span></div>}
          </div>
          <div className="relative mt-9 flex justify-center"><div data-box="bar" className="flex flex-wrap justify-center gap-2">
            {m.bridges.map((b) => <div key={b.name} data-map={bridgeId(b.name)} className={cn("flex min-h-7 items-center gap-2 rounded-full border border-accent/50 bg-accent-soft px-3 text-xs font-medium transition-opacity", dim(bridgeId(b.name)))}><Network size={13} className="text-accent" aria-hidden />{[b.name, ...[...b.subnets].map(name), `${b.guests} connected`, live && b.bps > 0 && fmtBps(b.bps)].filter(Boolean).join(" · ")}</div>)}
          </div></div>

          {byHost ? <>
            {m.clusters.map((c) => (
              <section key={c.name} aria-label={c.name ? `Cluster ${name(c.name)}` : "Proxmox"} className="mt-11 rounded-xl border border-dashed border-muted/40 p-3">
                <Heading>{c.name ? <>{name(c.name)} · Proxmox cluster · {c.nodes.length} nodes</> : "Proxmox"}</Heading>
                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,440px),1fr))] gap-x-3 gap-y-11">{c.nodes.map(nodeCard)}</div>
                {!compact && !!c.shared.length && <div className="mt-3"><Heading>Shared storage</Heading><div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,300px),1fr))] gap-2">{c.shared.map(([id, d]) => storage(id, d))}</div></div>}
              </section>
            ))}
            {!!s.dockerHosts.length && <div className="mt-12 grid grid-cols-[repeat(auto-fit,minmax(min(100%,440px),1fr))] items-start gap-x-3 gap-y-11 px-3">{s.dockerHosts.map(dockerCard)}</div>}
          </> : (
            <div className="mt-8 gap-3 [columns:440px]">
              {(Object.keys(ROLES) as Role[]).filter((r) => r !== "entry").map((r) => {
                const gs = m.guests.filter((g) => m.role.get(g.id) === r), cs = s.containers.filter((c) => roleOf(c.name) === r || (r === "network" && roleOf(c.name) === "entry"));
                return !!(gs.length + cs.length) && <section key={r} aria-label={ROLES[r][0]} className="mb-3 break-inside-avoid rounded-lg border border-line bg-raised p-3"><Heading count={gs.length + cs.length}>{ROLES[r][0]}</Heading><div className={cols}>{gs.map((g) => guestTile(g, true))}{cs.map(containerTile)}</div></section>;
              })}
            </div>
          )}
          {!!s.services.length && <section aria-label="Checks" className="mx-auto mt-6 max-w-3xl rounded-lg border border-line bg-raised p-3"><Heading count={s.services.length}>Checks</Heading><div className={cols}>
            {s.services.map((c) => <div key={c.id} data-map={`ck:${c.id}`} className={cn("flex h-10 min-w-0 items-center gap-2 rounded-md border border-line bg-surface px-2 leading-tight transition-opacity", dim(`ck:${c.id}`))}><span className={cn("size-2 shrink-0 rounded-full", c.status === "up" ? "bg-good" : c.status === "down" ? "bg-bad" : "bg-muted")} /><span className="min-w-0 flex-1"><span className="block truncate font-medium">{name(c.name)}</span><span className="block truncate text-[11px] text-muted">{c.kind.toUpperCase()}{c.status === "down" ? `, down: ${c.detail}` : c.latencyMs !== null ? `, ${Math.round(c.latencyMs)} ms` : ""}</span></span></div>)}
          </div></section>}

          {/* The trunk runs over the cluster frame but stops at each box, so it never covers text. */}
          <svg aria-hidden className="pointer-events-none absolute inset-0 size-full">
            {lines && <g fill="none" stroke="var(--accent)" strokeWidth={2} strokeLinejoin="round" opacity={lit ? 0.25 : 0.85}>
              <path d={lines.bus} />
              {lines.drops.map((d) => {
                const u = m.uplinks.get(d.id), secs = live ? flowSeconds(flowOf(d.id)) : 0, text = u ? (u.up ? fmtSpeed(u.speed).replace(" Gbps", "G").replace(" Mbps", "M") : "Link down") : "", color = u && !u.up ? "var(--bad)" : undefined;
                return <g key={d.id}><path d={`M${d.x} ${d.y1}V${d.y2}`} stroke={color} />{secs > 0 && <path d={`M${d.x} ${d.y1}V${d.y2}`} stroke="var(--surface)" strokeWidth={1.4} className="cable-flow" style={{ animationDuration: `${secs}s` }} />}
                  {text && <text x={d.x + 7} y={d.y1 + 13} stroke="none" fill={color ?? "var(--muted)"} fontSize={11} fontWeight={600}>{text}</text>}</g>;
              })}
            </g>}
            <g fill="none" stroke="var(--accent)" strokeWidth={1.6}>{ties.map((t) => <g key={t.id}><path d={t.d} opacity={t.faint ? 0.3 : 0.75} /><circle cx={t.x} cy={t.y} r={3} fill="var(--accent)" /></g>)}</g>
          </svg>
        </div>
      </div>
      {!kiosk && <p className="flex h-8 shrink-0 items-center gap-3 overflow-hidden whitespace-nowrap border-t border-line bg-surface px-4 text-xs text-muted">
        {details ? details.map((x, i) => <span key={i} className={i ? "" : "font-semibold text-ink"}>{x}</span>) : "Point at anything to see what it's connected to. Click a machine for details."}
      </p>}
    </div>
  );
}
