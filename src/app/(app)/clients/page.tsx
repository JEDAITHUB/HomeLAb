"use client";
import { useState } from "react";
import { act, change, fmtAgo, fmtBps, fmtBytes, send, useSession, useSnapshot } from "@/lib/client";
import { ClientIcon } from "@/components/icons";
import { Badge, Button, Card, Drawer, Field, Input, Loading, Page, Row, Segmented, Status, Table, Toggle } from "@/components/ui";
import type { Client } from "@/lib/types";

export default function ClientsPage() {
  const { data: s, error } = useSnapshot(), { canOperate } = useSession();
  const [q, setQ] = useState(""), [show, setShow] = useState<"all" | "untrusted" | "blocked">("all"), [open, setOpen] = useState<string | null>(null);
  if (!s) return <Loading error={error} />;
  const list = s.clients.filter((c) => (show === "all" || (show === "untrusted" ? !c.trusted : c.blocked)) && [c.name, c.label, c.owner, c.ip, c.mac, c.attachedLabel].join(" ").toLowerCase().includes(q.toLowerCase()));
  const current = s.clients.find((c) => c.mac === open);
  return (
    <Page title="Clients" action={<div className="flex flex-wrap gap-2"><Input className="w-56" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, IP or MAC" aria-label="Search clients" /><Segmented label="Show" value={show} onChange={setShow} options={[["all", "All"], ["untrusted", "Not trusted"], ["blocked", "Blocked"]]} /></div>}>
      <Card flush>
        <Table head={["Client", "IP address", "MAC address", "VLAN", "Connection", "Download", "Upload", "Today", "Trust", ""]} empty={!list.length && "No clients match."}>
          {list.map((c) => (
            <tr key={c.mac}>
              <td><button type="button" onClick={() => setOpen(c.mac)} className="flex items-center gap-2.5 text-left font-medium hover:text-accent"><span className="text-muted"><ClientIcon icon={c.icon} /></span>{c.label || c.name}</button></td>
              <td className="tabular-nums">{c.ip}</td><td className="font-mono text-xs">{c.mac}</td><td>{c.vlan ?? "–"}</td>
              <td>{c.attachedLabel}{c.signal !== null && <span className="text-muted"> ({c.signal} dBm)</span>}</td>
              <td className="tabular-nums">{fmtBps(c.downBps)}</td><td className="tabular-nums">{fmtBps(c.upBps)}</td><td className="tabular-nums">{fmtBytes(c.bytesToday)}</td>
              <td>{c.blocked ? <Badge tone="bad">Blocked</Badge> : c.trusted ? <Badge tone="good">Trusted</Badge> : <Badge tone="warn">Not trusted</Badge>}</td>
              <td className="text-right">{canOperate && <Button onClick={() => setOpen(c.mac)}>Manage</Button>}</td>
            </tr>
          ))}
        </Table>
      </Card>
      {current && <ClientDrawer key={current.mac} c={current} sites={s.dns.filter((e) => e.clientIp === current.ip).slice(0, 40)} onClose={() => setOpen(null)} />}
    </Page>
  );
}

function ClientDrawer({ c, sites, onClose }: { c: Client; sites: { id: string; at: string; domain: string; blocked: boolean }[]; onClose: () => void }) {
  const { canOperate } = useSession();
  const [label, setLabel] = useState(c.label ?? ""), [owner, setOwner] = useState(c.owner ?? ""), [sure, setSure] = useState(false);
  const save = (d: object) => change(send("PUT", "/api/devices", { mac: c.mac, ...d }), "Saved");
  return (
    <Drawer title={c.label || c.name} onClose={onClose}>
      <div className="space-y-5 p-4">
        <dl><Row label="Status"><Status up={!c.blocked} text={c.blocked ? "Blocked" : "Connected"} /></Row><Row label="Hostname">{c.name}</Row><Row label="IP address">{c.ip}</Row><Row label="MAC address"><span className="font-mono text-xs">{c.mac}</span></Row><Row label="Connection">{c.attachedLabel}</Row><Row label="VLAN">{c.vlan ?? "–"}</Row></dl>
        {canOperate && <>
          <div className="flex items-center justify-between"><div><p className="font-medium">Trusted device</p><p className="text-xs text-muted">Clears its new-device alert.</p></div><Toggle label="Trusted device" checked={!!c.trusted} onChange={(trusted) => save({ trusted })} /></div>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save({ label, owner }); }}>
            <Field label="Label"><Input value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} /></Field><Field label="Owner"><Input value={owner} maxLength={60} onChange={(e) => setOwner(e.target.value)} /></Field><Button type="submit">Save</Button>
          </form>
          {sure ? <div className="flex items-center gap-2 rounded-md bg-raised p-2"><span className="flex-1">{c.blocked ? "Allow it again?" : "Cut it off the network?"}</span><Button variant="danger" onClick={async () => { await act("block_client", { mac: c.mac, blocked: !c.blocked }); setSure(false); }}>Yes</Button><Button onClick={() => setSure(false)}>No</Button></div>
            : <Button variant={c.blocked ? "default" : "danger"} onClick={() => setSure(true)}>{c.blocked ? "Unblock device" : "Block device"}</Button>}
        </>}
        <div><h3 className="mb-1 font-semibold">Recent sites</h3>{!sites.length && <p className="text-muted">No lookups recorded.</p>}<ul>{sites.map((e) => <li key={e.id} className="flex justify-between gap-2 border-t border-line py-1.5"><span className="min-w-0 truncate">{e.domain}</span><span className="shrink-0 text-muted">{e.blocked && <Badge tone="bad">Blocked</Badge>} {fmtAgo(e.at)}</span></li>)}</ul></div>
      </div>
    </Drawer>
  );
}
