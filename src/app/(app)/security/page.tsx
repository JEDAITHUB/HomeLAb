"use client";
import { change, fmtTime, send, useApi, useSession, useSnapshot, type OpenAlert } from "@/lib/client";
import { Badge, Button, Card, Loading, Page, severityTone, Table, Toggle } from "@/components/ui";

interface Known { mac: string; label: string; owner: string; trusted: boolean; firstSeen: string }

export default function SecurityPage() {
  const { data: s, error } = useSnapshot(), { canOperate, timezone } = useSession();
  const { data: alerts } = useApi<OpenAlert[]>("/api/alerts", { refreshInterval: 10_000 }), { data: known } = useApi<Known[]>("/api/devices", { refreshInterval: 15_000 });
  if (!s) return <Loading error={error} />;
  const ack = (id: string) => change(send("PUT", "/api/alerts", { id }), id === "all" ? "All alerts acknowledged" : "Alert acknowledged", "/api/alerts");
  const names = new Map(s.clients.map((c) => [c.mac, c.name]));
  return (
    <Page title="Security">
      <Card title="Alerts" flush action={canOperate && s.openAlerts.length > 0 && <Button onClick={() => ack("all")}>Acknowledge all</Button>}>
        <Table head={["Time", "Severity", "Alert", "Details", ""]} empty={!!alerts && !alerts.length && "No alerts yet."}>
          {alerts?.map((a) => (
            <tr key={a.id} className={a.ackAt ? "text-muted" : ""}>
              <td className="tabular-nums">{fmtTime(a.createdAt, timezone)}</td><td><Badge tone={severityTone[a.severity]}>{a.severity}</Badge></td><td className="font-medium">{a.title}</td><td className="!whitespace-normal">{a.body}</td>
              <td className="text-right">{a.ackAt ? `By ${a.ackBy}` : canOperate && <Button onClick={() => ack(a.id)}>Acknowledge</Button>}</td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title="Gateway events" flush>
        {s.eventErrors.map((e) => <p key={e} role="alert" className="mx-4 my-3 rounded-md bg-bad-soft p-3"><span className="font-medium">Some events may be missing.</span> HomeLab couldn&apos;t read them from the gateway. {e}</p>)}
        <Table head={["Time", "Type", "Event", "Source", "Destination", "Action"]} empty={!s.events.length && (s.eventErrors.length ? "Nothing to show, because the events couldn't be read." : s.gateway.name ? "The gateway reported no recent events." : "Connect UniFi in Settings > Integrations to see its events.")}>
          {s.events.map((e) => <tr key={e.id}><td className="tabular-nums">{fmtTime(e.at, timezone)}</td><td><Badge tone={severityTone[e.severity]}>{e.kind.toUpperCase()}</Badge></td><td className="!whitespace-normal">{e.message}</td><td className="font-mono text-xs">{e.source || "–"}</td><td className="font-mono text-xs">{e.destination || "–"}</td><td>{e.action}</td></tr>)}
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
