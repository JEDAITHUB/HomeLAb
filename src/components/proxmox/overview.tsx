"use client";
import { ChevronRight, Play, RotateCw, Search, Square } from "lucide-react";
import { Fragment, useMemo, useState, type ReactNode } from "react";
import { act, fmtAgo, fmtBps, fmtBytes, fmtDuration, useSession, type Live } from "@/lib/client";
import type { HistoryRange } from "@/lib/proxmox";
import type { Guest, PveNode } from "@/lib/types";
import { nodeFinder, problems } from "../topology/proxmox";
import { Badge, Button, cn, Input, Row, Segmented, Select } from "../ui";
import { History } from "./history";
import { Dot, fmtSize, Grid, isOld, OpenLink, Panel, pct, tagColor, Usage, type Col, type Sort } from "./parts";

type Key = "name" | "type" | "id" | "cpu" | "mem" | "disk" | "uptime" | "backup" | "net" | "io";
const VALUE: Record<Key, (g: Guest) => number | string> = {
  name: (g) => g.name.toLowerCase(), type: (g) => g.type, id: (g) => g.vmid, cpu: (g) => g.cpu, mem: (g) => pct(g.memUsed, g.memTotal), disk: (g) => (g.diskUsed === null ? -1 : pct(g.diskUsed, g.diskTotal)),
  uptime: (g) => g.uptimeS, backup: (g) => g.lastBackup?.at ?? "", net: (g) => g.netInBps + g.netOutBps, io: (g) => g.diskReadBps + g.diskWriteBps,
};
const COLS: Col<Key>[] = [
  { key: "name", label: "Name" }, { key: "type", label: "Type" }, { key: "id", label: "ID", className: "hidden md:table-cell" }, { key: "cpu", label: "CPU", className: "w-[11%]" }, { key: "mem", label: "Memory", className: "w-[14%]" }, { key: "disk", label: "Disk", className: "w-[14%]" },
  { key: "uptime", label: "Uptime", className: "hidden lg:table-cell" }, { key: "backup", label: "Backup" }, { label: "Tags", className: "hidden xl:table-cell" }, { key: "net", label: "Network", className: "hidden lg:table-cell" }, { key: "io", label: "Disk activity", className: "hidden 2xl:table-cell" },
];
const RANGES = [["1h", "1h"], ["12h", "12h"], ["24h", "24h"], ["7d", "7d"]] as const;

