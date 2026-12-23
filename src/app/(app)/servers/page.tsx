"use client";
import { Play, Plus, RotateCw, Square, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { act, change, fmtAgo, fmtBps, fmtBytes, fmtDuration, send, useSession, useSnapshot } from "@/lib/client";
import { Badge, Button, Card, Drawer, Field, IconButton, Input, Loading, Meter, Page, Row, Select, Status, Table } from "@/components/ui";
import type { Guest, PveNode } from "@/lib/types";

export default function ServersPage() {
  const { data: s, error } = useSnapshot(), { canOperate, isAdmin } = useSession();
  const [adding, setAdding] = useState(false), [confirm, setConfirm] = useState<{ g: Guest; op: "stop" | "reboot" } | null>(null);
  if (!s) return <Loading error={error} />;
  return (
    <Page title="Servers">
      {!s.nodes.length && <Card><p className="py-4 text-center text-muted">No Proxmox nodes. Add a Proxmox integration in Settings.</p></Card>}
      <div className="grid gap-4 xl:grid-cols-2">{s.nodes.map((n) => <NodeCard key={n.id} n={n} />)}</div>
      <Card title="Virtual machines and LXC containers" flush>
        {confirm && <div role="alertdialog" aria-label="Confirm" className="mx-4 mb-2 flex flex-wrap items-center gap-2 rounded-md bg-raised p-3"><span className="flex-1">{confirm.op === "stop" ? "Stop" : "Reboot"} <b>{confirm.g.name}</b>? Anything running on it will be interrupted.</span><Button variant="danger" onClick={async () => { const c = confirm; setConfirm(null); await act("guest_power", { id: c.g.id, op: c.op }); }}>{confirm.op === "stop" ? "Stop" : "Reboot"}</Button><Button onClick={() => setConfirm(null)}>Cancel</Button></div>}
        <Table head={["Name", "ID", "Node", "Status", "IP address", "CPU", "Memory", "Uptime", "Last backup", ""]} empty={!s.guests.length && "No guests found."}>
          {s.guests.map((g) => (
            <tr key={g.id}>
              <td className="font-medium">{g.name} <Badge>{g.type.toUpperCase()}</Badge></td><td className="tabular-nums">{g.vmid}</td><td>{g.node}</td>
              <td><Status up={g.status === "running" ? true : g.status === "stopped" ? false : null} text={{ running: "Running", stopped: "Stopped", restarting: "Restarting" }[g.status]} /></td><td className="tabular-nums">{g.ip || "–"}</td>
              <td><div className="w-28"><Meter value={g.cpu} label={`${g.name} CPU`} /></div></td><td className="tabular-nums">{fmtBytes(g.memUsed)} of {fmtBytes(g.memTotal)}</td><td>{g.uptimeS ? fmtDuration(g.uptimeS) : "–"}</td>
              <td>{g.lastBackup ? <Badge tone={g.lastBackup.ok ? "good" : "bad"}>{g.lastBackup.ok ? "OK" : "Failed"}, {fmtAgo(g.lastBackup.at)}</Badge> : <Badge tone="warn">None found</Badge>}</td>
              <td>{canOperate && <div className="flex justify-end">{g.status === "stopped" ? <IconButton label={`Start ${g.name}`} onClick={() => act("guest_power", { id: g.id, op: "start" })}><Play size={15} /></IconButton> : <><IconButton label={`Reboot ${g.name}`} disabled={g.status === "restarting"} onClick={() => setConfirm({ g, op: "reboot" })}><RotateCw size={15} /></IconButton><IconButton label={`Stop ${g.name}`} onClick={() => setConfirm({ g, op: "stop" })}><Square size={15} /></IconButton></>}</div>}</td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title="Other servers and services" flush action={isAdmin && <Button onClick={() => setAdding(true)}><Plus size={14} />Add check</Button>}>
        <Table head={["Name", "Check", "Target", "Status", "Response", "Last checked", ""]} empty={!s.services.length && "Add a ping, web or port check for a NAS, a Windows server or any appliance."}>
          {s.services.map((c) => <tr key={c.id}><td className="font-medium">{c.name}</td><td>{c.kind.toUpperCase()}</td><td className="font-mono text-xs">{c.target}</td><td><Status up={c.status === "unknown" ? null : c.status === "up"} text={c.status === "up" ? "Up" : c.status === "down" ? `Down: ${c.detail}` : "Waiting"} /></td><td className="tabular-nums">{c.latencyMs === null ? "–" : `${c.latencyMs.toFixed(0)} ms`}</td><td>{fmtAgo(c.checkedAt)}</td><td className="text-right">{isAdmin && <IconButton label={`Remove ${c.name}`} onClick={() => change(send("DELETE", `/api/services?id=${c.id}`), "Check removed")}><Trash2 size={15} /></IconButton>}</td></tr>)}
        </Table>
      </Card>
      {adding && <AddService onClose={() => setAdding(false)} />}
    </Page>
  );
}

function NodeCard({ n }: { n: PveNode }) {
  return (
    <Card title={<span className="flex items-center gap-2">{n.name} <Status up={n.online} /></span>} action={<span className="text-xs text-muted">Proxmox VE {n.version}</span>}>
      <div className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
        <div className="space-y-2">
          <div><p className="text-xs text-muted">CPU, {n.cores} cores</p><Meter value={n.cpu} label="CPU" /></div>
          <div><p className="text-xs text-muted">Memory, {fmtBytes(n.memUsed)} of {fmtBytes(n.memTotal)}</p><Meter value={(n.memUsed / n.memTotal) * 100} label="Memory" /></div>
          {n.storage.map((d) => <div key={d.name}><p className="text-xs text-muted">{d.name}, {fmtBytes(d.used)} of {fmtBytes(d.total)}</p><Meter value={d.total ? (d.used / d.total) * 100 : 0} label={d.name} /></div>)}
        </div>
        <dl>
          <Row label="Load">{n.load.map((l) => l.toFixed(2)).join(" / ") || "–"}</Row><Row label="Uptime">{fmtDuration(n.uptimeS)}</Row>
          {(n.netInBps > 0 || n.netOutBps > 0) && <Row label="Network">{fmtBps(n.netInBps)} in, {fmtBps(n.netOutBps)} out</Row>}
          <Row label="CPU temperature">{n.cpuTempC === null ? "Not reported" : `${n.cpuTempC.toFixed(0)} °C`}</Row><Row label="NVMe temperature">{n.nvmeTempC === null ? "Not reported" : `${n.nvmeTempC.toFixed(0)} °C`}</Row>
          {n.zfs.map((z) => <Row key={z.name} label={`ZFS ${z.name}`}><Badge tone={z.health === "ONLINE" ? "good" : "bad"}>{z.health}</Badge></Row>)}
        </dl>
      </div>
    </Card>
  );
}

function AddService({ onClose }: { onClose: () => void }) {
  const [kind, setKind] = useState("http");
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (await change(send("POST", "/api/services", Object.fromEntries(new FormData(e.currentTarget))), "Check added")) onClose();
  }
  return (
    <Drawer title="Add a check" onClose={onClose}>
      <form onSubmit={save} className="space-y-4 p-4">
        <Field label="Name"><Input name="name" required maxLength={60} placeholder="Backup NAS" /></Field>
        <Field label="Check"><Select name="kind" value={kind} onChange={(e) => setKind(e.target.value)}><option value="http">Web address (HTTP or HTTPS)</option><option value="tcp">TCP port</option><option value="ping">Ping</option></Select></Field>
        <Field label="Target"><Input name="target" required placeholder={{ http: "https://192.168.1.20:5001", tcp: "192.168.1.20:22", ping: "192.168.1.20" }[kind]} /></Field>
        <Button type="submit" variant="primary">Add check</Button>
      </form>
    </Drawer>
  );
}
