"use client";
import { useState } from "react";
import { useSnapshot } from "@/lib/client";
import { Overview } from "@/components/proxmox/overview";
import { BackupsTab, ReplicationTab, StorageTab } from "@/components/proxmox/tabs";
import { Card, cn, Loading } from "@/components/ui";

const TABS = { overview: ["Overview", Overview], storage: ["Storage", StorageTab], replication: ["Replication", ReplicationTab], backups: ["Backups", BackupsTab] } as const;

export default function ProxmoxPage() {
  const { data: s, error } = useSnapshot(), [tab, setTab] = useState<keyof typeof TABS>("overview");
  if (!s) return <Loading error={error} />;
  const View = TABS[tab][1];
  return (
    <div className="mx-auto max-w-[2000px] space-y-3 p-4 pb-20 pt-2">
      <h1 className="sr-only">Proxmox</h1>
      <div role="group" aria-label="Section" className="flex gap-5 overflow-x-auto overflow-y-hidden border-b border-line">{Object.entries(TABS).map(([k, [label]]) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k as keyof typeof TABS)} className={cn("border-b-2 px-1 py-2.5 text-sm font-medium", tab === k ? "border-accent text-accent" : "border-transparent text-muted hover:text-ink")}>{label}</button>)}</div>
      {s.nodes.length ? <View s={s} /> : <Card><p className="py-8 text-center text-muted">No Proxmox nodes yet. Add Proxmox under Settings &gt; Integrations.</p></Card>}
    </div>
  );
}