export function Overview({ s }: { s: Live }) {
  const [q, setQ] = useState(""), [type, setType] = useState<"all" | "vm" | "lxc">("all"), [state, setState] = useState<"all" | "running" | "attention" | "stopped">("all"), [filter, setFilter] = useState("");
  const [grouped, setGrouped] = useState<"host" | "list">("host"), [sort, setSort] = useState<Sort<Key>>({ key: "type", down: false }), [range, setRange] = useState<HistoryRange>("1h"), [open, setOpen] = useState<Set<string>>(new Set());
  const bad = useMemo(() => problems(s), [s]), nodeOf = useMemo(() => nodeFinder(s), [s]);
  const toggle = (id: string) => setOpen((o) => { const n = new Set(o); if (!n.delete(id)) n.add(id); return n; });

  const is = { all: () => true, running: (g: Guest) => g.status !== "stopped", attention: (g: Guest) => bad.has(g.id), stopped: (g: Guest) => g.status === "stopped" };
  const text = q.trim().toLowerCase(), [kind, value] = [filter.slice(0, 1), filter.slice(2)];
  const base = s.guests.filter((g) => (!text || [g.name, g.vmid, g.node, g.status, g.ip, ...g.tags].some((v) => String(v).toLowerCase().includes(text))) && (kind === "n" ? nodeOf(g)?.id === value : kind === "t" ? g.tags.includes(value) : true));
  const typed = base.filter((g) => type === "all" || g.type === type), stated = base.filter(is[state]);
  const by = VALUE[sort.key], dir = sort.down ? -1 : 1;
  const rows = typed.filter(is[state]).sort((a, b) => { const x = by(a), y = by(b); return x < y ? -dir : x > y ? dir : a.name.localeCompare(b.name); });
  const nodes = [...s.nodes].sort((a, b) => a.name.localeCompare(b.name)), tags = [...new Set(s.guests.flatMap((g) => g.tags))].sort();
  const groups = grouped === "list" ? [{ node: undefined, list: rows }] : [...nodes.map((n) => ({ node: n as PveNode | undefined, list: rows.filter((g) => nodeOf(g)?.id === n.id) })), { node: undefined, list: rows.filter((g) => !nodeOf(g)) }].filter((g) => g.list.length);
  const line = (g: Guest) => <GuestRow key={g.id} g={g} node={nodeOf(g)} issues={bad.get(g.id)} open={open.has(g.id)} onToggle={() => toggle(g.id)} range={range} showNode={grouped === "list"} />;

  return (
    <>
      <Nodes s={s} nodes={nodes} bad={bad} nodeOf={nodeOf} open={open} toggle={toggle} range={range} />
      <div className="space-y-2 rounded-lg border border-line bg-surface p-3">
        <label className="relative block"><span className="sr-only">Search VMs and containers</span><Search size={15} className="absolute left-3 top-2.5 text-muted" /><Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, ID, node, status, IP address or tag" className="w-full pl-9" /></label>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented label="Type" value={type} onChange={setType} options={[["all", `All ${stated.length}`], ["vm", `VMs ${stated.filter((g) => g.type === "vm").length}`], ["lxc", `LXCs ${stated.filter((g) => g.type === "lxc").length}`]]} />
          <Segmented label="Status" value={state} onChange={setState} options={[["all", `All ${typed.length}`], ["running", `Running ${typed.filter(is.running).length}`], ["attention", `Attention ${typed.filter(is.attention).length}`], ["stopped", `Stopped ${typed.filter(is.stopped).length}`]]} />
          <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
            <Select aria-label="Filter by node or tag" value={filter} onChange={(e) => setFilter(e.target.value)} className="w-40"><option value="">Any node or tag</option><optgroup label="Node">{nodes.map((n) => <option key={n.id} value={`n:${n.id}`}>{n.name}</option>)}</optgroup>{!!tags.length && <optgroup label="Tag">{tags.map((t) => <option key={t} value={`t:${t}`}>{t}</option>)}</optgroup>}</Select>
            <Segmented label="Layout" value={grouped} onChange={setGrouped} options={[["host", "By host"], ["list", "List"]]} />
            <span className="flex items-center gap-1.5 text-xs text-muted">History<Segmented label="History period" value={range} onChange={setRange} options={RANGES} /></span>
          </div>
        </div>
      </div>
      <Panel title="Guests" count={rows.length} aside={<span className="hidden text-xs text-muted sm:inline">Click a row for details, history and power controls</span>}>
        <Grid cols={COLS} sort={sort} onSort={setSort} empty={!rows.length && (s.guests.length ? "Nothing matches these filters." : "No VMs or containers found. Check that the Proxmox token has the PVEAuditor role and that Privilege Separation is off.")}>
          {groups.map(({ node, list }, i) => (
            <tbody key={node?.id ?? `rest-${i}`}>
              {grouped === "host" && <tr className="bg-accent-soft/50"><td colSpan={COLS.length}><span className="flex items-center gap-2 font-semibold"><Dot tone={!node ? "off" : node.online ? "good" : "bad"} label={node?.online ? "Online" : "Offline"} />{node?.name ?? "Other"}{node && <OpenLink href={node.webUrl} name={node.name} />}{node?.cluster && <Badge tone="accent">{node.cluster}</Badge>}<span className="text-xs font-normal text-muted">{list.length}</span></span></td></tr>}
              {list.map(line)}
            </tbody>
          ))}
        </Grid>
      </Panel>
    </>
  );
}

