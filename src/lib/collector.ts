// Background worker. Runs inside the server process, polls every source,
// keeps the latest snapshot in memory, stores metrics and raises alerts.
import { execFile } from "node:child_process";
import net from "node:net";
import { db } from "./db";
import { DemoLab, demoMetric } from "./demo";
import { collectors, type Conn, type Part } from "./integrations";
import { linkSystems } from "./link";
import { raiseAlert } from "./notify";
import { getSecret, getSetting } from "./settings";
import { groupThreats, listSome, THREATS } from "./threats";
import type { MetricPoint, Snapshot } from "./types";

interface State {
  timer: NodeJS.Timeout | null;
  demo: DemoLab | null;
  snap: Snapshot | null;
  parts: Map<string, Part>;
  busy: Promise<void> | null;
  prevOnline: Map<string, boolean>;
  lastMetric: number;
  lastSlow: number;
  highLatency: number;
}
const g = globalThis as unknown as { __homelab?: State };
const S: State = (g.__homelab ??= {
  timer: null, demo: null, snap: null, parts: new Map(), busy: null, prevOnline: new Map(), lastMetric: 0, lastSlow: 0, highLatency: 0,
});

const DEMO_MS = 3000, LIVE_MS = 15_000;

export const demoLab = () => (S.demo ??= new DemoLab());

export async function connections(where: { id?: string; type?: string } = {}): Promise<Conn[]> {
  const rows = await db.integration.findMany({ where: { ...where, enabled: true } });
  return Promise.all(rows.map(async (r) => ({
    id: r.id, type: r.type, name: r.name, url: r.url, verifyTls: r.verifyTls, config: JSON.parse(r.config), secret: await getSecret(`integration:${r.id}`),
  })));
}

const EMPTY: Omit<Snapshot, "source" | "at"> = {
  gateway: { name: "", model: "", ip: "", wanIp: "", uptimeS: 0 },
  internet: { online: false, isp: "", downBps: 0, upBps: 0, latencyMs: 0, lossPct: 0, connections: 0, speedTest: null },
  devices: [], cables: [], clients: [], vlans: [], wifi: [], nodes: [], guests: [], backupJobs: [], replication: [], dockerHosts: [], containers: [], updates: [], dns: [],
  blockedDomains: [], events: [], eventErrors: [], apps: [],
};

function merge(parts: Iterable<Part>): Snapshot {
  const out = { ...structuredClone(EMPTY), source: "live" as const, at: new Date().toISOString() } as Snapshot;
  for (const p of parts) {
    for (const [k, v] of Object.entries(p)) {
      const key = k as keyof Part;
      if (Array.isArray(v)) (out[key] as unknown[]) = [...(out[key] as unknown[]), ...v];
      else if (v) (out as unknown as Record<string, unknown>)[key] = v;
    }
  }
  // DNS logs only know IPs; attach client identity.
  const byIp = new Map(out.clients.map((c) => [c.ip, c]));
  out.dns = out.dns.map((e) => {
    const c = byIp.get(e.clientIp);
    return c ? { ...e, clientMac: c.mac, clientName: c.name } : e;
  }).sort((a, b) => b.at.localeCompare(a.at));
  // Stack rack-mountable gear in discovery order.
  let u = 1;
  for (const d of out.devices) if (d.rackU) { const size = d.rackU; d.rackU = u; u += size; }
  return linkSystems(out);
}

async function pollLive() {
  const conns = await connections();
  const ids = new Set(conns.map((c) => c.id));
  for (const id of S.parts.keys()) if (!ids.has(id)) S.parts.delete(id);
  await Promise.all(conns.map(async (c) => {
    try {
      S.parts.set(c.id, await collectors[c.type](c));
      await db.integration.updateMany({ where: { id: c.id }, data: { lastSyncAt: new Date(), lastError: null } });
    } catch (e) {
      // Keep the last good data for display; the settings page shows the error.
      const lastError = (e as Error).message.slice(0, 400);
      if (c.type === "unifi") S.parts.set(c.id, { ...S.parts.get(c.id), eventErrors: [lastError] });
      await db.integration.updateMany({ where: { id: c.id }, data: { lastError } });
    }
  }));
  return merge(S.parts.values());
}

