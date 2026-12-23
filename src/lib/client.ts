"use client";
import { createContext, useContext } from "react";
import useSWR, { mutate, type SWRConfiguration } from "swr";
import type { Role, Severity, Snapshot } from "./types";

export interface OpenAlert { id: string; event: string; severity: Severity; title: string; body: string; createdAt: string; ackAt: string | null; ackBy: string | null }
export interface Service { id: string; name: string; kind: string; target: string; status: string; latencyMs: number | null; detail: string; checkedAt: string | null }
export type Live = Snapshot & { openAlerts: OpenAlert[]; services: Service[] };

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !url.startsWith("/api/auth")) window.location.assign("/login");
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
}

export const send = <T = { message?: string }>(method: "POST" | "PUT" | "DELETE", url: string, body?: unknown) =>
  request<T>(url, { method, ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });

export const useApi = <T>(url: string | null, opts?: SWRConfiguration<T>) => useSWR<T>(url, request, opts);
export const useSnapshot = () => useApi<Live>("/api/snapshot", { refreshInterval: 4000, keepPreviousData: true });
export const refresh = (url = "/api/snapshot") => mutate(url);

// ---- toasts ----
export interface Toast { id: number; text: string; bad: boolean }
let toastId = 0;
export function toast(text: string, bad = false) {
  window.dispatchEvent(new CustomEvent<Toast>("homelab-toast", { detail: { id: ++toastId, text, bad } }));
}

/** Copies text. Browsers only offer the clipboard API on https and localhost, so plain http falls back to a hidden field. */
export async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* refused: try the fallback */ }
  }
  const focused = document.activeElement, el = document.createElement("textarea");
  el.value = text;
  el.readOnly = true; // keeps phone keyboards closed
  el.style.cssText = "position:fixed;top:0;left:0;opacity:0;font-size:16px";
  document.body.append(el);
  try {
    el.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    el.remove();
    if (focused instanceof HTMLElement) focused.focus();
  }
}

/** Sends a change, shows the outcome, and refreshes what it affects. Returns null on failure. */
export async function change<T extends { message?: string }>(p: Promise<T>, ok?: string, ...reload: string[]): Promise<T | null> {
  try {
    const r = await p;
    if (r.message || ok) toast(r.message ?? ok!);
    await Promise.all([refresh(), ...reload.map((u) => mutate(u))]);
    return r;
  } catch (e) {
    toast((e as Error).message, true);
    return null;
  }
}
export const act = (action: string, args: Record<string, unknown> = {}) => change(send("POST", "/api/actions", { action, args }));

// ---- session ----
export interface Session { username: string; role: Role; totpEnabled: boolean; siteName: string; timezone: string; openChat: () => void }
export const SessionContext = createContext<Session | null>(null);
export function useSession() {
  const s = useContext(SessionContext)!;
  return { ...s, canOperate: s.role !== "viewer", isAdmin: s.role === "super_admin" };
}

// ---- formatting ----
const scale = (v: number, base: number, units: string[]) => {
  let i = 0;
  while (v >= base && i < units.length - 1) { v /= base; i++; }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
};
export const fmtBps = (v: number) => scale(v, 1000, ["bps", "Kbps", "Mbps", "Gbps"]);
export const fmtBytes = (v: number) => scale(v, 1000, ["B", "KB", "MB", "GB", "TB"]);
export const fmtSpeed = (mbps: number) => (mbps >= 1000 ? `${mbps / 1000} Gbps` : `${mbps} Mbps`);
export function fmtDuration(s: number) {
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}
export function fmtAgo(iso: string | null | undefined) {
  if (!iso) return "never";
  const s = (Date.now() - Date.parse(iso)) / 1000;
  return s < 60 ? "just now" : `${fmtDuration(s).split(" ")[0]} ago`;
}
export const fmtTime = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat(undefined, { timeZone, month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(iso));
