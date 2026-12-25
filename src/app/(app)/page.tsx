"use client";
import { Bot, Gauge, RefreshCw, ScanSearch, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { act, change, fmtAgo, fmtBps, fmtBytes, fmtDuration, send, useSession, useSnapshot, type Live } from "@/lib/client";
import { ClientIcon } from "@/components/icons";
import { MetricsChart } from "@/components/metrics-chart";
import { CheckStatus } from "@/components/settings/checks-tab";
import { Badge, Button, Card, Loading, Meter, Row, severityTone, Status, Table } from "@/components/ui";

export default function Dashboard() {
  const { data, error } = useSnapshot();
  if (!data) return <Loading error={error} />;
  return (
    <div className="flex flex-col lg:flex-row">
      <Summary s={data} />
      <div className="min-w-0 flex-1 space-y-4 p-4">
        <AlertBanner s={data} />
        <MetricsChart />
        <div className="grid gap-4 xl:grid-cols-2">
          <TopClients s={data} />
          <div className="space-y-4"><TopSites s={data} /><WifiHealth s={data} />{!!data.services.length && <Checks s={data} />}</div>
        </div>
      </div>
    </div>
  );
}

function Summary({ s }: { s: Live }) {
  const { canOperate, openChat } = useSession();
  const [busy, setBusy] = useState("");
  const run = async (a: string) => { setBusy(a); await act(a); setBusy(""); };
  const infra = s.devices.filter((d) => ["gateway", "switch", "ap", "proxmox", "nas", "docker", "modem", "server"].includes(d.kind));
  const pending = s.updates.filter((u) => u.state === "pending").length, t = s.internet.speedTest;
  return (
    <aside aria-label="Summary" className="shrink-0 border-b border-line bg-surface p-4 lg:w-[270px] lg:border-b-0 lg:border-r">
      <h1 className="text-sm font-semibold">{s.gateway.name || "No gateway connected"}</h1>
      <p className="text-muted">{s.gateway.model}</p>
      <dl className="mt-3 grid grid-cols-1 gap-x-8 sm:grid-cols-2 lg:grid-cols-1">
        <Row label="Internet"><Status up={s.internet.online} /></Row>
        <Row label="Gateway IP">{s.gateway.ip || "–"}</Row>
        <Row label="WAN IP">{s.gateway.wanIp || "–"}</Row>
        <Row label="ISP">{s.internet.isp || "–"}</Row>
        <Row label="Uptime">{fmtDuration(s.gateway.uptimeS)}</Row>
        <Row label="Latency">{s.internet.latencyMs.toFixed(0)} ms</Row>
        <Row label="Clients"><Link className="text-accent hover:underline" href="/clients">{s.clients.filter((c) => !c.blocked).length}</Link></Row>
        <Row label="Devices"><Link className="text-accent hover:underline" href="/topology">{infra.filter((d) => d.online).length} of {infra.length} online</Link></Row>
        <Row label="Updates"><Link href="/updates"><Badge tone={pending ? "accent" : "good"}>{pending ? `${pending} pending` : "Up to date"}</Badge></Link></Row>
      </dl>
      <div className="mt-3 grid grid-cols-2 gap-2 border-t border-line pt-3">
        <div><p className="text-xs text-muted">Download</p><p className="text-lg font-semibold">{fmtBps(s.internet.downBps)}</p></div>
        <div><p className="text-xs text-muted">Upload</p><p className="text-lg font-semibold">{fmtBps(s.internet.upBps)}</p></div>
      </div>
      {t && <p className="mt-1 text-xs text-muted">Last speed test, {fmtAgo(t.at)}: {t.downMbps} down, {t.upMbps} up Mbps, {t.pingMs} ms</p>}
      <div className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-1">
        {canOperate && <>
          <Button disabled={!!busy} onClick={() => run("speed_test")}><Gauge size={15} />{busy === "speed_test" ? "Testing…" : "Run speed test"}</Button>
          <Button disabled={!!busy} onClick={() => run("scan_network")}><ScanSearch size={15} />Scan network</Button>
          <Button disabled={!!busy} onClick={() => run("sync")}><RefreshCw size={15} />Sync now</Button>
        </>}
        <Button variant="primary" onClick={openChat}><Bot size={15} />Open AI chat</Button>
      </div>
    </aside>
  );
}

function AlertBanner({ s }: { s: Live }) {
  const { canOperate } = useSession();
  const order = { critical: 0, warning: 1, info: 2 };
  const list = [...s.openAlerts].sort((a, b) => order[a.severity] - order[b.severity]);
  if (!list.length) return null;
  return (
    <section aria-label="Open alerts" className="rounded-lg border border-line bg-surface">
      {list.slice(0, 3).map((a) => (
        <div key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-2 last:border-b-0">
          <TriangleAlert size={16} className={a.severity === "critical" ? "text-bad" : "text-warn"} />
          <Badge tone={severityTone[a.severity]}>{a.severity}</Badge>
          <span className="font-medium">{a.title}</span>
          <span className="min-w-0 flex-1 basis-48 truncate text-muted">{a.body}</span>
          <span className="text-xs text-muted">{fmtAgo(a.createdAt)}</span>
          {canOperate && <button type="button" className="text-xs font-medium text-accent hover:underline" onClick={() => change(send("PUT", "/api/alerts", { id: a.id }), "Alert acknowledged", "/api/alerts")}>Acknowledge</button>}
        </div>
      ))}
      {list.length > 3 && <Link href="/security" className="block border-t border-line px-4 py-2 text-xs font-medium text-accent hover:underline">See all {list.length} open alerts</Link>}
    </section>
  );
}

function TopClients({ s }: { s: Live }) {
  const top = [...s.clients].sort((a, b) => b.bytesToday - a.bytesToday).slice(0, 9);
  return (
    <Card title="Top clients today" flush action={<Link href="/clients" className="text-xs text-accent hover:underline">All clients</Link>}>
      <Table head={["Client", "Data", "Now", "Connection"]} empty={!top.length && "No clients yet."}>
        {top.map((c) => (
          <tr key={c.mac}>
            <td><div className="flex items-center gap-2.5"><span className="flex size-7 items-center justify-center rounded-md bg-raised text-muted"><ClientIcon icon={c.icon} /></span><div><p className="font-medium">{c.label || c.name}</p><p className="text-xs text-muted">{c.ip}</p></div></div></td>
            <td className="tabular-nums">{fmtBytes(c.bytesToday)}</td>
            <td className="tabular-nums">{fmtBps(c.downBps)}</td>
            <td><p>{c.attachedLabel}</p><p className="text-xs text-muted">{c.vlan ? `VLAN ${c.vlan}` : "No VLAN"}</p></td>
          </tr>
        ))}
      </Table>
    </Card>
  );
}

function TopSites({ s }: { s: Live }) {
  const domains = new Map<string, { n: number; blocked: boolean; category: string }>();
  for (const e of s.dns) { const d = domains.get(e.domain) ?? { n: 0, blocked: e.blocked, category: e.category }; d.n++; domains.set(e.domain, d); }
  const top = [...domains].sort((a, b) => b[1].n - a[1].n).slice(0, 6), max = Math.max(1, ...s.apps.map((a) => a.bytes));
  return (
    <Card title="Top apps and sites" action={<Link href="/traffic" className="text-xs text-accent hover:underline">All sites</Link>}>
      <div className="grid gap-6 sm:grid-cols-2">
        <div>
          <p className="mb-2 text-xs text-muted">Apps by data today</p>
          {!s.apps.length && <p className="text-muted">No app data from this gateway.</p>}
          <ul className="space-y-2">{s.apps.slice(0, 6).map((a) => (
            <li key={a.name}><div className="flex justify-between gap-2"><span>{a.name}</span><span className="tabular-nums text-muted">{fmtBytes(a.bytes)}</span></div><div className="mt-1 h-1 rounded-full bg-raised"><div className="h-full rounded-full bg-accent" style={{ width: `${(a.bytes / max) * 100}%` }} /></div></li>
          ))}</ul>
        </div>
        <div>
          <p className="mb-2 text-xs text-muted">Domains by lookups</p>
          {!top.length && <p className="text-muted">Connect AdGuard Home or Pi-hole to see domains.</p>}
          <ul className="space-y-1.5">{top.map(([d, v]) => <li key={d} className="flex items-center justify-between gap-2"><span className="min-w-0 truncate">{d}</span><span className="flex items-center gap-2 tabular-nums text-muted">{v.blocked && <Badge tone="bad">Blocked</Badge>}{v.n}</span></li>)}</ul>
        </div>
      </div>
    </Card>
  );
}

function Checks({ s }: { s: Live }) {
  return (
    <Card title="Checks" flush>
      <Table head={["Name", "Status", "Response", "Last checked"]}>
        {s.services.map((c) => <tr key={c.id}><td className="font-medium">{c.name}</td><td><CheckStatus c={c} /></td><td className="tabular-nums">{c.latencyMs === null ? "–" : `${c.latencyMs.toFixed(0)} ms`}</td><td>{fmtAgo(c.checkedAt)}</td></tr>)}
      </Table>
    </Card>
  );
}

function WifiHealth({ s }: { s: Live }) {
  return (
    <Card title="Wi-Fi health">
      {!s.wifi.length && <p className="text-muted">No access points connected.</p>}
      <div className="grid gap-4 sm:grid-cols-3">
        {s.wifi.map((w) => (
          <div key={w.band}>
            <div className="flex items-baseline justify-between"><p className="font-medium">{w.band} GHz</p><p className="text-muted">{w.clients} clients</p></div>
            <p className="mt-2 text-xs text-muted">Signal quality</p><Meter goodHigh value={w.quality} label={`${w.band} GHz signal quality`} />
            <p className="mt-1 text-xs text-muted">Channel use: {w.utilization}%</p><p className="text-xs text-muted">Channels: {w.channels || "–"}</p>
          </div>
        ))}
      </div>
    </Card>
  );
}
