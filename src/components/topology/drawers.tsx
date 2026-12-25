"use client";
import { ImageUp, Lock, LockOpen, Plus, Power, RotateCw, Trash2, Zap } from "lucide-react";
import { useState, type FormEvent } from "react";
import { act, change, fmtBps, fmtBytes, fmtDuration, fmtSpeed, send, useSession, type Live } from "@/lib/client";
import type { Cable, Device, Port } from "@/lib/types";
import { Badge, Button, Drawer, Field, Input, Meter, Row, Select, Status } from "../ui";

function Confirm({ children, question, onYes, danger }: { children: React.ReactNode; question: string; onYes: () => Promise<unknown>; danger?: boolean }) {
  const [ask, setAsk] = useState(false), [busy, setBusy] = useState(false);
  if (!ask) return <Button onClick={() => setAsk(true)}>{children}</Button>;
  return (
    <div className="flex w-full flex-wrap items-center gap-2 rounded-md bg-raised p-2"><span className="flex-1 basis-40">{question}</span>
      <Button variant={danger ? "danger" : "primary"} disabled={busy} onClick={async () => { setBusy(true); await onYes(); setBusy(false); setAsk(false); }}>Yes</Button><Button onClick={() => setAsk(false)}>No</Button>
    </div>
  );
}

export function Sparkline({ points }: { points: { rx: number; tx: number }[] }) {
  if (points.length < 2) return <p className="py-4 text-center text-xs text-muted">Collecting live traffic…</p>;
  const max = Math.max(1, ...points.flatMap((p) => [p.rx, p.tx])), W = 340, H = 64;
  const line = (k: "rx" | "tx") => points.map((p, i) => `${i ? "L" : "M"}${((i / (points.length - 1)) * W).toFixed(1)} ${(H - 2 - (p[k] / max) * (H - 6)).toFixed(1)}`).join("");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Live port traffic">
      <path d={`M0 ${H - 1}H${W}`} stroke="var(--line)" /><path d={line("rx")} fill="none" stroke="var(--s-down)" strokeWidth={2} /><path d={line("tx")} fill="none" stroke="var(--s-up)" strokeWidth={2} />
    </svg>
  );
}

export function PortDrawer({ s, device: d, port: p, history, onClose, onDevice }: { s: Live; device: Device; port: Port; history: { rx: number; tx: number }[]; onClose: () => void; onDevice: (id: string) => void }) {
  const { canOperate } = useSession();
  const [label, setLabel] = useState(p.label);
  const cables = s.cables.filter((c) => (c.a.device === d.id && c.a.port === p.id) || (c.b.device === d.id && c.b.port === p.id));
  const ref = { deviceId: d.id, port: p.id };
  return (
    <Drawer title={`${d.name}, ${p.name}`} onClose={onClose}>
      <div className="space-y-5 p-4">
        <dl>
          <Row label="Link"><Status up={p.up} text={!p.enabled ? "Disabled" : p.up ? fmtSpeed(p.speed) : "No link"} /></Row>
          <Row label="PoE">{p.poeW === null ? "Not supported" : p.poeW > 0 ? `${p.poeW.toFixed(1)} W` : "Idle"}</Row>
          <Row label="Native VLAN">{p.nativeVlan ?? "–"}</Row>
          <Row label="Tagged VLANs">{p.taggedVlans.join(", ") || "None"}</Row>
          <Row label="Receive errors"><span className={p.rxErrors > 1000 ? "text-bad" : ""}>{p.rxErrors.toLocaleString()}</span></Row>
          <Row label="Transmit errors">{p.txErrors.toLocaleString()}</Row>
          <Row label="MAC lock">{p.macLocked ? "On" : "Off"}</Row>
        </dl>
        <div>
          <Sparkline points={history} />
          <p className="mt-1 flex gap-4 text-xs text-muted"><span className="flex items-center gap-1.5"><span className="h-0.5 w-3 bg-[var(--s-down)]" />Receive {fmtBps(p.rxBps)}</span><span className="flex items-center gap-1.5"><span className="h-0.5 w-3 bg-[var(--s-up)]" />Transmit {fmtBps(p.txBps)}</span></p>
        </div>
        <div className="space-y-2">
          <h3 className="font-semibold">Connected to</h3>
          {!cables.length && <p className="text-muted">Nothing detected.</p>}
          {cables.map((c) => {
            const far = c.a.device === d.id ? c.b : c.a, fd = s.devices.find((x) => x.id === far.device);
            return <button key={c.id} type="button" onClick={() => fd && onDevice(fd.id)} className="block w-full rounded-md border border-line p-3 text-left hover:bg-raised"><p className="font-medium">{fd?.name ?? far.device} <span className="text-muted">{far.port}</span></p><p className="text-xs text-muted">{[fd?.ip, fd?.mac].filter(Boolean).join(" · ")}</p>{c.note && <p className="mt-1 text-xs">{c.note}</p>}</button>;
          })}
        </div>
        {canOperate && (d.kind === "switch" || d.kind === "gateway") && <>
          <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void change(send("PUT", "/api/topology/ports", { ...ref, label }), "Label saved"); }}>
            <div className="flex-1"><Field label="Port label"><Input value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} placeholder="Desk, left wall" /></Field></div><Button type="submit" className="h-9">Save</Button>
          </form>
          <div className="flex flex-wrap gap-2">
            {p.poeW !== null && <Confirm question="Whatever this port powers will restart. Continue?" onYes={() => act("cycle_poe", ref)}><Zap size={14} />Cycle PoE</Confirm>}
            <Confirm danger={p.enabled} question={p.enabled ? "Everything behind this port goes offline. Continue?" : "Turn this port back on?"} onYes={() => act("set_port_enabled", { ...ref, enabled: !p.enabled })}><Power size={14} />{p.enabled ? "Disable port" : "Enable port"}</Confirm>
            <Button onClick={() => act("lock_port_mac", { ...ref, locked: !p.macLocked })}>{p.macLocked ? <LockOpen size={14} /> : <Lock size={14} />}{p.macLocked ? "Unlock MAC" : "Lock MAC"}</Button>
          </div>
        </>}
        {canOperate && cables.filter((c) => c.media === "copper" || c.media === "fiber").map((c) => <CableNote key={c.id} c={c} />)}
      </div>
    </Drawer>
  );
}

