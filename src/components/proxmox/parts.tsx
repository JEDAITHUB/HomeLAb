"use client";
import { ArrowDown, ArrowUp, ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../ui";

/** Memory and guest disks in the same 1024-based units as Proxmox's own pages. */
export function fmtSize(v: number) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(v >= 10 ? 1 : 2)} ${units[i]}`;
}
/** Older than two weeks: too old to rely on as a backup. */
export const isOld = (iso: string) => Date.now() - Date.parse(iso) > 14 * 86_400_000;
export const pct = (a: number, b: number) => (b > 0 ? (a / b) * 100 : 0);

/** A bar with its value written on it. Turns amber at `warn` and red at `bad`. */
export function Usage({ value, detail, label, warn = 80, bad = 90 }: { value: number; detail?: string; label: string; warn?: number; bad?: number }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div role="meter" aria-label={label} aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100} aria-valuetext={`${Math.round(v)}%${detail ? `, ${detail}` : ""}`} title={`${label}: ${v.toFixed(1)}%${detail ? ` (${detail})` : ""}`} className="relative h-5 w-full min-w-24 overflow-hidden rounded bg-raised">
      <div className={cn("absolute inset-y-0 left-0 transition-[width] duration-700", v >= bad ? "bg-[#ef4444]/55" : v >= warn ? "bg-[#f5a623]/55" : "bg-[#22c55e]/50 dark:bg-[#22c55e]/40")} style={{ width: `${v}%` }} />
      <p className="relative truncate px-1 text-center text-[11px] leading-5 tabular-nums"><b className="font-semibold">{v > 0 && v < 1 ? "<1" : Math.round(v)}%</b>{detail && <span className="hidden xl:inline"> ({detail})</span>}</p>
    </div>
  );
}

export const Panel = ({ title, count, aside, children }: { title: string; count?: number; aside?: ReactNode; children: ReactNode }) => (
  <section aria-label={title} className="min-w-0 overflow-hidden rounded-lg border border-line bg-surface">
    <header className="flex min-h-9 items-center justify-between gap-3 px-4 py-1.5"><h2 className="text-xs font-semibold uppercase tracking-wide text-muted">{title} {count !== undefined && <span className="ml-1 text-ink">{count}</span>}</h2>{aside}</header>
    {children}
  </section>
);

export interface Col<K extends string> { key?: K; label: string; className?: string }
export type Sort<K extends string> = { key: K; down: boolean };
export function Grid<K extends string>({ cols, sort, onSort, children, empty }: { cols: Col<K>[]; sort?: Sort<K>; onSort?: (s: Sort<K>) => void; children: ReactNode; empty?: string | false }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-[13px] [&_td]:border-t [&_td]:border-line [&_td]:px-3 [&_td]:py-1.5">
        <thead className="bg-raised"><tr>{cols.map((c) => {
          const on = !!c.key && sort?.key === c.key;
          return (
            <th key={c.label} scope="col" aria-sort={on ? (sort!.down ? "descending" : "ascending") : undefined} className={cn("whitespace-nowrap border-t border-line px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted", c.className)}>
              {c.key && onSort ? <button type="button" onClick={() => onSort({ key: c.key!, down: on ? !sort!.down : false })} className={cn("inline-flex items-center gap-1 uppercase hover:text-ink", on && "text-accent")}>{c.label}{on && (sort!.down ? <ArrowDown size={11} /> : <ArrowUp size={11} />)}</button> : c.label}
            </th>
          );
        })}</tr></thead>
        {children}
      </table>
      {empty && <p className="border-t border-line px-4 py-8 text-center text-muted">{empty}</p>}
    </div>
  );
}

export const OpenLink = ({ href, name }: { href: string; name: string }) => (
  <a href={href} target="_blank" rel="noreferrer" title={`Open ${name} in Proxmox`} aria-label={`Open ${name} in Proxmox`} className="inline-flex text-accent hover:opacity-70" onClick={(e) => e.stopPropagation()}><ExternalLink size={13} /></a>
);
export const Dot = ({ tone, label }: { tone: "good" | "warn" | "bad" | "off"; label: string }) => <span role="img" aria-label={label} title={label} className={cn("inline-block size-2 shrink-0 rounded-full", { good: "bg-good", warn: "bg-warn", bad: "bg-bad", off: "bg-muted/50" }[tone])} />;

const HUES = [210, 145, 25, 280, 330, 175, 50, 0];
export const tagColor = (tag: string) => `hsl(${HUES[[...tag].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % HUES.length]} 50% 50%)`;
