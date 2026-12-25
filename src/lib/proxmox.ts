// Pure helpers that turn Proxmox's answers into what HomeLab shows.
import type { Guest, HistoryPoint } from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- third-party JSON
type J = any;
const num = (v: unknown): number | null => { const n = typeof v === "string" && v.trim() ? Number(v) : v; return typeof n === "number" && Number.isFinite(n) ? n : null; };

/** One backup task can cover many guests, and only its log says how each of them went. */
export function backupResults(lines: string[]): { vmid: number; ok: boolean }[] {
  return lines.flatMap((l) => {
    const m = /^INFO: Finished Backup of VM (\d+)/.exec(l) ?? /^ERROR: Backup of VM (\d+) failed/.exec(l);
    return m ? [{ vmid: Number(m[1]), ok: l.startsWith("INFO") }] : [];
  });
}

/** Real disks from the guest agent's list. Read-only images and repeated mounts of one disk are left out. */
export function filesystems(list: J): Guest["filesystems"] {
  const seen = new Map<string, Guest["filesystems"][number]>();
  for (const f of Array.isArray(list) ? list : []) {
    const total = num(f["total-bytes"]), used = num(f["used-bytes"]), mount = String(f.mountpoint ?? "");
    if (!total || used === null || /squashfs|erofs|iso9660|udf|cdfs|overlay|tmpfs/i.test(f.type ?? "")) continue;
    const key = String(f.name || mount), old = seen.get(key);
    if (!old || mount.length < old.mount.length) seen.set(key, { mount, used, total });
  }
  return [...seen.values()].sort((a, b) => b.total - a.total).slice(0, 8);
}

/** `agent: 1` or `agent: enabled=1,...` in a VM's config. */
export const hasAgent = (config: J) => /^(1|enabled=1)(,|$)/.test(String(config?.agent ?? ""));
export const splitTags = (tags: unknown) => String(tags ?? "").split(/[;, ]+/).filter(Boolean);

export const HISTORY = { "1h": [3_600_000, "hour"], "12h": [43_200_000, "day"], "24h": [86_400_000, "day"], "7d": [604_800_000, "week"] } as const;
export type HistoryRange = keyof typeof HISTORY;

/** Proxmox's own measurements. Points from before the machine existed, or while it was off, have no CPU value. */
export function historyPoints(rows: J, from: number): HistoryPoint[] {
  return (Array.isArray(rows) ? rows : []).flatMap((r) => {
    const t = (num(r.time) ?? 0) * 1000, cpu = num(r.cpu);
    if (t < from || cpu === null) return [];
    const used = num(r.memused) ?? num(r.mem), total = num(r.memtotal) ?? num(r.maxmem), bits = (v: unknown) => { const n = num(v); return n === null ? null : n * 8; };
    return [{ t, cpu: cpu * 100, mem: used !== null && total ? (used / total) * 100 : null, netIn: bits(r.netin), netOut: bits(r.netout), diskRead: num(r.diskread), diskWrite: num(r.diskwrite) }];
  });
}
