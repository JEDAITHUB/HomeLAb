"use client";
import { useState } from "react";
import { change, fmtTime, send, useApi, useSession, useSnapshot, type OpenAlert } from "@/lib/client";
import { Badge, Button, Card, Loading, Page, Select, severityTone, Table, Toggle } from "@/components/ui";
import { groupThreats, listSome, THREATS } from "@/lib/threats";
import type { SecurityEvent } from "@/lib/types";

const KINDS: Record<SecurityEvent["kind"], string> = { ids: "Threat", firewall: "Firewall", wan: "Internet", wifi: "Wi-Fi", system: "System" };
const typeOf = (e: SecurityEvent) => e.kind === "ids" ? THREATS[e.category ?? "other"].label : KINDS[e.kind];

interface Known { mac: string; label: string; owner: string; trusted: boolean; firstSeen: string }

export default function SecurityPage() {
  const { data: s, error } = useSnapshot(), { canOperate, timezone } = useSession();
  const { data: alerts } = useApi<OpenAlert[]>("/api/alerts", { refreshInterval: 10_000 }), { data: known } = useApi<Known[]>("/api/devices", { refreshInterval: 15_000 });
  const [showAcked, setShowAcked] = useState(false), [type, setType] = useState(""), [showEvents, setShowEvents] = useState(false);
  if (!s) return <Loading error={error} />;
  const threats = groupThreats(s.events), types = [...new Set(s.events.map(typeOf))].sort();
  const shownEvents = types.includes(type) ? s.events.filter((e) => typeOf(e) === type) : s.events;
  const shownAlerts = alerts?.filter((a) => showAcked || !a.ackAt);
  const ack = (id: string) => change(send("PUT", "/api/alerts", { id }), id === "all" ? "All alerts acknowledged" : "Alert acknowledged", "/api/alerts");
  const names = new Map(s.clients.map((c) => [c.mac, c.name]));
  return (
    <Page title="Security">
      <Card title="Threats by category" flush action={s.events.length > 0 && <div className="flex gap-2">
        {showEvents && types.length > 1 && <Select className="w-48" aria-label="Show type" value={types.includes(type) ? type : ""} onChange={(e) => setType(e.target.value)}><option value="">All types</option>{types.map((t) => <option key={t}>{t}</option>)}</Select>}
        <Button aria-expanded={showEvents} onClick={() => setShowEvents(!showEvents)}>{showEvents ? "Hide events" : `Show all ${s.events.length} events`}</Button>
      </div>}>
        {s.eventErrors.map((e) => <p key={e} role="alert" className="mx-4 my-3 rounded-md bg-bad-soft p-3"><span className="font-medium">Some events may be missing.</span> HomeLab couldn&apos;t read them from the gateway. {e}</p>)}
        <Table head={["Category", "Device", "Other side", "Events", "Last seen", "Result"]} empty={!threats.length && (s.eventErrors.length ? "Nothing to show, because the events couldn't be read." : s.gateway.name ? "No threats in the gateway's recent events." : "Connect UniFi in Settings > Integrations to see threats.")}>
          {threats.map((t) => (
            <tr key={t.id}>
              <td className="min-w-56 !whitespace-normal"><Badge tone={severityTone[t.severity]}>{THREATS[t.category].label}</Badge><span className="mt-1 block text-xs text-muted">{THREATS[t.category].hint}</span></td>
              <td className="font-medium">{t.device || "Your network"}</td>
              <td className="!whitespace-normal"><span className="text-muted">{t.outgoing ? "To" : "From"}</span> {listSome(t.others) || "unknown"}</td>
              <td className="tabular-nums">{t.count}</td><td className="tabular-nums">{fmtTime(t.lastAt, timezone)}</td><td>{t.action}</td>
            </tr>
          ))}
        </Table>
        {showEvents && s.events.length > 0 && <div className="border-t-4 border-line"><Table head={["Time", "Type", "Event", "Source", "Destination", "Action"]}>
          {shownEvents.map((e) => <tr key={e.id}><td className="tabular-nums">{fmtTime(e.at, timezone)}</td><td><Badge tone={severityTone[e.severity]}>{typeOf(e)}</Badge></td><td className="!whitespace-normal">{e.message}{e.details && <details className="text-xs text-muted"><summary className="cursor-pointer">What UniFi sent</summary><ul className="break-all font-mono">{e.details.map((x) => <li key={x}>{x}</li>)}</ul></details>}</td><td className="font-mono text-xs">{e.source || "–"}</td><td className="font-mono text-xs">{e.destination || "–"}</td><td>{e.action}</td></tr>)}
        </Table></div>}
      </Card>
      <Card title="Alerts" flush action={<div className="flex gap-2">
        {alerts?.some((a) => a.ackAt) && <Button aria-pressed={showAcked} onClick={() => setShowAcked(!showAcked)}>{showAcked ? "Hide acknowledged" : "Show acknowledged"}</Button>}
        {canOperate && s.openAlerts.length > 0 && <Button onClick={() => ack("all")}>Acknowledge all</Button>}
      </div>}>
        <Table head={["Time", "Severity", "Alert", "Details", ""]} empty={!!shownAlerts && !shownAlerts.length && (alerts?.length ? "No open alerts." : "No alerts yet.")}>
          {shownAlerts?.map((a) => (
            <tr key={a.id} className={a.ackAt ? "text-muted" : ""}>
              <td className="tabular-nums">{fmtTime(a.createdAt, timezone)}</td><td><Badge tone={severityTone[a.severity]}>{a.severity}</Badge></td><td className="font-medium">{a.title}</td><td className="!whitespace-normal">{a.body}</td>
              <td className="text-right">{a.ackAt ? `By ${a.ackBy}` : canOperate && <Button onClick={() => ack(a.id)}>Acknowledge</Button>}</td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title="Known devices" flush>
        <Table head={["Device", "MAC address", "Owner", "First seen", "Trusted"]} empty={!!known && !known.length && "Devices appear here after the first scan."}>
          {known?.map((k) => <tr key={k.mac}><td className="font-medium">{k.label || names.get(k.mac) || "Unknown"}</td><td className="font-mono text-xs">{k.mac}</td><td>{k.owner || "–"}</td><td className="tabular-nums">{fmtTime(k.firstSeen, timezone)}</td><td><Toggle label={`Trust ${k.label || names.get(k.mac) || k.mac}`} disabled={!canOperate} checked={k.trusted} onChange={(trusted) => change(send("PUT", "/api/devices", { mac: k.mac, trusted }), trusted ? "Marked as trusted" : "No longer trusted", "/api/devices", "/api/alerts")} /></td></tr>)}
        </Table>
      </Card>
    </Page>
  );
}