export async function tick(): Promise<void> {
  if (S.busy) return S.busy;
  S.busy = (async () => {
    const general = await getSetting("general");
    const next = general.demoMode ? demoLab().snapshot() : await pollLive();
    if (S.snap && S.snap.source !== next.source) S.prevOnline.clear();
    S.snap = next;
    await detect(next);
    const now = Date.now();
    if (next.source === "live" && now - S.lastMetric > 55_000 && next.gateway.ip) {
      S.lastMetric = now;
      const { downBps, upBps, latencyMs, lossPct, connections: conn } = next.internet;
      await db.metricSample.create({ data: { ts: new Date(now), downBps, upBps, latencyMs, lossPct, connections: Math.round(conn) } });
    }
    if (now - S.lastSlow > 60_000) {
      S.lastSlow = now;
      await runServiceChecks();
      await prune(general.retentionDays);
    }
  })().catch((e) => console.error("Collector:", e)).finally(() => { S.busy = null; });
  return S.busy;
}

export function startCollector() {
  if (S.timer) return;
  const loop = async () => {
    await tick();
    S.timer = setTimeout(loop, S.snap?.source === "live" ? LIVE_MS : DEMO_MS);
  };
  S.timer = setTimeout(loop, 0);
}

export function resetCollector() {
  S.snap = null;
  S.parts.clear();
  S.prevOnline.clear();
}

async function detect(s: Snapshot) {
  // --- unknown devices ---
  const known = new Set((await db.knownDevice.findMany({ select: { mac: true } })).map((k) => k.mac));
  const fresh = s.clients.filter((c) => !known.has(c.mac));
  if (fresh.length) {
    const demo = s.source === "demo";
    // The first sync is the baseline: record everything without raising a flood of alerts.
    const baseline = (await db.knownDevice.count({ where: { demo } })) === 0;
    for (const c of fresh) {
      const demoTrusted = demo && c.icon !== "unknown";
      await db.knownDevice.upsert({ where: { mac: c.mac }, update: {}, create: { mac: c.mac, demo, trusted: demoTrusted } });
      if (!baseline || (demo && !demoTrusted)) {
        const random = parseInt(c.mac[1], 16) & 2 && !demo ? " The address is randomised, so it may be a phone using a private MAC." : "";
        await raiseAlert("new_device", "warning", `New device: ${c.name}`, `${c.mac}${c.ip ? ` at ${c.ip}` : ""} joined${c.attachedLabel ? ` via ${c.attachedLabel}` : " the network"}.${random}`, `new:${c.mac}`);
      }
    }
  }
  // --- two MACs claiming one IP ---
  const byIp = new Map<string, string>();
  for (const c of s.clients) {
    if (!c.ip || c.blocked) continue;
    const other = byIp.get(c.ip);
    if (other && other !== c.mac) await raiseAlert("intrusion", "critical", `Possible ARP spoofing on ${c.ip}`, `${other} and ${c.mac} both claim this address.`, `arp:${c.ip}`);
    byIp.set(c.ip, c.mac);
  }
  // --- threats: one alert per kind and device, kept up to date while it's open ---
  const recent = s.events.filter((e) => Date.now() - Date.parse(e.at) < 3_600_000);
  for (const t of groupThreats(recent)) {
    if (t.action === "blocked" && t.severity !== "critical") continue; // already stopped by the gateway: listed, but no alert
    const key = `threat:${t.id}`, title = `${THREATS[t.category].label}: ${t.device || "your network"}`;
    const body = `${t.count} ${t.count === 1 ? "event" : "events"} in the last hour${t.others.length ? `, ${t.outgoing ? "to" : "from"} ${listSome(t.others)}` : ""}. ${t.action === "blocked" ? "Blocked by the gateway." : "Detected, not blocked."}`;
    // An acknowledged threat stays quiet for a day, unless it gets worse.
    const last = await db.alert.findFirst({ where: { dedupeKey: key, OR: [{ ackAt: null }, { ackAt: { gt: new Date(Date.now() - 86_400_000) } }] }, orderBy: { createdAt: "desc" } });
    const worse = last?.severity !== "critical" && t.severity === "critical";
    if (last && !worse) { if (!last.ackAt && last.body !== body) await db.alert.update({ where: { id: last.id }, data: { body } }); continue; }
    if (last && !last.ackAt) await db.alert.delete({ where: { id: last.id } }); // replaced by the more severe one below
    await raiseAlert("intrusion", t.severity, title, body, key);
  }
  // --- Wi-Fi events ---
  for (const e of recent) {
    if (e.kind === "wifi" && e.action !== "info" && !(await db.alert.findFirst({ where: { dedupeKey: `ev:${e.id}` } }))) {
      await raiseAlert("intrusion", e.severity, e.message, `From ${e.source} to ${e.destination || "unknown"} (${e.action}).`, `ev:${e.id}`);
    }
  }
  // --- went offline since the last poll ---
  const check = async (key: string, up: boolean, fn: () => Promise<void>) => {
    if (S.prevOnline.get(key) === true && !up) await fn();
    S.prevOnline.set(key, up);
  };
  await check("wan", s.internet.online, () => raiseAlert("wan_down", "critical", "Internet is down", `${s.internet.isp} stopped responding.`, "wan"));
  for (const n of s.nodes) await check(n.id, n.online, () => raiseAlert("server_down", "critical", `${n.name} is offline`, "The Proxmox node stopped responding.", `down:${n.id}`));
  for (const x of s.guests) await check(x.id, x.status !== "stopped", () => raiseAlert("server_down", "warning", `${x.name} stopped`, `${x.type.toUpperCase()} ${x.vmid} on ${x.node}.`, `down:${x.id}`));
  for (const c of s.containers) await check(c.id, c.status !== "exited", () => raiseAlert("container_down", "warning", `${c.name} stopped`, `Container on ${c.hostName}.`, `down:${c.id}`));
  // --- sustained bad latency: four polls in a row ---
  S.highLatency = s.internet.latencyMs > 100 || s.internet.lossPct > 5 ? S.highLatency + 1 : 0;
  if (S.highLatency === 4) await raiseAlert("high_latency", "warning", "High latency or packet loss", `${s.internet.latencyMs.toFixed(0)} ms, ${s.internet.lossPct.toFixed(1)}% loss.`, "latency");
  // --- one alert per finding, even after it is acknowledged ---
  const once = async (key: string, fn: () => Promise<void>) => { if (!(await db.alert.findFirst({ where: { dedupeKey: key } }))) await fn(); };
  for (const u of s.updates.filter((x) => x.severity === "security")) {
    const key = `upd:${u.id}@${u.available}`;
    await once(key, () => raiseAlert("security_update", "warning", `Security update for ${u.target}`, `${u.name}: ${u.current} to ${u.available}.`, key));
  }
  const { timezone } = await getSetting("general");
  for (const x of s.guests) if (x.lastBackup && !x.lastBackup.ok) {
    const key = `bak:${x.id}:${x.lastBackup.at.slice(0, 10)}`;
    await once(key, () => raiseAlert("backup_failed", "warning", `Backup failed: ${x.name}`, `Last attempt: ${new Date(x.lastBackup!.at).toLocaleString("en-GB", { timeZone: timezone, dateStyle: "medium", timeStyle: "short" })}.`, key));
  }
}

