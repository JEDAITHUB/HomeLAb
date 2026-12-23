import { BlockList, isIP } from "node:net";

/** True when `ip` matches a comma separated list of IPs / CIDRs. An empty list allows all. */
export function ipAllowed(ip: string, list: string): boolean {
  const entries = list.split(",").map((s) => s.trim()).filter(Boolean);
  if (!entries.length) return true;
  const version = isIP(ip);
  if (!version) return false;
  const allow = new BlockList();
  for (const e of entries) addEntry(allow, e);
  return allow.check(ip, version === 6 ? "ipv6" : "ipv4");
}

function addEntry(list: BlockList, entry: string) {
  const [addr, prefix] = entry.split("/");
  const v = isIP(addr);
  if (!v) throw new Error(`Invalid IP or CIDR: ${entry}`);
  const type = v === 6 ? "ipv6" : "ipv4";
  if (prefix === undefined) return list.addAddress(addr, type);
  const bits = Number(prefix);
  if (!/^\d+$/.test(prefix) || bits > (v === 6 ? 128 : 32)) throw new Error(`Invalid IP or CIDR: ${entry}`);
  list.addSubnet(addr, bits, type);
}

export function validateIpList(list: string) {
  const b = new BlockList();
  for (const e of list.split(",").map((s) => s.trim()).filter(Boolean)) addEntry(b, e);
}

// ---- Sliding-window rate limiter (in memory, one process) ----
const g = globalThis as unknown as { __homelabRate?: Map<string, number[]> };
const hits: Map<string, number[]> = (g.__homelabRate ??= new Map());

export function rateCount(key: string, windowMs: number, now = Date.now()): number {
  const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (list.length) hits.set(key, list);
  else hits.delete(key);
  return list.length;
}
export function rateHit(key: string, now = Date.now()) {
  if (hits.size > 10_000) hits.delete(hits.keys().next().value!);
  hits.set(key, [...(hits.get(key) ?? []).slice(-99), now]);
}
export const rateReset = (key: string) => void hits.delete(key);
