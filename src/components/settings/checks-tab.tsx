"use client";
import { Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { change, fmtAgo, send, useSnapshot, type Service } from "@/lib/client";
import { Button, Card, Drawer, Field, IconButton, Input, Loading, Select, Status, Table } from "../ui";

export const CheckStatus = ({ c }: { c: Service }) => <Status up={c.status === "unknown" ? null : c.status === "up"} text={c.status === "up" ? "Up" : c.status === "down" ? `Down: ${c.detail}` : "Waiting"} />;

export function ChecksTab() {
  const { data: s, error } = useSnapshot(), [adding, setAdding] = useState(false);
  if (!s) return <Loading error={error} />;
  return (
    <Card title="Checks for other servers and services" flush action={<Button onClick={() => setAdding(true)}><Plus size={14} />Add check</Button>}>
      <Table head={["Name", "Check", "Target", "Status", "Response", "Last checked", ""]} empty={!s.services.length && "Add a ping, web or port check for a NAS, a Windows server or any appliance. The results show on the Dashboard."}>
        {s.services.map((c) => <tr key={c.id}><td className="font-medium">{c.name}</td><td>{c.kind.toUpperCase()}</td><td className="font-mono text-xs">{c.target}</td><td><CheckStatus c={c} /></td><td className="tabular-nums">{c.latencyMs === null ? "–" : `${c.latencyMs.toFixed(0)} ms`}</td><td>{fmtAgo(c.checkedAt)}</td><td className="text-right"><IconButton label={`Remove ${c.name}`} onClick={() => change(send("DELETE", `/api/services?id=${c.id}`), "Check removed")}><Trash2 size={15} /></IconButton></td></tr>)}
      </Table>
      {adding && <AddCheck onClose={() => setAdding(false)} />}
    </Card>
  );
}

function AddCheck({ onClose }: { onClose: () => void }) {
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