// ---------------------------------------------------------- service checks

export async function probe(kind: string, target: string): Promise<{ up: boolean; ms: number; detail: string }> {
  const t = performance.now();
  const done = (up: boolean, detail: string) => ({ up, ms: performance.now() - t, detail });
  try {
    if (kind === "http") {
      const r = await fetch(target, { signal: AbortSignal.timeout(8000), redirect: "manual" });
      return done(r.status < 500, `HTTP ${r.status}`);
    }
    if (kind === "tcp") {
      const i = target.lastIndexOf(":");
      await new Promise<void>((ok, fail) => {
        const s = net.connect({ host: target.slice(0, i), port: Number(target.slice(i + 1)), timeout: 5000 }, () => { s.destroy(); ok(); });
        s.on("timeout", () => { s.destroy(); fail(new Error("Timed out")); });
        s.on("error", fail);
      });
      return done(true, "Port open");
    }
    // No shell, and targets starting with "-" are rejected on save.
    const args = process.platform === "win32" ? ["-n", "1", "-w", "3000", target] : ["-c", "1", "-W", "3", target];
    await new Promise<void>((ok, fail) => execFile("ping", args, { timeout: 6000 }, (e) => (e ? fail(new Error("No reply")) : ok())));
    return done(true, "Reply received");
  } catch (e) {
    const err = e as Error & { cause?: { code?: string } };
    return done(false, err.cause?.code ?? err.message);
  }
}

export async function runServiceChecks() {
  const list = await db.serviceCheck.findMany({ where: { enabled: true } });
  await Promise.all(list.map(async (c) => {
    const r = await probe(c.kind, c.target);
    await db.serviceCheck.updateMany({ where: { id: c.id }, data: { status: r.up ? "up" : "down", latencyMs: r.up ? r.ms : null, detail: r.detail, checkedAt: new Date() } });
    if (c.status === "up" && !r.up) await raiseAlert("service_down", "critical", `${c.name} is down`, `${c.target}: ${r.detail}`, `svc:${c.id}`);
  }));
}

