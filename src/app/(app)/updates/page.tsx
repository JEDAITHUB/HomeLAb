"use client";
import { ExternalLink } from "lucide-react";
import { useState } from "react";
import { act, change, send, useSession, useSnapshot } from "@/lib/client";
import { Badge, Button, Card, Loading, Page, Segmented, Table, type Tone } from "@/components/ui";
import type { Update } from "@/lib/types";

const TONE: Record<Update["severity"], Tone> = { security: "bad", major: "warn", minor: "accent", patch: "plain" };
const RANK = { security: 0, major: 1, minor: 2, patch: 3 };
const CAT = { all: "All", os: "Proxmox", docker: "Docker images", unifi: "UniFi", app: "Apps" } as const;

export default function UpdatesPage() {
  const { data: s, error } = useSnapshot(), { canOperate } = useSession();
  const [cat, setCat] = useState<keyof typeof CAT>("all"), [muted, setMuted] = useState(false), [confirm, setConfirm] = useState<string | null>(null);
  if (!s) return <Loading error={error} />;
  const list = s.updates.filter((u) => (cat === "all" || u.category === cat) && (muted || u.state !== "muted")).sort((a, b) => RANK[a.severity] - RANK[b.severity]);
  const review = (u: Update, state: string) => change(send("PUT", "/api/updates", { id: u.id, available: u.available, state }), state === "muted" ? "Version muted" : state === "reviewed" ? "Marked as reviewed" : "Back to pending");
  return (
    <Page title="Updates" action={<div className="flex flex-wrap gap-2"><Segmented label="Category" value={cat} onChange={setCat} options={Object.entries(CAT) as [keyof typeof CAT, string][]} /><Button aria-pressed={muted} onClick={() => setMuted(!muted)}>{muted ? "Hide muted" : "Show muted"}</Button></div>}>
      <Card flush>
        <Table head={["Severity", "Update", "On", "Installed", "Available", "State", ""]} empty={!list.length && "Everything is up to date."}>
          {list.map((u) => (
            <tr key={u.id}>
              <td><Badge tone={TONE[u.severity]}>{u.severity}</Badge></td><td className="font-medium">{u.name}{u.notesUrl && <a href={u.notesUrl} target="_blank" rel="noreferrer noopener" className="ml-2 inline-flex items-center gap-1 text-xs font-normal text-accent hover:underline">Release notes<ExternalLink size={11} /></a>}</td>
              <td>{u.target}</td><td className="tabular-nums text-muted">{u.current}</td><td className="tabular-nums">{u.available}</td><td>{u.state === "pending" ? "Pending" : u.state === "muted" ? "Muted" : "Reviewed"}</td>
              <td>{canOperate && <div className="flex justify-end gap-1.5">{confirm === u.id ? <><Button variant="primary" onClick={async () => { setConfirm(null); await act("run_update", { id: u.id }); }}>Install now?</Button><Button onClick={() => setConfirm(null)}>Cancel</Button></> : <>
                {u.state === "pending" ? <><Button onClick={() => review(u, "reviewed")}>Mark reviewed</Button><Button onClick={() => review(u, "muted")}>Mute version</Button></> : <Button onClick={() => review(u, "pending")}>Reopen</Button>}
                {s.source === "demo" && <Button variant="primary" onClick={() => setConfirm(u.id)}>Update</Button>}</>}</div>}</td>
            </tr>
          ))}
        </Table>
      </Card>
    </Page>
  );
}
