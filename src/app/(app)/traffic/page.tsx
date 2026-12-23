"use client";
import { useState } from "react";
import { act, fmtTime, useSession, useSnapshot } from "@/lib/client";
import { Badge, Button, Card, Input, Loading, Page, Select, Table } from "@/components/ui";

export default function TrafficPage() {
  const { data: s, error } = useSnapshot(), { canOperate, timezone } = useSession();
  const [q, setQ] = useState(""), [client, setClient] = useState(""), [cat, setCat] = useState(""), [domain, setDomain] = useState("");
  if (!s) return <Loading error={error} />;
  const list = s.dns.filter((e) => e.domain.includes(q.toLowerCase()) && (!client || e.clientIp === client) && (!cat || e.category === cat));
  const blocked = new Set(s.blockedDomains), who = new Map(s.dns.map((e) => [e.clientIp, e.clientName]));
  const setBlock = (d: string, b: boolean) => act("block_domain", { domain: d, blocked: b });
  return (
    <Page title="Sites and domains">
      <div className="flex flex-wrap gap-2">
        <Input className="w-60" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search domains" aria-label="Search domains" />
        <Select className="w-48" value={client} onChange={(e) => setClient(e.target.value)} aria-label="Device"><option value="">All devices</option>{[...who].sort((a, b) => a[1].localeCompare(b[1])).map(([ip, n]) => <option key={ip} value={ip}>{n}</option>)}</Select>
        <Select className="w-44" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category"><option value="">All categories</option>{[...new Set(s.dns.map((e) => e.category).filter(Boolean))].sort().map((c) => <option key={c}>{c}</option>)}</Select>
      </div>
      <Card title={`${list.length} lookups`} flush>
        <Table head={["Time", "Device", "Domain", "Category", "Result", ""]} empty={!list.length && (s.dns.length ? "Nothing matches these filters." : "Connect AdGuard Home or Pi-hole in Settings to see domains.")}>
          {list.slice(0, 200).map((e) => (
            <tr key={e.id}>
              <td className="tabular-nums">{fmtTime(e.at, timezone)}</td><td><button type="button" className="hover:text-accent" onClick={() => setClient(e.clientIp)}>{e.clientName}</button></td><td className="font-medium">{e.domain}</td><td>{e.category || "–"}</td>
              <td>{e.blocked ? <Badge tone="bad">Blocked</Badge> : <Badge tone="good">Allowed</Badge>}</td>
              <td className="text-right">{canOperate && <Button onClick={() => setBlock(e.domain, !blocked.has(e.domain))}>{blocked.has(e.domain) ? "Allow" : "Block"}</Button>}</td>
            </tr>
          ))}
        </Table>
        {list.length > 200 && <p className="border-t border-line px-4 py-2 text-xs text-muted">Showing the newest 200. Use the filters to narrow the list.</p>}
      </Card>
      <Card title="Blocked domains">
        {canOperate && <form className="mb-3 flex max-w-md gap-2" onSubmit={async (e) => { e.preventDefault(); if (await setBlock(domain, true)) setDomain(""); }}><Input value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="example.com" aria-label="Domain to block" /><Button type="submit" variant="primary" disabled={!domain}>Block domain</Button></form>}
        {!s.blockedDomains.length && <p className="text-muted">No domains are blocked by hand.</p>}
        <ul className="flex flex-wrap gap-2">{s.blockedDomains.map((d) => <li key={d} className="flex items-center gap-2 rounded-md border border-line py-1 pl-3 pr-1">{d}{canOperate && <Button variant="ghost" className="min-h-6 px-2 text-xs" onClick={() => setBlock(d, false)}>Allow</Button>}</li>)}</ul>
      </Card>
    </Page>
  );
}