async function prune(days: number) {
  const before = new Date(Date.now() - days * 86_400_000);
  await db.metricSample.deleteMany({ where: { ts: { lt: before } } });
  await db.alert.deleteMany({ where: { ackAt: { lt: before } } });
  await db.session.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  // The audit trail is kept for at least a year.
  await db.auditLog.deleteMany({ where: { at: { lt: new Date(Date.now() - Math.max(days, 365) * 86_400_000) } } });
}

// ---------------------------------------------------------------- reading

/** Latest snapshot with user data (labels, trust, notes, reviews) merged in. */
export async function getSnapshot(): Promise<Snapshot> {
  if (!S.snap) await tick();
  if (!S.snap) throw new Error("No data yet");
  const s = structuredClone(S.snap);
  const [known, ports, cables, images, reviews] = await Promise.all([
    db.knownDevice.findMany(), db.portOverride.findMany(), db.cable.findMany(), db.deviceImage.findMany(), db.updateReview.findMany(),
  ]);
  const k = new Map(known.map((x) => [x.mac, x]));
  for (const c of s.clients) {
    const row = k.get(c.mac);
    Object.assign(c, { known: !!row, trusted: row?.trusted ?? false, label: row?.label ?? "", owner: row?.owner ?? "" });
  }
  const dev = new Map(s.devices.map((d) => [d.id, d]));
  for (const p of ports) { const x = dev.get(p.deviceId)?.ports.find((y) => y.id === p.port); if (x) x.label = p.label; }
  for (const i of images) { const d = dev.get(i.deviceId); if (d) d.image = `/api/topology/image?device=${encodeURIComponent(i.deviceId)}&v=${i.file.slice(0, 8)}`; }
  for (const c of cables) {
    const auto = s.cables.find((x) => x.id === c.id);
    if (auto) { auto.note = c.note; auto.patchPort = c.patchPort; continue; }
    const pa = dev.get(c.aDevice)?.ports.find((p) => p.id === c.aPort), pb = dev.get(c.bDevice)?.ports.find((p) => p.id === c.bPort);
    if (!c.manual || !pa || !pb) continue;
    const up = pa.up && pb.up;
    s.cables.push({
      id: c.id, a: { device: c.aDevice, port: c.aPort }, b: { device: c.bDevice, port: c.bPort }, media: c.media as "copper" | "fiber", speed: pa.speed || pb.speed,
      up, health: up ? "ok" : "down", poeW: pa.poeW ?? 0, vlan: pa.nativeVlan, downBps: pa.txBps, upBps: pa.rxBps, patchPort: c.patchPort, note: c.note, manual: true,
    });
  }
  const r = new Map(reviews.map((x) => [x.updateKey, x.state]));
  for (const u of s.updates) u.state = (r.get(`${u.id}@${u.available}`) as "reviewed" | "muted") ?? "pending";
  return s;
}

export const RANGES = { "1h": 3_600_000, "1d": 86_400_000, "1w": 7 * 86_400_000, "1m": 30 * 86_400_000 } as const;

export async function getMetrics(range: keyof typeof RANGES): Promise<MetricPoint[]> {
  const span = RANGES[range], buckets = 120, size = span / buckets;
  const end = Math.ceil(Date.now() / size) * size, start = end - span;
  const groups: ReturnType<typeof demoMetric>[][] = Array.from({ length: buckets }, () => []);
  if ((await getSetting("general")).demoMode) {
    for (let i = 0; i < buckets; i++) for (let j = 0; j < 6; j++) {
      const t = start + (i + j / 6) * size;
      if (t <= Date.now()) groups[i].push(demoMetric(t));
    }
  } else {
    for (const r of await db.metricSample.findMany({ where: { ts: { gte: new Date(start) } }, orderBy: { ts: "asc" } })) {
      groups[Math.min(buckets - 1, Math.floor((r.ts.getTime() - start) / size))].push(r);
    }
  }
  const agg = (rows: ReturnType<typeof demoMetric>[], key: keyof ReturnType<typeof demoMetric>) => {
    const v = rows.map((r) => r[key]);
    return { min: Math.min(...v), max: Math.max(...v), avg: v.reduce((a, b) => a + b, 0) / v.length };
  };
  return groups.flatMap((rows, i) => rows.length ? [{
    t: start + i * size, down: agg(rows, "downBps"), up: agg(rows, "upBps"), latency: agg(rows, "latencyMs"), loss: agg(rows, "lossPct"), connections: agg(rows, "connections"),
  }] : []);
}
