"use client";
// Small shadcn-style primitives, owned by this project.
import { X } from "lucide-react";
import { useEffect, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";
import type { Severity } from "@/lib/types";

export const cn = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export function Card({ title, action, children, className, flush }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section className={cn("min-w-0 rounded-lg border border-line bg-surface", className)}>
      {title && (
        <header className="flex min-h-11 flex-wrap items-center justify-between gap-2 px-4 pt-2">
          <h2 className="text-[13px] font-semibold">{title}</h2>
          {action}
        </header>
      )}
      <div className={flush ? "" : "p-4 pt-2"}>{children}</div>
    </section>
  );
}

type Variant = "default" | "primary" | "danger" | "ghost";
const VARIANTS: Record<Variant, string> = {
  default: "border-line bg-surface hover:bg-raised",
  primary: "border-transparent bg-[#006fff] text-white hover:bg-[#005ed9]",
  danger: "border-transparent bg-bad-soft text-bad hover:brightness-95",
  ghost: "border-transparent hover:bg-raised",
};
export function Button({ variant = "default", className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      type="button"
      className={cn("inline-flex min-h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border px-3 text-[13px] font-medium transition-colors disabled:opacity-50", VARIANTS[variant], className)}
      {...p}
    />
  );
}
export function IconButton({ label, className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" aria-label={label} title={label} className={cn("inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-raised hover:text-ink disabled:opacity-40", className)} {...p} />;
}

const field = "h-9 min-w-0 rounded-md border border-line bg-surface px-3 text-[13px] placeholder:text-muted/70";
export const Input = ({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) => <input className={cn(field, !className?.includes("w-") && "w-full", className)} {...p} />;
export const Select = ({ className, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => <select className={cn(field, !className?.includes("w-") && "w-full", className)} {...p} />;
export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-muted">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}
export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button" role="switch" aria-checked={checked} aria-label={label} title={label} disabled={disabled} onClick={() => onChange(!checked)}
      className={cn("relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50", checked ? "bg-[#006fff]" : "bg-muted/40")}
    >
      <span className={cn("absolute left-0.5 top-0.5 size-4 rounded-full bg-white transition-transform", checked && "translate-x-4")} />
    </button>
  );
}
export function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: readonly (readonly [T, string])[]; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex max-w-full overflow-x-auto rounded-md border border-line bg-raised p-0.5">
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)} className={cn("whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium", value === v ? "bg-surface text-accent shadow-sm" : "text-muted hover:text-ink")}>{text}</button>
      ))}
    </div>
  );
}

export type Tone = "good" | "warn" | "bad" | "accent" | "plain";
const TONES: Record<Tone, string> = {
  good: "bg-good-soft text-good", warn: "bg-warn-soft text-warn", bad: "bg-bad-soft text-bad", accent: "bg-accent-soft text-accent", plain: "bg-raised text-muted",
};
export const Badge = ({ tone = "plain", children }: { tone?: Tone; children: ReactNode }) => (
  <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-medium", TONES[tone])}>{children}</span>
);
export const severityTone: Record<Severity, Tone> = { info: "accent", warning: "warn", critical: "bad" };
export function Status({ up, text }: { up: boolean | null; text?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span className={cn("size-2 rounded-full", up === null ? "bg-warn" : up ? "bg-good" : "bg-bad")} />
      {text ?? (up ? "Online" : "Offline")}
    </span>
  );
}

export function Meter({ value, label, goodHigh }: { value: number; label?: string; goodHigh?: boolean }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className="flex items-center gap-2" role="meter" aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100} aria-label={label ?? "Usage"}>
      <div className="h-1.5 min-w-10 flex-1 overflow-hidden rounded-full bg-raised"><div className={cn("h-full rounded-full", (goodHigh ? v < 50 : v > 90) ? "bg-bad" : (goodHigh ? v < 75 : v > 75) ? "bg-warn" : "bg-accent")} style={{ width: `${v}%` }} /></div>
      <span className="w-8 text-right text-xs tabular-nums text-muted">{Math.round(v)}%</span>
    </div>
  );
}

export function Table({ head, children, empty }: { head: string[]; children: ReactNode; empty?: string | false }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-[13px] [&_td]:whitespace-nowrap [&_td]:border-t [&_td]:border-line [&_td]:px-4 [&_td]:py-2">
        <thead><tr>{head.map((h, i) => <th key={i} className="whitespace-nowrap px-4 py-2 text-xs font-medium text-muted">{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
      {empty && <p className="border-t border-line px-4 py-8 text-center text-muted">{empty}</p>}
    </div>
  );
}

/** Slide-over panel. Closes on Escape, moves focus in and returns it afterwards. */
export function Drawer({ title, onClose, children, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null), close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close.current(); };
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("keydown", key); before?.focus?.(); };
  }, []);
  return (
    <div ref={ref} role="dialog" aria-label={typeof title === "string" ? title : "Details"} tabIndex={-1} className={cn("drawer-in fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l border-line bg-surface shadow-xl outline-none", wide ? "sm:w-[560px]" : "sm:w-[400px]")}>
      <header className="flex h-13 shrink-0 items-center justify-between gap-2 border-b border-line px-4">
        <h2 className="min-w-0 truncate text-sm font-semibold">{title}</h2>
        <IconButton label="Close" onClick={onClose}><X size={16} /></IconButton>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  );
}

export const Page = ({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) => (
  <div className="mx-auto max-w-[1500px] space-y-4 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-lg font-semibold">{title}</h1>{action}</div>
    {children}
  </div>
);
export const Loading = ({ error }: { error?: Error }) => <p role="status" className="p-10 text-center text-muted">{error ? `Couldn't load this: ${error.message}` : "Loading…"}</p>;
export const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex items-start justify-between gap-4 py-1.5"><dt className="shrink-0 text-muted">{label}</dt><dd className="min-w-0 break-words text-right font-medium">{children}</dd></div>
);