export function CableNote({ c }: { c: Cable }) {
  const [note, setNote] = useState(c.note), [patch, setPatch] = useState(c.patchPort?.toString() ?? "");
  return (
    <form className="space-y-3 border-t border-line pt-4" onSubmit={(e) => { e.preventDefault(); void change(send("PUT", "/api/topology/cables", { id: c.id, note, patchPort: patch ? Number(patch) : null }), "Cable saved"); }}>
      <h3 className="font-semibold">Cabling</h3>
      <Field label="Patch panel port"><Input type="number" min={1} max={96} value={patch} onChange={(e) => setPatch(e.target.value)} placeholder="None" /></Field>
      <Field label="Note"><Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Patch Panel #4 -> Rack B -> NIC2" /></Field>
      <div className="flex gap-2"><Button type="submit">Save cabling</Button>
        {c.manual && <Button variant="danger" onClick={() => change(send("DELETE", `/api/topology/cables?id=${encodeURIComponent(c.id)}`), "Cable removed")}><Trash2 size={14} />Remove cable</Button>}</div>
    </form>
  );
}

export function DeviceDrawer({ s, device: d, onClose, onPort }: { s: Live; device: Device; onClose: () => void; onPort: (device: string, port: string) => void }) {
  const { canOperate } = useSession();
  const parent = s.devices.find((x) => x.id === d.parentId), kids = s.devices.filter((x) => x.parentId === d.id);
  const guest = s.guests.find((g) => g.id === d.id), ctr = s.containers.find((c) => c.id === d.id), client = d.kind === "client" ? s.clients.find((c) => c.mac === d.mac) : undefined;
  const physical = d.ports.filter((p) => p.media === "rj45" || p.media === "sfp");
  async function upload(file: File | undefined) {
    if (!file) return;
    const data = await new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok(r.result as string); r.readAsDataURL(file); });
    await change(send("PUT", "/api/topology/image", { deviceId: d.id, data }), "Image saved");
  }
  return (
    <Drawer title={d.name} onClose={onClose}>
      <div className="space-y-5 p-4">
        <dl>
          <Row label="Status"><Status up={d.online} /></Row><Row label="Model">{d.model}</Row>
          {d.ip && <Row label="IP address">{d.ip}</Row>}{d.mac && <Row label="MAC address"><span className="font-mono text-xs">{d.mac}</span></Row>}
          {parent && <Row label="Connected via">{parent.name}</Row>}
          {client && <><Row label="VLAN">{client.vlan ?? "–"}</Row><Row label="Traffic">{fmtBps(client.downBps)} down, {fmtBps(client.upBps)} up</Row></>}
          {guest && <>
            <Row label="Proxmox ID">{guest.vmid}</Row>{guest.uptimeS > 0 && <Row label="Uptime">{fmtDuration(guest.uptimeS)}</Row>}
            {guest.bridge && <Row label="Network">{guest.bridge}{guest.vlan !== null && `, VLAN ${guest.vlan}`}</Row>}<Row label="Traffic">{fmtBps(guest.netInBps)} in, {fmtBps(guest.netOutBps)} out</Row>
            <Row label="Disk">{fmtBytes(guest.diskReadBps)}/s read, {fmtBytes(guest.diskWriteBps)}/s write</Row>{!!guest.disks.length && <Row label="Storage">{guest.disks.join(", ")}</Row>}
          </>}
          {ctr && <Row label="Health"><Badge tone={ctr.health === "unhealthy" ? "bad" : ctr.health === "healthy" ? "good" : "plain"}>{ctr.health}</Badge></Row>}
        </dl>
        {d.cpu !== null && <div><p className="text-xs text-muted">CPU</p><Meter value={d.cpu} label="CPU" />{d.mem !== null && <><p className="mt-2 text-xs text-muted">Memory</p><Meter value={d.mem} label="Memory" /></>}</div>}
        {canOperate && guest && <div className="flex flex-wrap gap-2">{guest.status === "stopped" ? <Button onClick={() => act("guest_power", { id: guest.id, op: "start" })}><Power size={14} />Start</Button> : <><Confirm question={`Reboot ${d.name}?`} onYes={() => act("guest_power", { id: guest.id, op: "reboot" })}><RotateCw size={14} />Reboot</Confirm><Confirm danger question={`Stop ${d.name}?`} onYes={() => act("guest_power", { id: guest.id, op: "stop" })}><Power size={14} />Stop</Confirm></>}</div>}
        {canOperate && ctr && <Confirm question={`Restart ${d.name}?`} onYes={() => act("container_action", { id: ctr.id, op: "restart" })}><RotateCw size={14} />Restart container</Confirm>}
        {canOperate && client && <Confirm danger={!client.blocked} question={client.blocked ? "Allow this device again?" : "Cut this device off the network?"} onYes={() => act("block_client", { mac: client.mac, blocked: !client.blocked })}>{client.blocked ? "Unblock" : "Block"} device</Confirm>}
        {!!physical.length && (
          <div><h3 className="mb-2 font-semibold">Ports</h3><div className="flex flex-wrap gap-1.5">{physical.map((p) => <button key={p.id} type="button" onClick={() => onPort(d.id, p.id)} className="rounded border border-line px-2 py-1 text-xs hover:bg-raised"><span className={`mr-1.5 inline-block size-1.5 rounded-full ${p.up ? "bg-good" : "bg-muted/50"}`} />{p.label || p.name}</button>)}</div></div>
        )}
        {!!kids.length && <div><h3 className="mb-1 font-semibold">Attached ({kids.length})</h3><ul>{kids.map((k) => <li key={k.id} className="flex justify-between gap-3 border-t border-line py-1.5"><span className="truncate">{k.name}</span><Status up={k.online} /></li>)}</ul></div>}
        {canOperate && !["client", "vm", "lxc", "container", "internet", "patch"].includes(d.kind) && (
          <div className="border-t border-line pt-4"><h3 className="mb-2 font-semibold">Device image</h3><div className="flex flex-wrap gap-2">
            <label className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-md border border-line px-3 font-medium hover:bg-raised"><ImageUp size={14} />Upload image<input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => void upload(e.target.files?.[0])} /></label>
            {d.image && <Button onClick={() => change(send("DELETE", `/api/topology/image?device=${encodeURIComponent(d.id)}`), "Image removed")}>Use drawing</Button>}
          </div><p className="mt-1 text-xs text-muted">PNG, JPEG or WebP, up to 2 MB.</p></div>
        )}
      </div>
    </Drawer>
  );
}

