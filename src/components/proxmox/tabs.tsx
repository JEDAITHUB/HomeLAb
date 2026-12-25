"use client";
import { fmtAgo, fmtBytes, fmtTime, useSession, type Live } from "@/lib/client";
import { Badge } from "../ui";
import { BackupBadge } from "./overview";
import { Grid, Panel, pct, Usage } from "./parts";

const cols = (...labels: string[]) => labels.map((label) => ({ label }));

export function StorageTab({ s }: { s: Live }) {
  const list = new Map<string, { name: string; type: string; used: number; total: number; shared: boolean; nodes: string[] }>();
  for (const n of [...s.nodes].sort((a, b) => a.name.localeCompare(b.name))) for (const d of n.storage) {
    const key = d.shared ? `${n.cluster}|${d.name}` : `${n.id}|${d.name}`, old = list.get(key);
    if (old) old.nodes.push(n.name); else list.set(key, { ...d, nodes: [n.name] });
  }
  const rows = [...list.values()].sort((a, b) => Number(b.shared) - Number(a.shared) || a.nodes[0].localeCompare(b.nodes[0]) || a.name.localeCompare(b.name));
  const pools = s.nodes.flatMap((n) => n.zfs.map((z) => ({ ...z, node: n.name }))), disks = s.nodes.flatMap((n) => n.disks.map((d, i) => ({ ...d, node: n.name, key: `${n.id}-${i}` })));
  return (
    <>
      <Panel title="Storage" count={rows.length}>
        <Grid cols={[{ label: "Name" }, { label: "Node" }, { label: "Type" }, { label: "Used", className: "w-[40%]" }, { label: "Free" }]} empty={!rows.length && "No storage found."}>
          <tbody>{rows.map((d) => <tr key={`${d.nodes[0]}|${d.name}`}><td className="font-medium">{d.name}</td><td>{d.shared ? <span title={d.nodes.join(", ")}><Badge tone="accent">Shared, {d.nodes.length} {d.nodes.length === 1 ? "node" : "nodes"}</Badge></span> : d.nodes[0]}</td><td className="text-muted">{d.type}</td><td><Usage label={d.name} value={pct(d.used, d.total)} detail={`${fmtBytes(d.used)}/${fmtBytes(d.total)}`} /></td><td className="whitespace-nowrap tabular-nums">{fmtBytes(Math.max(0, d.total - d.used))}</td></tr>)}</tbody>
        </Grid>
      </Panel>
      {!!disks.length && <Panel title="Physical disks" count={disks.length}><Grid cols={cols("Node", "Model", "Type", "Size", "Health", "Life used")}>
        <tbody>{disks.map((d) => <tr key={d.key}><td>{d.node}</td><td className="font-medium">{d.model || "–"}</td><td className="uppercase text-muted">{d.type}</td><td className="whitespace-nowrap tabular-nums">{d.size ? fmtBytes(d.size) : "–"}</td><td><Badge tone={d.healthy ? "good" : "bad"}>{d.healthy ? "Healthy" : "Failing"}</Badge></td><td className="tabular-nums">{d.wear === null ? "–" : `${d.wear}%`}</td></tr>)}</tbody>
      </Grid></Panel>}
      {!!pools.length && <Panel title="ZFS pools" count={pools.length}><Grid cols={cols("Pool", "Node", "Health")}><tbody>{pools.map((z) => <tr key={`${z.node}-${z.name}`}><td className="font-medium">{z.name}</td><td>{z.node}</td><td><Badge tone={z.health === "ONLINE" ? "good" : "bad"}>{z.health}</Badge></td></tr>)}</tbody></Grid></Panel>}
    </>
  );
}

export function ReplicationTab({ s }: { s: Live }) {
  const name = new Map(s.guests.map((g) => [g.vmid, g.name]));
  return (
    <Panel title="Replication" count={s.replication.length}>
      <Grid cols={cols("Guest", "From", "To", "Schedule", "Last copy", "Status")} empty={!s.replication.length && "No replication jobs. Proxmox can copy guests on ZFS storage to another node every few minutes. Set it up in Proxmox under Datacenter > Replication."}>
        <tbody>{s.replication.map((r) => <tr key={r.id}><td className="font-medium">{name.get(r.vmid) ?? r.vmid}</td><td>{r.source}</td><td>{r.target}</td><td className="tabular-nums">{r.schedule}</td><td>{fmtAgo(r.lastSync)}</td><td><Badge tone={!r.enabled ? "plain" : r.error ? "bad" : "good"}>{!r.enabled ? "Off" : r.error ? "Failing" : "OK"}</Badge>{r.error && <span className="ml-2 text-xs text-muted">{r.error}</span>}</td></tr>)}</tbody>
      </Grid>
    </Panel>
  );
}

export function BackupsTab({ s }: { s: Live }) {
  const { timezone } = useSession();
  const rank = (g: Live["guests"][number]) => (!g.lastBackup ? 0 : g.lastBackup.ok ? 2 : 1), none = s.guests.filter((g) => !g.lastBackup).length;
  const rows = [...s.guests].sort((a, b) => rank(a) - rank(b) || (a.lastBackup?.at ?? "").localeCompare(b.lastBackup?.at ?? "") || a.name.localeCompare(b.name));
  return (
    <>
      <Panel title="Backup jobs" count={s.backupJobs.length}>
        <Grid cols={cols("Guests", "Schedule", "Storage", "Next run", "Status")} empty={!s.backupJobs.length && "No scheduled backups found. Set them up in Proxmox under Datacenter > Backup."}>
          <tbody>{s.backupJobs.map((j) => <tr key={j.id}><td className="font-medium">{j.guests}</td><td className="tabular-nums">{j.schedule}</td><td>{j.storage || "–"}</td><td className="whitespace-nowrap">{j.enabled && j.nextRun ? fmtTime(j.nextRun, timezone) : "–"}</td><td><Badge tone={j.enabled ? "good" : "plain"}>{j.enabled ? "On" : "Off"}</Badge></td></tr>)}</tbody>
        </Grid>
      </Panel>
      <Panel title="Last backup of each guest" count={rows.length} aside={!!none && <Badge tone="warn">{none} without a backup</Badge>}>
        <Grid cols={cols("Name", "Type", "ID", "Node", "Last backup", "Finished")}>
          <tbody>{rows.map((g) => <tr key={g.id}><td className="font-medium">{g.name}</td><td><Badge tone={g.type === "vm" ? "accent" : "good"}>{g.type.toUpperCase()}</Badge></td><td className="tabular-nums text-muted">{g.vmid}</td><td>{g.node}</td><td><BackupBadge g={g} /></td><td className="whitespace-nowrap text-muted">{g.lastBackup ? new Intl.DateTimeFormat(undefined, { timeZone: timezone, dateStyle: "medium", timeStyle: "short" }).format(new Date(g.lastBackup.at)) : "–"}</td></tr>)}</tbody>
        </Grid>
        <p className="border-t border-line px-4 py-2 text-xs text-muted">This comes from Proxmox&apos;s task history, which forgets old tasks. A backup made with another tool doesn&apos;t show here.</p>
      </Panel>
    </>
  );
}