function Expander({ name, open, onToggle, children }: { name: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  return <span className="flex items-center gap-2"><button type="button" aria-expanded={open} aria-label={`Details for ${name}`} onClick={(e) => { e.stopPropagation(); onToggle(); }} className="rounded p-0.5 text-muted hover:text-ink"><ChevronRight size={14} className={cn("transition-transform", open && "rotate-90")} /></button>{children}</span>;
}

function Nodes({ s, nodes, bad, nodeOf, open, toggle, range }: { s: Live; nodes: PveNode[]; bad: Map<string, string[]>; nodeOf: (g: Guest) => PveNode | undefined; open: Set<string>; toggle: (id: string) => void; range: HistoryRange }) {
  const temps = nodes.some((n) => n.cpuTempC !== null), clusters = [...new Set(nodes.map((n) => n.cluster).filter(Boolean))];
  const cols: Col<string>[] = [{ label: "Node" }, { label: "Version", className: "hidden md:table-cell" }, { label: "CPU", className: "w-[17%]" }, { label: "Memory", className: "w-[20%]" }, { label: "Disk", className: "w-[20%]" }, ...(temps ? [{ label: "Temp", className: "hidden md:table-cell" }] : []), { label: "Uptime", className: "hidden sm:table-cell" }, { label: "VMs" }, { label: "LXCs" }];
  return (
    <Panel title="Nodes" count={nodes.length} aside={!!clusters.length && <span className="text-xs text-muted">Cluster {clusters.join(", ")}</span>}>
      <Grid cols={cols}>
        <tbody>{nodes.map((n) => {
          const own = s.guests.filter((g) => nodeOf(g)?.id === n.id), issues = bad.get(n.id), on = open.has(n.id);
          return (
            <Fragment key={n.id}>
              <tr className="cursor-pointer hover:bg-raised" onClick={() => toggle(n.id)}>
                <td><Expander name={n.name} open={on} onToggle={() => toggle(n.id)}><Dot tone={!n.online ? "bad" : issues ? "warn" : "good"} label={issues?.join(", ") ?? "Online"} /><span className="font-medium">{n.name}</span><OpenLink href={n.webUrl} name={n.name} /></Expander></td>
                <td className="hidden md:table-cell"><Badge>{n.version || "–"}</Badge></td>
                <td><Usage label={`${n.name} CPU`} value={n.cpu} /></td>
                <td><Usage label={`${n.name} memory`} value={pct(n.memUsed, n.memTotal)} detail={`${fmtSize(n.memUsed)}/${fmtSize(n.memTotal)}`} /></td>
                <td>{n.rootTotal ? <Usage label={`${n.name} system disk`} value={pct(n.rootUsed, n.rootTotal)} detail={`${fmtSize(n.rootUsed)}/${fmtSize(n.rootTotal)}`} /> : "–"}</td>
                {temps && <td className={cn("hidden tabular-nums md:table-cell", (n.cpuTempC ?? 0) >= 80 ? "text-bad" : "text-good")}>{n.cpuTempC === null ? "–" : `${n.cpuTempC.toFixed(0)} °C`}</td>}
                <td className="hidden whitespace-nowrap tabular-nums sm:table-cell">{fmtDuration(n.uptimeS)}</td>
                <td><Badge tone="accent">{own.filter((g) => g.type === "vm").length}</Badge></td><td><Badge tone="good">{own.filter((g) => g.type === "lxc").length}</Badge></td>
              </tr>
              {on && <tr><td colSpan={cols.length} className="bg-raised"><div className="space-y-3 p-1">
                {issues && <p className="text-warn">{issues.join(", ")}</p>}
                <dl className="grid gap-x-10 sm:grid-cols-2 xl:grid-cols-3">
                  <Row label="Address">{n.ip || "–"}</Row><Row label="Load">{n.load.map((l) => l.toFixed(2)).join(" / ") || "–"}</Row><Row label="CPU cores">{n.cores}</Row>
                  <Row label="Network">{fmtBps(n.netInBps)} in, {fmtBps(n.netOutBps)} out</Row><Row label="Bridges">{n.bridges.map((b) => b.name).join(", ") || "–"}</Row>
                  <Row label="Disks">{n.disks.length ? `${n.disks.length}, ${n.disks.every((d) => d.healthy) ? "all healthy" : "one is failing"}` : "–"}</Row>
                  {n.nvmeTempC !== null && <Row label="NVMe temperature">{n.nvmeTempC.toFixed(0)} °C</Row>}
                </dl>
                {n.online && <History id={n.id} range={range} />}
              </div></td></tr>}
            </Fragment>
          );
        })}</tbody>
      </Grid>
    </Panel>
  );
}

export function BackupBadge({ g }: { g: Guest }) {
  const b = g.lastBackup, old = !!b && isOld(b.at);
  return <Badge tone={!b || (b.ok && old) ? "warn" : b.ok ? "good" : "bad"}>{!b ? "None found" : `${b.ok ? "" : "Failed "}${fmtAgo(b.at)}`}</Badge>;
}

function GuestRow({ g, node, issues, open, onToggle, range, showNode }: { g: Guest; node?: PveNode; issues?: string[]; open: boolean; onToggle: () => void; range: HistoryRange; showNode: boolean }) {
  const off = g.status === "stopped", busy = (v: number, limit: number) => v >= limit && "font-semibold";
  return (
    <>
      <tr className={cn("cursor-pointer hover:bg-raised", off && "text-muted")} onClick={onToggle}>
        <td><div className={cn(!showNode && "sm:pl-3")}><Expander name={g.name} open={open} onToggle={onToggle}><Dot tone={off ? "off" : issues || g.status === "restarting" ? "warn" : "good"} label={off ? "Stopped" : g.status === "restarting" ? "Restarting" : issues?.join(", ") ?? "Running"} /><span className="whitespace-nowrap font-medium">{g.name}</span>{showNode && <span className="whitespace-nowrap text-xs text-muted">{g.node}</span>}</Expander></div></td>
        <td><Badge tone={g.type === "vm" ? "accent" : "good"}>{g.type.toUpperCase()}</Badge></td><td className="hidden tabular-nums text-muted md:table-cell">{g.vmid}</td>
        <td>{off ? "–" : <Usage label={`${g.name} CPU`} value={g.cpu} detail={`${g.cores} ${g.cores === 1 ? "core" : "cores"}`} bad={95} />}</td>
        <td>{off ? "–" : <Usage label={`${g.name} memory`} value={pct(g.memUsed, g.memTotal)} detail={`${fmtSize(g.memUsed)}/${fmtSize(g.memTotal)}`} />}</td>
        <td>{g.diskUsed === null ? <span className="block text-center text-xs text-muted" title={g.type === "vm" && !off ? "Proxmox can't see inside a VM unless its guest agent is installed and turned on" : undefined}>{g.diskTotal ? `${fmtSize(g.diskTotal)} disk` : "–"}</span> : <Usage label={`${g.name} disk`} value={pct(g.diskUsed, g.diskTotal)} detail={`${fmtSize(g.diskUsed)}/${fmtSize(g.diskTotal)}`} />}</td>
        <td className="hidden whitespace-nowrap tabular-nums lg:table-cell">{off ? "–" : fmtDuration(g.uptimeS)}</td>
        <td><BackupBadge g={g} /></td>
        <td className="hidden xl:table-cell"><span className="flex gap-1.5">{g.tags.map((t) => <span key={t} role="img" aria-label={`Tag ${t}`} title={t} className="size-2 rounded-full" style={{ background: tagColor(t) }} />)}</span></td>
        <td className="hidden whitespace-nowrap text-xs tabular-nums lg:table-cell">{off ? "–" : <span className="flex"><span className={cn("w-22", busy(g.netInBps, 1e6))}><span className="text-good">↓</span> {fmtBps(g.netInBps)}</span><span className={cn(busy(g.netOutBps, 1e6))}><span className="text-warn">↑</span> {fmtBps(g.netOutBps)}</span></span>}</td>
        <td className="hidden whitespace-nowrap text-xs tabular-nums 2xl:table-cell">{off ? "–" : <span className="flex"><span className={cn("w-22", busy(g.diskReadBps, 1e7))}><span className="text-accent">R</span> {fmtBytes(g.diskReadBps)}/s</span><span className={cn(busy(g.diskWriteBps, 1e7))}><span className="text-warn">W</span> {fmtBytes(g.diskWriteBps)}/s</span></span>}</td>
      </tr>
      {open && <tr><td colSpan={COLS.length} className="bg-raised"><Details g={g} node={node} issues={issues} range={range} /></td></tr>}
    </>
  );
}

function Details({ g, node, issues, range }: { g: Guest; node?: PveNode; issues?: string[]; range: HistoryRange }) {
  const { canOperate } = useSession(), [ask, setAsk] = useState<"stop" | "reboot" | null>(null), off = g.status === "stopped";
  const run = (op: string) => { setAsk(null); void act("guest_power", { id: g.id, op }); };
  return (
    <div className="space-y-3 p-1">
      <div className="flex flex-wrap items-center gap-2">
        {issues && <span className="text-warn">{issues.join(", ")}</span>}
        {g.tags.map((t) => <span key={t} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2 py-0.5 text-xs"><span className="size-2 rounded-full" style={{ background: tagColor(t) }} />{t}</span>)}
        <span className="ml-auto flex flex-wrap items-center gap-2">
          {node && <a href={`${node.webUrl}/#v1:0:=${g.type === "vm" ? "qemu" : "lxc"}%2F${g.vmid}`} target="_blank" rel="noreferrer" className="text-xs text-accent hover:underline">Open in Proxmox</a>}
          {canOperate && (ask ? <span role="alertdialog" aria-label="Confirm" className="flex flex-wrap items-center gap-2"><span>{ask === "stop" ? "Stop" : "Reboot"} <b>{g.name}</b>? Anything running on it will be interrupted.</span><Button variant="danger" onClick={() => run(ask)}>{ask === "stop" ? "Stop" : "Reboot"}</Button><Button onClick={() => setAsk(null)}>Cancel</Button></span>
            : off ? <Button onClick={() => run("start")}><Play size={14} />Start</Button> : <><Button disabled={g.status === "restarting"} onClick={() => setAsk("reboot")}><RotateCw size={14} />Reboot</Button><Button onClick={() => setAsk("stop")}><Square size={14} />Stop</Button></>)}
        </span>
      </div>
      <dl className="grid gap-x-10 sm:grid-cols-2 xl:grid-cols-3">
        <Row label="IP address">{g.ip || "Not known"}</Row><Row label="Network">{[g.bridge, g.vlan && `VLAN ${g.vlan}`].filter(Boolean).join(", ") || "–"}</Row><Row label="MAC address">{g.mac || "–"}</Row>
        <Row label="Storage">{g.disks.join(", ") || "–"}</Row><Row label="Disk activity">{fmtBytes(g.diskReadBps)}/s read, {fmtBytes(g.diskWriteBps)}/s write</Row><Row label="Last backup">{g.lastBackup ? `${fmtAgo(g.lastBackup.at)}${g.lastBackup.ok ? "" : ", failed"}` : "None found"}</Row>
      </dl>
      {g.filesystems.length > 1 && <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2 xl:grid-cols-4">{g.filesystems.map((f) => <div key={f.mount}><p className="truncate text-xs text-muted">{f.mount}</p><Usage label={f.mount} value={pct(f.used, f.total)} detail={`${fmtSize(f.used)}/${fmtSize(f.total)}`} /></div>)}</div>}
      {!off && <History id={g.id} range={range} />}
    </div>
  );
}
