"use client";
import { ArrowUpCircle, FileText, Play, RotateCw, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { act, fmtAgo, fmtBytes, useApi, useSession, useSnapshot } from "@/lib/client";
import { Badge, Card, Drawer, IconButton, Loading, Page, Select, Status, Table, Button } from "@/components/ui";
import type { Container } from "@/lib/types";

export default function DockerPage() {
  const { data: s, error } = useSnapshot(), { canOperate } = useSession();
  const [host, setHost] = useState(""), [logs, setLogs] = useState<Container | null>(null), [confirm, setConfirm] = useState<{ c: Container; op: "stop" | "restart" | "update" } | null>(null);
  if (!s) return <Loading error={error} />;
  const list = s.containers.filter((c) => !host || c.hostId === host), hasUpdate = (c: Container) => s.updates.some((u) => u.category === "docker" && u.state !== "muted" && (c.image === u.name || c.image.startsWith(`${u.name}:`)));
  const ask = { stop: "Stop", restart: "Restart", update: "Pull the new image for" };
  return (
    <Page title="Docker" action={<Select className="w-48" value={host} onChange={(e) => setHost(e.target.value)} aria-label="Docker host"><option value="">All hosts</option>{s.dockerHosts.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}</Select>}>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {s.dockerHosts.map((h) => { const mine = s.containers.filter((c) => c.hostId === h.id); return (
          <Card key={h.id} title={h.name} action={<Status up={h.online} />}><p className="text-lg font-semibold">{mine.filter((c) => c.status === "running").length} of {mine.length} running</p><p className="text-xs text-muted">Docker {h.version}. {h.images} images, {h.volumes} volumes.</p><p className="truncate text-xs text-muted">{h.address}</p></Card>
        ); })}
      </div>
      <Card title="Containers" flush>
        {confirm && <div role="alertdialog" aria-label="Confirm" className="mx-4 mb-2 flex flex-wrap items-center gap-2 rounded-md bg-raised p-3"><span className="flex-1">{ask[confirm.op]} <b>{confirm.c.name}</b>?</span><Button variant={confirm.op === "stop" ? "danger" : "primary"} onClick={async () => { const x = confirm; setConfirm(null); await act("container_action", { id: x.c.id, op: x.op }); }}>Yes</Button><Button onClick={() => setConfirm(null)}>Cancel</Button></div>}
        <Table head={["Container", "Image", "Stack", "Host", "Status", "Ports", "CPU", "Memory", "Created", ""]} empty={!list.length && "No containers. Add a Docker host in Settings."}>
          {list.map((c) => (
            <tr key={c.id}>
              <td className="font-medium">{c.name}</td><td className="text-muted">{c.image} {hasUpdate(c) && <Badge tone="accent">Update</Badge>}</td><td>{c.stack || "–"}</td><td>{c.hostName}</td>
              <td><span className="flex items-center gap-2"><Status up={c.status === "running" ? true : c.status === "exited" ? false : null} text={{ running: "Running", exited: "Stopped", restarting: "Restarting" }[c.status]} />{c.health === "unhealthy" && <Badge tone="bad">Unhealthy</Badge>}</span></td>
              <td className="tabular-nums">{c.ports.join(", ") || "–"}</td><td className="tabular-nums">{c.cpu === null ? "–" : `${c.cpu.toFixed(1)}%`}</td><td className="tabular-nums">{c.memUsed === null ? "–" : fmtBytes(c.memUsed)}</td><td>{fmtAgo(c.startedAt)}</td>
              <td><div className="flex justify-end">
                <IconButton label={`Logs of ${c.name}`} onClick={() => setLogs(c)}><FileText size={15} /></IconButton>
                {canOperate && <>{hasUpdate(c) && <IconButton label={`Update ${c.name}`} onClick={() => setConfirm({ c, op: "update" })}><ArrowUpCircle size={15} /></IconButton>}
                  {c.status === "exited" ? <IconButton label={`Start ${c.name}`} onClick={() => act("container_action", { id: c.id, op: "start" })}><Play size={15} /></IconButton> : <><IconButton label={`Restart ${c.name}`} onClick={() => setConfirm({ c, op: "restart" })}><RotateCw size={15} /></IconButton><IconButton label={`Stop ${c.name}`} onClick={() => setConfirm({ c, op: "stop" })}><Square size={15} /></IconButton></>}</>}
              </div></td>
            </tr>
          ))}
        </Table>
      </Card>
      {logs && <Logs c={logs} onClose={() => setLogs(null)} />}
    </Page>
  );
}

function Logs({ c, onClose }: { c: Container; onClose: () => void }) {
  const { data, error } = useApi<{ logs: string }>(`/api/containers/logs?id=${encodeURIComponent(c.id)}`, { refreshInterval: 3000 });
  const box = useRef<HTMLPreElement>(null), pinned = useRef(true);
  useEffect(() => { if (box.current && pinned.current) box.current.scrollTop = box.current.scrollHeight; }, [data]);
  return (
    <Drawer wide title={`${c.name} logs`} onClose={onClose}>
      <pre ref={box} onScroll={(e) => { const b = e.currentTarget; pinned.current = b.scrollHeight - b.scrollTop - b.clientHeight < 40; }} className="h-full overflow-auto whitespace-pre-wrap break-all bg-[#111316] p-4 font-mono text-xs leading-relaxed text-[#d5d9df]">{error ? error.message : data ? data.logs || "No log output." : "Loading…"}</pre>
    </Drawer>
  );
}