export function AddCable({ s, onClose }: { s: Live; onClose: () => void }) {
  const devices = s.devices.filter((d) => d.ports.some((p) => p.media === "rj45" || p.media === "sfp"));
  const [a, setA] = useState(devices[0]?.id ?? ""), [b, setB] = useState(devices[1]?.id ?? "");
  const ports = (id: string) => devices.find((d) => d.id === id)?.ports.filter((p) => p.media === "rj45" || p.media === "sfp") ?? [];
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    if (await change(send("POST", "/api/topology/cables", { aDevice: a, aPort: f.aPort, bDevice: b, bPort: f.bPort, media: f.media, note: f.note, patchPort: f.patchPort ? Number(f.patchPort) : null }), "Cable added")) onClose();
  }
  const end = (n: "a" | "b", v: string, set: (v: string) => void) => (
    <div className="grid grid-cols-2 gap-2"><Field label={n === "a" ? "From device" : "To device"}><Select value={v} onChange={(e) => set(e.target.value)}>{devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
      <Field label="Port"><Select name={`${n}Port`} key={v}>{ports(v).map((p) => <option key={p.id} value={p.id}>{p.label || p.name}</option>)}</Select></Field></div>
  );
  return (
    <Drawer title="Add a cable" onClose={onClose}>
      <form onSubmit={save} className="space-y-4 p-4">
        <p className="text-muted">Draw a connection HomeLab can&apos;t detect, such as a run through a patch panel or an unmanaged switch.</p>
        {end("a", a, setA)}{end("b", b, setB)}
        <Field label="Type"><Select name="media"><option value="copper">Copper (RJ45)</option><option value="fiber">Fiber or DAC</option></Select></Field>
        <Field label="Patch panel port"><Input name="patchPort" type="number" min={1} max={96} placeholder="None" /></Field>
        <Field label="Note"><Input name="note" maxLength={300} placeholder="Patch Panel #4 -> Rack B -> NIC2" /></Field>
        <Button type="submit" variant="primary"><Plus size={14} />Add cable</Button>
      </form>
    </Drawer>
  );
}
