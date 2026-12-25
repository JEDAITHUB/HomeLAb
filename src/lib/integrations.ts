// Clients for real systems. Each `collect` returns part of a Snapshot; the
// collector merges the parts. Field access is defensive because these APIs
// differ between versions.
import { guestHardware, rate } from "./link";
import { backupResults, filesystems, hasAgent, HISTORY, historyPoints, splitTags, type HistoryRange } from "./proxmox";
import { categorize } from "./threats";
import { Agent, fetch as ufetch, type RequestInit } from "undici";
import type {
  BackupJob, Cable, Client, Container, Device, DnsEvent, DockerHost, Guest, Port, PveNode, Replication, SecurityEvent, Snapshot, Update, Vlan, WifiBand,
} from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- third-party JSON
type J = any;

export interface Conn {
  id: string; type: string; name: string; url: string; verifyTls: boolean;
  config: Record<string, string>; secret: string | null;
}
export type Part = Partial<Omit<Snapshot, "source" | "at">>;

const REFUSED: Record<string, string> = {
  unifi: "UniFi didn't accept the API key or the Site ID. Create the key on the gateway itself, not in Site Manager (unifi.ui.com), and use the Site ID \"default\" unless you have several sites",
  proxmox: "Proxmox refused the token. Check the Token ID (such as homelab@pve!dashboard), the secret, and the role given to that user",
  docker: "The socket proxy doesn't allow this request. Check which sections it has turned on",
  adguard: "AdGuard Home refused the username or password",
  pihole: "Pi-hole refused the app password",
};
/** Says what went wrong and what to do about it. The code stays at the end for searching. */
export function explainError(type: string, e: { code?: string; status?: number; path?: string }): string {
  const { code = "", status, path = "" } = e;
  if (status) {
    const text = status === 401 || status === 403 ? REFUSED[type] ?? "Access was refused"
      : status < 400 ? "The address redirects somewhere else. Check http or https, and the port"
      : status === 404 ? "This address doesn't offer what HomeLab asked for. Check the address, or the version may not be supported"
      : status === 429 ? "Too many attempts. Wait a few minutes and try again"
      : status >= 500 ? "The device reported a problem of its own" : "The request was refused";
    return `${text}. (HTTP ${status} from ${path})`;
  }
  const text = /SELF_SIGNED|UNABLE_TO_(VERIFY|GET_ISSUER)/.test(code) ? "The certificate is self-signed. If this is your own device, turn off \"Verify the TLS certificate\""
    : code === "ERR_TLS_CERT_ALTNAME_INVALID" ? "The certificate belongs to a different name. Use that name as the address, or turn off \"Verify the TLS certificate\" if this is your own device"
    : code === "CERT_HAS_EXPIRED" ? "The certificate has expired. Renew it, or turn off \"Verify the TLS certificate\" if this is your own device"
    : /WRONG_VERSION_NUMBER|PACKET_LENGTH/.test(code) ? "This port doesn't use https. Try http:// instead"
    : code === "ECONNREFUSED" ? "Nothing is listening there. Check the address and port"
    : /ENOTFOUND|EAI_AGAIN/.test(code) ? "That name can't be found. Check the spelling, or use the IP address"
    : /TIMEDOUT|TIMEOUT|EHOSTUNREACH|ENETUNREACH/i.test(code) ? "No answer. Check the address, and that a firewall or VLAN rule isn't blocking HomeLab"
    : /ECONNRESET|UND_ERR_SOCKET/.test(code) ? "The connection was dropped. Check http or https, and the port" : "The connection failed";
  return `${text}. (${code || "unknown error"})`;
}

const insecure = new Agent({ connect: { rejectUnauthorized: false } });

async function request(conn: Conn, path: string, init: RequestInit = {}) {
  const url = conn.url.replace(/\/+$/, "") + path;
  let res;
  try {
    res = await ufetch(url, {
      ...init, redirect: "manual", signal: AbortSignal.timeout(10_000),
      ...(conn.verifyTls ? {} : { dispatcher: insecure }),
    });
  } catch (e) {
    const err = e as Error & { cause?: { code?: string } };
    throw new Error(`${conn.name}: ${explainError(conn.type, { code: err.cause?.code ?? (err.name === "TimeoutError" ? "TIMEOUT" : err.message) })}`);
  }
  if (res.status >= 300) throw Object.assign(new Error(`${conn.name}: ${explainError(conn.type, { status: res.status, path: path.split("?")[0] })}`), { status: res.status });
  return res;
}
const getJson = async (c: Conn, p: string, init?: RequestInit): Promise<J> => (await request(c, p, init)).json();
const num = (v: unknown, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };

// ------------------------------------------------------------------ UniFi

const uf = (conn: Conn) => {
  const site = encodeURIComponent(conn.config.site || "default");
  const headers = { "X-API-KEY": conn.secret ?? "", "Content-Type": "application/json" };
  return {
    get: async (p: string): Promise<J[]> => (await getJson(conn, `/proxy/network/api/s/${site}/${p}`, { headers })).data ?? [],
    post: (p: string, body: unknown) => request(conn, `/proxy/network/api/s/${site}/${p}`, { method: "POST", headers, body: JSON.stringify(body) }),
    /** Reads the newer event log. It is a POST, but changes nothing. */
    async log(categories: string[]): Promise<J[]> {
      const now = Date.now();
      const r = await getJson(conn, `/proxy/network/v2/api/site/${site}/system-log/all`, { method: "POST", headers, body: JSON.stringify({ timestampFrom: now - 7 * 86_400_000, timestampTo: now, pageNumber: 0, pageSize: 100, categories }) });
      if (!Array.isArray(r?.data)) throw new Error(`${conn.name}: UniFi's event log answered in a format HomeLab doesn't know`);
      return r.data;
    },
    /** Reads connections that matched an intrusion rule. Only these carry the rule's name. Also a POST that changes nothing. */
    async threatFlows(from: number): Promise<J[]> {
      const lists = ["risk", "action", "direction", "protocol", "policy", "service", "source_host", "source_mac", "source_ip", "source_port", "source_network_id", "source_domain", "source_zone_id", "source_region",
        "destination_host", "destination_mac", "destination_ip", "destination_port", "destination_network_id", "destination_domain", "destination_zone_id", "destination_region", "in_network_id", "out_network_id", "next_ai_query", "except_for"];
      const body = { ...Object.fromEntries(lists.map((k) => [k, []])), policy_type: ["INTRUSION_PREVENTION"], search_text: "", skip_count: false, timestampFrom: from, timestampTo: Date.now(), pageNumber: 0, pageSize: 100 };
      const r = await getJson(conn, `/proxy/network/v2/api/site/${site}/traffic-flows`, { method: "POST", headers, body: JSON.stringify(body) });
      if (!Array.isArray(r?.data)) throw new Error("UniFi's traffic flows came in a format HomeLab doesn't know");
      return r.data;
    },
  };
};
const bandOf = (radio: string): WifiBand["band"] => (radio === "ng" ? "2.4" : radio === "6e" ? "6" : "5");

/** UniFi alarm keys look like EVT_IPS_IpsAlert or EVT_AP_Lost_Contact. */
export function alarmKind(key: string): SecurityEvent["kind"] {
  if (/(^|_)(IPS|IDS)(_|$)|THREAT/i.test(key)) return "ids";
  if (/FIREWALL/i.test(key)) return "firewall";
  if (/WAN/i.test(key)) return "wan";
  if (/^EVT_(AP|WU|WG)_/i.test(key)) return "wifi";
  return "system";
}

const alarmEvent = (a: J): SecurityEvent => {
  const kind = alarmKind(String(a.key ?? ""));
  return {
    id: String(a._id), at: new Date(num(a.time)).toISOString(), kind,
    severity: num(a.inner_alert_severity, 3) <= 1 ? "critical" : "warning", message: a.msg ?? a.key ?? "Event",
    source: a.src_ip ?? "", destination: a.dest_ip ?? "",
    action: a.inner_alert_action === "blocked" ? "blocked" : kind === "ids" || kind === "firewall" ? "detected" : "info",
    ...(kind === "ids" ? { category: categorize(a.inner_alert_signature, a.inner_alert_category, a.catname, a.msg) } : {}),
  };
};

/** Every text and number in a log entry, as [path, value]. */
function leaves(v: J, path = "", depth = 0): [string, string][] {
  if (v === null || v === undefined || v === "" || depth > 4) return [];
  if (typeof v !== "object") return [[path, String(v).slice(0, 200)]];
  return Object.entries(v).flatMap(([k, x]) => leaves(x, path ? `${path}.${k}` : k, depth + 1));
}

/** "NETWORK_WAN_FAILED_V2" becomes "Network WAN failed". */
function readable(key: string): string {
  const threat = /^THREAT_(BLOCKED|DETECTED)/.exec(key);
  if (threat) return `Threat ${threat[1].toLowerCase()}`;
  const s = key.replace(/_V?\d+$/, "").replace(/_/g, " ").toLowerCase().replace(/\b(wan|vpn|ip|dns|dhcp|poe|stp|ap|lan)\b/g, (x) => x.toUpperCase());
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** An entry of the newer log, such as { key: "THREAT_BLOCKED_V3", category: "SECURITY", severity: "HIGH", parameters: {…} }. */
export function logEvent(e: J, names = new Map<string, string>()): SecurityEvent {
  const key = String(e.key ?? e.event ?? ""), p: J = e.parameters ?? {};
  const kind = /THREAT|HONEYPOT|(^|_)(IPS|IDS)(_|$)/i.test(key) ? "ids" as const : e.category === "SECURITY" || /FIREWALL|TRAFFIC_BLOCKED/i.test(key) ? "firewall" as const
    : e.category === "INTERNET_AND_WAN" || /(^|_)WAN(_|$)/i.test(key) ? "wan" as const : "system" as const;
  const text = (v: J): string => (v && typeof v === "object" ? String(v.ip ?? v.name ?? v.id ?? "") : String(v ?? ""));
  // The same device can be logged by address or by a decorated name, so use its name in the client list.
  const who = (v: J) => names.get(v?.id) ?? names.get(v?.ip) ?? names.get(text(v)) ?? text(v);
  const first = (...keys: string[]) => keys.map((k) => who(p[k])).find(Boolean) ?? "";
  // Ubiquiti doesn't document where the rule name is, so look for text that reads like one. Device names are left out: they could contain any word.
  const all = kind === "ids" ? leaves(e) : [];
  const about = all.filter(([k, v]) => /[a-z]/i.test(v) && !/^[0-9a-f-]{12,}$/i.test(v) && !/(^|\.)(SRC|DST|CLIENT|DEVICE)/i.test(k));
  const rule = about.find(([, v]) => /\b(ET|ETPRO|GPL) [A-Z0-9_]+ /.test(v))?.[1]
    ?? about.find(([k]) => /^parameters\..*(SIGNATURE|RULE|THREAT|ATTACK|CATEGORY|CLASS)/i.test(k))?.[1];
  const category = categorize(rule, ...about.filter(([k]) => k.startsWith("parameters.")).map(([, v]) => v), e.message, key);
  return {
    id: String(e.id ?? `${e.timestamp}-${key}`), at: new Date(num(e.timestamp)).toISOString(), kind,
    severity: e.severity === "VERY_HIGH" || e.severity === "CRITICAL" ? "critical" : e.severity === "HIGH" || e.severity === "MEDIUM" ? "warning" : "info",
    message: String(e.message || rule || (kind !== "ids" && e.message_raw) || readable(key) || "Event").replace(/\{(\w+)\}/g, (all, n) => who(p[n]) || all),
    source: first("SRC_IP", "SRC_CLIENT", "CLIENT", "DEVICE"), destination: first("DST_IP", "DST_CLIENT"),
    action: /BLOCKED/i.test(key) ? "blocked" : kind === "ids" || kind === "firewall" ? "detected" : "info",
    ...(kind === "ids" ? { category } : {}),
    ...(kind === "ids" && category === "other" ? { details: all.slice(0, 40).map(([k, v]) => `${k}: ${v}`) } : {}),
  };
}

/** Newer versions leave the threat's name out of the event log. Finds it in the closest traffic flow between the same addresses. */
export function nameThreats(events: SecurityEvent[], flows: J[]): SecurityEvent[] {
  const isIp = (s: string) => /^\d+\.\d+\.\d+\.\d+$|:.*:/.test(s);
  let sampled = false;
  return events.map((e) => {
    if (e.kind !== "ids" || e.category !== "other") return e;
    const ips = [e.source, e.destination].filter(isIp), at = Date.parse(e.at);
    const flow = flows.filter((f) => ips.length && ips.every((ip) => f.source?.ip === ip || f.destination?.ip === ip) && Math.abs(num(f.time) - at) < 600_000)
      .sort((a, b) => Math.abs(num(a.time) - at) - Math.abs(num(b.time) - at))[0];
    const ids: J = flow?.ips ?? {}, policy: J = (Array.isArray(flow?.policies) ? flow.policies : []).find((x: J) => x?.ips_category) ?? {};
    const group = ids.category_name ?? ids.ips_category ?? policy.ips_category;
    const name = [ids.signature, ids.advanced_information, group].find((x) => typeof x === "string" && x && !/^https?:/.test(x));
    const category = categorize(name, group, ids.signature_class);
    if (category !== "other") return { ...e, category, message: name ?? e.message, details: undefined };
    // One sample is enough to see why the name is missing.
    const sample = sampled ? [] : flow ? leaves(flow, "flow").map(([k, v]) => `${k}: ${v}`) : [`No matching traffic flow among ${flows.length}`, ...(flows[0] ? leaves(flows[0], "flow").map(([k, v]) => `${k}: ${v}`) : [])];
    sampled = true;
    return { ...e, message: name ?? e.message, details: [...(e.details ?? []), ...sample.slice(0, 80)] };
  });
}

/** Newer UniFi versions have an event log and no alarm list; older ones have only the list. */
async function unifiEvents(api: ReturnType<typeof uf>, stas: Promise<J[]>): Promise<SecurityEvent[]> {
  type E = Error & { status?: number };
  try {
    // Client and audit entries are left out: they are about 99% of the log. A version that doesn't know a category answers 400.
    // Security is asked for on its own, so a burst of threats can't push the other events out.
    const [security, rest] = await Promise.all([api.log(["SECURITY"]), api.log(["INTERNET_AND_WAN", "UNIFI_DEVICES", "POWER"]).catch((e: E) => { if (e.status === 400) return [] as J[]; throw e; })]);
    const names = new Map((await stas).flatMap((s): [string, string][] => { const n = s.name || s.hostname || s.oui || s.mac; return s.ip ? [[s.mac, n], [s.ip, n]] : [[s.mac, n]]; }));
    // Match by address first; names replace addresses afterwards.
    let raw = security.map((e) => logEvent(e));
    const unnamed = raw.filter((e) => e.kind === "ids" && e.category === "other");
    if (unnamed.length) {
      try { raw = nameThreats(raw, await api.threatFlows(Math.min(...unnamed.map((e) => Date.parse(e.at))) - 600_000)); }
      catch (e) { const why = `Couldn't read the threat's name: ${(e as Error).message}`; raw = raw.map((x) => (x.details ? { ...x, details: [why, ...x.details] } : x)); }
    }
    const named = raw.map((e, i) => { const n = logEvent(security[i], names); return { ...e, source: n.source, destination: n.destination }; });
    return [...named, ...rest.map((e) => logEvent(e, names))].sort((a, b) => b.at.localeCompare(a.at));
  } catch (e) {
    try { return (await api.get("stat/alarm?_limit=100")).map(alarmEvent); } catch { throw e; }
  }
}

async function unifiCollect(conn: Conn): Promise<Part> {
  const api = uf(conn), eventErrors: string[] = [];
  const staList = api.get("stat/sta");
  const [rawDevices, stas, health, networks, events] = await Promise.all([
    api.get("stat/device"), staList, api.get("stat/health"), api.get("rest/networkconf"),
    unifiEvents(api, staList).catch((e: Error) => { eventErrors.push(e.message); return [] as SecurityEvent[]; }),
  ]);
  const idByMac = new Map<string, string>(rawDevices.map((d) => [d.mac, `u-${d.mac}`]));
  const vlanOf = new Map<string, number>(networks.map((n) => [n._id, num(n.vlan, 1)]));
  const vlans: Vlan[] = networks.filter((n) => n.purpose !== "wan").map((n) => ({ id: num(n.vlan, 1), name: n.name, subnet: n.ip_subnet ?? "" }));

  const devices: Device[] = [], cables: Cable[] = [], updates: Update[] = [];
  const wifi = new Map<WifiBand["band"], { sat: number[]; ch: Set<string>; util: number[] }>();

  for (const d of rawDevices) {
    const kind = d.type === "uap" ? "ap" : ["ugw", "udm", "uxg"].includes(d.type) ? "gateway" : "switch";
    const ports: Port[] = (d.port_table ?? []).map((p: J) => ({
      id: `p${p.port_idx}`, name: p.name || `Port ${p.port_idx}`, media: String(p.media ?? "").startsWith("SFP") ? "sfp" : "rj45",
      up: !!p.up, enabled: p.enable !== false, speed: p.up ? num(p.speed) : 0, maxSpeed: String(p.media ?? "").startsWith("SFP") ? 10_000 : 1000,
      poeW: p.port_poe ? num(p.poe_power) : null, nativeVlan: vlanOf.get(p.native_networkconf_id) ?? null, taggedVlans: [],
      rxBps: num(p["rx_bytes-r"]) * 8, txBps: num(p["tx_bytes-r"]) * 8, rxErrors: num(p.rx_errors), txErrors: num(p.tx_errors), macLocked: false, label: "",
    }));
    if (kind === "ap") {
      ports.push({ id: "wifi", name: "Radio", media: "wifi", up: d.state === 1, enabled: true, speed: 0, maxSpeed: 0, poeW: null, nativeVlan: null, taggedVlans: [], rxBps: num(d["rx_bytes-r"]) * 8, txBps: num(d["tx_bytes-r"]) * 8, rxErrors: 0, txErrors: 0, macLocked: false, label: "" });
      for (const r of d.radio_table_stats ?? []) {
        const w = wifi.get(bandOf(r.radio)) ?? { sat: [], ch: new Set<string>(), util: [] };
        w.sat.push(num(r.satisfaction, 100)); w.ch.add(String(r.channel)); w.util.push(num(r.cu_total));
        wifi.set(bandOf(r.radio), w);
      }
    }
    devices.push({
      id: `u-${d.mac}`, kind, name: d.name || d.model, model: d.model_in_lts ? d.model : d.model ?? "UniFi", ip: d.ip ?? "", mac: d.mac, online: d.state === 1,
      parentId: idByMac.get(d.uplink?.uplink_mac) ?? (kind === "gateway" ? "inet" : null), ports,
      cpu: d["system-stats"]?.cpu !== undefined ? num(d["system-stats"].cpu) : null, mem: d["system-stats"]?.mem !== undefined ? num(d["system-stats"].mem) : null,
      ...(kind !== "ap" ? { rackU: 1 } : {}),
    });
    if (d.upgradable) updates.push({ id: `unifi:${d.mac}`, category: "unifi", target: d.name || d.model, name: `${d.model} firmware`, current: d.version ?? "?", available: d.upgrade_to_firmware ?? "newer", severity: "minor", notesUrl: "https://community.ui.com/releases" });
  }

  const cable = (a: string, ap: string, b: string, bp: string, x: Partial<Cable>): Cable => ({
    id: `${a}:${ap}--${b}:${bp}`, a: { device: a, port: ap }, b: { device: b, port: bp }, media: "copper", speed: 1000, up: true, health: "ok", poeW: 0,
    vlan: null, downBps: 0, upBps: 0, patchPort: null, note: "", manual: false, ...x,
  });
  for (const d of rawDevices) {
    const parentId = idByMac.get(d.uplink?.uplink_mac), me = devices.find((x) => x.id === `u-${d.mac}`)!;
    const parent = devices.find((x) => x.id === parentId);
    const pp = parent?.ports.find((p) => p.id === `p${d.uplink?.uplink_remote_port}`);
    if (!parent || !pp) continue;
    const mine = me.ports.find((p) => p.id === `p${d.uplink?.port_idx}`) ?? me.ports[0];
    if (!mine) continue;
    cables.push(cable(parent.id, pp.id, me.id, mine.id, {
      media: pp.media === "sfp" ? "fiber" : "copper", speed: pp.speed, up: pp.up, poeW: pp.poeW ?? 0, vlan: null,
      downBps: pp.txBps, upBps: pp.rxBps, health: !pp.up ? "down" : pp.rxErrors > 1000 ? "degraded" : "ok",
    }));
  }

  const clients: Client[] = stas.map((s) => {
    const wired = !!s.is_wired;
    const attachedTo = idByMac.get(wired ? s.sw_mac : s.ap_mac) ?? "";
    const attachedPort = wired ? `p${s.sw_port}` : "wifi";
    const host = devices.find((d) => d.id === attachedTo);
    const band = wired ? null : bandOf(s.radio);
    const pre = wired ? "wired-" : "";
    return {
      mac: s.mac, name: s.name || s.hostname || s.oui || s.mac, ip: s.ip ?? "", icon: "unknown", wired, vlan: s.vlan !== undefined ? num(s.vlan) : vlanOf.get(s.network_id) ?? null,
      band, signal: wired ? null : num(s.signal), attachedTo, attachedPort,
      attachedLabel: host ? `${host.name} · ${wired ? `Port ${s.sw_port}` : `${band} GHz`}` : "",
      downBps: num(s[`${pre}tx_bytes-r`]) * 8, upBps: num(s[`${pre}rx_bytes-r`]) * 8, bytesToday: num(s[`${pre}tx_bytes`]) + num(s[`${pre}rx_bytes`]),
      blocked: !!s.blocked, lastSeen: new Date(num(s.last_seen) * 1000).toISOString(),
    };
  });
  for (const c of clients) {
    const host = devices.find((d) => d.id === c.attachedTo);
    const hp = host?.ports.find((p) => p.id === c.attachedPort);
    if (!host || !hp) continue;
    const id = `c-${c.mac}`, pid = c.wired ? "eth0" : "wlan0";
    devices.push({
      id, kind: "client", name: c.name, model: "Client", ip: c.ip, mac: c.mac, online: true, parentId: host.id, cpu: null, mem: null, icon: "unknown", signal: c.signal ?? undefined,
      ports: [{ ...hp, id: pid, name: pid, media: c.wired ? "rj45" : "wifi", poeW: null, rxBps: c.downBps, txBps: c.upBps, rxErrors: 0, txErrors: 0 }],
    });
    cables.push(cable(host.id, hp.id, id, pid, { media: c.wired ? "copper" : "wifi", speed: c.wired ? hp.speed : 0, vlan: c.vlan, downBps: c.downBps, upBps: c.upBps, poeW: hp.poeW ?? 0 }));
  }

  const wan = health.find((h) => h.subsystem === "wan") ?? {}, www = health.find((h) => h.subsystem === "www") ?? {};
  const gw = devices.find((d) => d.kind === "gateway"), gwRaw = rawDevices.find((d) => `u-${d.mac}` === gw?.id);
  devices.unshift({ id: "inet", kind: "internet", name: "Internet", model: wan.isp_name ?? "ISP", ip: wan.wan_ip ?? "", mac: "", online: www.status === "ok", parentId: null, cpu: null, mem: null, ports: [{ id: "wan", name: "Uplink", media: "sfp", up: true, enabled: true, speed: 1000, maxSpeed: 10_000, poeW: null, nativeVlan: null, taggedVlans: [], rxBps: 0, txBps: 0, rxErrors: 0, txErrors: 0, macLocked: false, label: "" }] });
  const wanPort = gw && (gw.ports.find((p) => p.id === `p${gwRaw?.wan1?.port_idx}`) ?? gw.ports.at(-1));
  if (gw && wanPort) cables.push(cable("inet", "wan", gw.id, wanPort.id, { media: "fiber", speed: wanPort.speed, up: www.status === "ok", health: www.status === "ok" ? "ok" : "down", downBps: num(www["rx_bytes-r"]) * 8, upBps: num(www["tx_bytes-r"]) * 8 }));

  const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
  return {
    gateway: { name: gw?.name ?? conn.name, model: gw?.model ?? "", ip: gwRaw?.lan_ip ?? gw?.ip ?? "", wanIp: wan.wan_ip ?? "", uptimeS: num(gwRaw?.uptime) },
    internet: {
      online: www.status === "ok", isp: wan.isp_name ?? "", downBps: num(www["rx_bytes-r"]) * 8, upBps: num(www["tx_bytes-r"]) * 8, latencyMs: num(www.latency),
      lossPct: num(www.drops), connections: num(gwRaw?.["system-stats"]?.conntrack ?? clients.length),
      speedTest: www.speedtest_lastrun ? { at: new Date(num(www.speedtest_lastrun) * 1000).toISOString(), downMbps: num(www.xput_down), upMbps: num(www.xput_up), pingMs: num(www.speedtest_ping) } : null,
    },
    devices, cables, clients, vlans, events, eventErrors, updates,
    wifi: (["2.4", "5", "6"] as const).map((band) => {
      const w = wifi.get(band);
      return { band, clients: clients.filter((c) => c.band === band).length, quality: w ? Math.round(avg(w.sat)) : 0, channels: w ? [...w.ch].join(", ") : "", utilization: w ? Math.round(avg(w.util)) : 0 };
    }),
    apps: [], // DPI totals are not read yet
  };
}

// ---------------------------------------------------------------- Proxmox

const pve = (conn: Conn) => {
  const headers = { Authorization: `PVEAPIToken=${conn.config.tokenId ?? ""}=${conn.secret ?? ""}` };
  return {
    get: async (p: string): Promise<J> => (await getJson(conn, `/api2/json${p}`, { headers })).data,
    post: (p: string) => request(conn, `/api2/json${p}`, { method: "POST", headers }),
  };
};

// Hardware and network settings rarely change. Refusals are asked again sooner, so a corrected role shows up quickly.
const slowCache = new Map<string, { until: number; data: J }>();

async function proxmoxCollect(conn: Conn): Promise<Part> {
  const api = pve(conn), now = Date.now();
  const slow = async (p: string, d: J, keep = (v: J): J => v): Promise<J> => {
    const key = `${conn.id}|${conn.url}|${conn.config.tokenId}|${p}`, hit = slowCache.get(key);
    if (hit && hit.until > now) return hit.data;
    const [data, ms] = await api.get(p).then((v) => [keep(v ?? d), 600_000], () => [hit?.data ?? d, 60_000]);
    slowCache.set(key, { until: now + ms, data });
    return data;
  };
  /** Extras that may be slow or refused: gives the last known answer at once and asks again in the background. */
  const soon = (p: string, d: J, keep: (v: J) => J, ms: number): J => {
    const key = `${conn.id}|${conn.url}|${conn.config.tokenId}|${p}`, hit = slowCache.get(key), old = hit?.data ?? d;
    if (hit && hit.until > now) return old;
    slowCache.set(key, { until: now + 60_000, data: old });
    void api.get(p).then((v) => keep(v ?? d)).then((data) => slowCache.set(key, { until: Date.now() + ms, data }), () => slowCache.set(key, { until: Date.now() + 600_000, data: old }));
    return old;
  };
  const [res, tasks, members] = await Promise.all([api.get("/cluster/resources") as Promise<J[]>, api.get("/cluster/tasks").catch(() => []) as Promise<J[]>, slow("/cluster/status", []) as Promise<J[]>]);
  const cluster = members.find((m) => m.type === "cluster")?.name ?? "";
  const speed = (r: J, k: string) => rate(`${conn.id}|${r.id ?? r.vmid}|${k}`, num(r[k]), now);
  const names = res.filter((r) => r.type === "node");
  const updates: Update[] = [];
  const backups = new Map<number, { end: number; ok: boolean }>();
  const backedUp = (vmid: number, end: number, ok: boolean) => { if (end > (backups.get(vmid)?.end ?? 0)) backups.set(vmid, { end, ok }); };
  const past = (list: J[], at: (t: J) => string) => {
    for (const t of list.filter((x) => x.type === "vzdump" && x.endtime).sort((a, b) => b.endtime - a.endtime).slice(0, 15)) {
      if (t.id) backedUp(num(t.id), t.endtime, /^(OK|WARNINGS)/.test(t.status ?? ""));
      else for (const r of soon(`${at(t)}/tasks/${encodeURIComponent(t.upid)}/log?limit=20000`, [], (v: J[]) => backupResults(v.map((l) => String(l.t ?? ""))), Infinity)) backedUp(r.vmid, t.endtime, r.ok);
    }
  };
  past(tasks, (t) => `/nodes/${encodeURIComponent(t.node)}`);
  const site = new URL(conn.url);
  const nodes: PveNode[] = await Promise.all(names.map(async (n) => {
    const at = `/nodes/${encodeURIComponent(n.node)}`;
    const opt = <T>(p: string, d: T): Promise<T> => (n.status === "online" ? api.get(at + p).catch(() => d) : Promise.resolve(d));
    const on = n.status === "online";
    const [st, zfs, apt, net, disks]: [J, J[], J[], J[], J[]] = await Promise.all([
      opt<J>("/status", {}), opt<J[]>("/disks/zfs", []), opt<J[]>("/apt/update", []), on ? slow(`${at}/network`, []) : [], on ? slow(`${at}/disks/list`, []) : [],
    ]);
    if (on) past(soon(`${at}/tasks?typefilter=vzdump&limit=50`, [], (v: J[]) => v.map(({ upid, id, type, status, endtime }) => ({ upid, id, type, status, endtime })), 120_000), () => at);
    const ip: string = members.find((m) => m.type === "node" && m.name === n.node)?.ip ?? "";
    const own = res.filter((r) => (r.type === "qemu" || r.type === "lxc") && r.node === n.node);
    // Older versions have no counters for the node itself; its guests are the next best thing.
    const flow = (k: "netin" | "netout") => (n[k] !== undefined ? speed(n, k) : own.reduce((sum, g) => sum + speed(g, k), 0)) * 8;
    if (apt.length) {
      const sec = apt.some((p) => /security/i.test(p.Origin ?? "") || /security/i.test(p.Title ?? ""));
      const first = apt[0];
      updates.push({
        id: `os:${conn.id}:${n.node}`, category: "os", target: n.node, name: apt.length === 1 ? first.Package : `${first.Package} (+${apt.length - 1} packages)`,
        current: first.OldVersion ?? "", available: apt.length === 1 ? first.Version : `${apt.length} packages, ${first.Version}`, severity: sec ? "security" : "minor", notesUrl: "https://pve.proxmox.com/wiki/Roadmap",
      });
    }
    return {
      id: `n-${conn.id}-${n.node}`, name: n.node, online: n.status === "online", cpu: num(n.cpu) * 100, cores: num(n.maxcpu), memUsed: num(n.mem), memTotal: num(n.maxmem, 1),
      load: (st.loadavg ?? []).map(Number), uptimeS: num(n.uptime), netInBps: flow("netin"), netOutBps: flow("netout"), cpuTempC: null, nvmeTempC: null,
      version: String(st.pveversion ?? "").split("/")[1] ?? "",
      ip, cluster, webUrl: ip ? `${site.protocol}//${ip.includes(":") ? `[${ip}]` : ip}:${site.port || "8006"}` : site.origin, rootUsed: num(n.disk), rootTotal: num(n.maxdisk),
      bridges: net.filter((i) => /bridge/i.test(i.type ?? "")).map((i) => ({ name: i.iface, cidr: i.cidr ?? "", gateway: i.gateway ?? "" })),
      disks: disks.map((d) => ({ type: d.type ?? "", healthy: !/fail/i.test(d.health ?? ""), model: d.model ?? "", size: num(d.size), wear: typeof d.wearout === "number" ? 100 - d.wearout : null })), // Proxmox gives the life that is left
      storage: res.filter((r) => r.type === "storage" && r.node === n.node).map((s) => ({ name: s.storage, type: s.plugintype ?? "", used: num(s.disk), total: num(s.maxdisk), shared: !!num(s.shared) })),
      zfs: zfs.map((z) => ({ name: z.name, health: z.health })),
    };
  }));
  const guests: Guest[] = await Promise.all(res.filter((r) => (r.type === "qemu" || r.type === "lxc") && !r.template).map(async (g) => {
    const at = `/nodes/${encodeURIComponent(g.node)}/${g.type}/${g.vmid}`, vm = g.type === "qemu", running = g.status === "running";
    const { agent, ...hw } = await slow(`${at}/config`, guestHardware({}), (c) => ({ ...guestHardware(c), agent: hasAgent(c) })); // the rest of the config can hold private notes
    const fs: Guest["filesystems"] = vm && agent && running ? soon(`${at}/agent/get-fsinfo`, [], (v) => filesystems(v.result), 300_000) : [];
    const backup = backups.get(num(g.vmid));
    return {
      id: `g-${conn.id}-${g.vmid}`, vmid: num(g.vmid), name: g.name ?? String(g.vmid), type: g.type === "qemu" ? "vm" : "lxc", node: g.node, status: g.status === "running" ? "running" : "stopped",
      ...hw, cpu: num(g.cpu) * 100, cores: num(g.maxcpu), memUsed: num(g.mem), memTotal: num(g.maxmem, 1), uptimeS: num(g.uptime),
      netInBps: speed(g, "netin") * 8, netOutBps: speed(g, "netout") * 8, diskReadBps: speed(g, "diskread"), diskWriteBps: speed(g, "diskwrite"),
      lastBackup: backup ? { at: new Date(backup.end * 1000).toISOString(), ok: backup.ok } : null,
      tags: splitTags(g.tags), filesystems: fs, // Proxmox itself only sees inside containers
      diskUsed: !vm ? (running ? num(g.disk) : null) : fs.length ? fs.reduce((sum, f) => sum + f.used, 0) : null, diskTotal: fs.length ? fs.reduce((sum, f) => sum + f.total, 0) : num(g.maxdisk),
    };
  }));
  const when = (s: unknown) => (num(s) ? new Date(num(s) * 1000).toISOString() : null);
  const backupJobs: BackupJob[] = soon("/cluster/backup", [], (v: J[]) => v.map((j): BackupJob => ({
    id: String(j.id), schedule: j.schedule ?? [j.dow, j.starttime].filter(Boolean).join(" "), storage: j.storage ?? "", enabled: j.enabled === undefined || !!num(j.enabled), nextRun: when(j["next-run"]),
    guests: num(j.all) ? `All${j.exclude ? ` except ${j.exclude}` : ""}` : j.pool ? `Pool ${j.pool}` : String(j.vmid ?? "").split(",").join(", "),
  })), 600_000);
  const copies: J[] = soon("/cluster/replication", [], (v: J[]) => v.map(({ id, guest, source, target, schedule, disable }) => ({ id, guest, source, target, schedule, disable })), 600_000);
  const replication: Replication[] = copies.map((r) => {
    const source = r.source ?? guests.find((g) => g.vmid === num(r.guest))?.node ?? "";
    const st = source ? soon(`/nodes/${encodeURIComponent(source)}/replication`, [], (v: J[]) => v.map((x) => ({ id: x.id, last: x.last_sync, next: x.next_sync, error: x.error })), 60_000).find((x: J) => x.id === r.id) : undefined;
    return { id: String(r.id), vmid: num(r.guest), source, target: r.target ?? "", schedule: r.schedule ?? "*/15", enabled: !num(r.disable), lastSync: when(st?.last), nextSync: when(st?.next), error: String(st?.error ?? "") };
  });
  const virt = (id: string, name: string): Port => ({ id, name, media: "virtual", up: true, enabled: true, speed: 10_000, maxSpeed: 10_000, poeW: null, nativeVlan: null, taggedVlans: [], rxBps: 0, txBps: 0, rxErrors: 0, txErrors: 0, macLocked: false, label: "" });
  const devices: Device[] = [
    ...nodes.map((n): Device => ({ id: n.id, kind: "proxmox", name: n.name, model: `Proxmox VE ${n.version}`, ip: "", mac: "", online: n.online, parentId: null, ports: [virt("nic0", "nic0"), virt("br0", "vmbr0")].map((p, i) => (i ? p : { ...p, media: "rj45" as const })), cpu: n.cpu, mem: (n.memUsed / n.memTotal) * 100, rackU: 2 })),
    ...guests.map((g): Device => ({ id: g.id, kind: g.type, name: g.name, model: g.type === "vm" ? "Virtual machine" : "LXC container", ip: g.ip, mac: "", online: g.status === "running", parentId: `n-${conn.id}-${g.node}`, ports: [virt("net0", "net0")], cpu: g.cpu, mem: (g.memUsed / g.memTotal) * 100 })),
  ];
  const cables: Cable[] = guests.map((g) => {
    const a = `n-${conn.id}-${g.node}`, up = g.status === "running";
    return { id: `${a}:br0--${g.id}:net0`, a: { device: a, port: "br0" }, b: { device: g.id, port: "net0" }, media: "virtual", speed: 10_000, up, health: up ? "ok" : "down", poeW: 0, vlan: null, downBps: 0, upBps: 0, patchPort: null, note: "", manual: false };
  });
  return { nodes, guests, backupJobs, replication, devices, cables, updates };
}

// ----------------------------------------------------------------- Docker

const digestCache = new Map<string, { at: number; digest: string | null }>();

async function dockerCollect(conn: Conn): Promise<Part> {
  const hostId = `d-${conn.id}`;
  const [info, list, images, volumes] = await Promise.all([
    getJson(conn, "/version"), getJson(conn, "/containers/json?all=1") as Promise<J[]>,
    getJson(conn, "/images/json").catch(() => []) as Promise<J[]>, getJson(conn, "/volumes").catch(() => ({})),
  ]);
  const containers: Container[] = await Promise.all(list.map(async (c) => {
    let cpu: number | null = null, memUsed: number | null = null;
    if (c.State === "running") {
      const s: J = await getJson(conn, `/containers/${c.Id}/stats?stream=false`).catch(() => null);
      const dc = num(s?.cpu_stats?.cpu_usage?.total_usage) - num(s?.precpu_stats?.cpu_usage?.total_usage);
      const ds = num(s?.cpu_stats?.system_cpu_usage) - num(s?.precpu_stats?.system_cpu_usage);
      if (s && ds > 0) cpu = (dc / ds) * num(s.cpu_stats.online_cpus, 1) * 100;
      if (s?.memory_stats?.usage) memUsed = num(s.memory_stats.usage) - num(s.memory_stats.stats?.inactive_file);
    }
    return {
      id: `k-${conn.id}-${c.Id.slice(0, 12)}`, hostId, hostName: conn.name, name: String(c.Names?.[0] ?? c.Id.slice(0, 12)).replace(/^\//, ""), image: c.Image,
      stack: c.Labels?.["com.docker.compose.project"] ?? "", status: c.State === "running" ? "running" as const : c.State === "restarting" ? "restarting" as const : "exited" as const,
      health: /unhealthy/.test(c.Status) ? "unhealthy" as const : /healthy/.test(c.Status) ? "healthy" as const : "none" as const,
      ports: [...new Set<string>((c.Ports ?? []).filter((p: J) => p.PublicPort).map((p: J) => String(p.PublicPort)))], cpu, memUsed, startedAt: new Date(num(c.Created) * 1000).toISOString(),
    };
  }));

  // Compare local digests with the registry, asked through the Docker engine. Checked every 6 hours.
  const updates: Update[] = [];
  for (const image of new Set(containers.map((c) => c.image))) {
    if (image.includes("@") || image.startsWith("sha256:")) continue;
    const local = images.find((i) => i.RepoTags?.includes(image) || i.RepoTags?.includes(`${image}:latest`));
    const digests: string[] = (local?.RepoDigests ?? []).map((d: string) => d.split("@")[1]);
    if (!digests.length) continue;
    const key = `${conn.id}|${image}`;
    let hit = digestCache.get(key);
    if (!hit || Date.now() - hit.at > 6 * 3_600_000) {
      const r: J = await getJson(conn, `/distribution/${image}/json`).catch(() => null);
      hit = { at: Date.now(), digest: r?.Descriptor?.digest ?? null };
      digestCache.set(key, hit);
    }
    if (hit.digest && !digests.includes(hit.digest)) updates.push({ id: `docker:${conn.id}:${image}`, category: "docker", target: conn.name, name: image, current: digests[0].slice(7, 19), available: hit.digest.slice(7, 19), severity: "minor", notesUrl: "" });
  }

  const host: DockerHost = { id: hostId, name: conn.name, address: conn.url, online: true, version: info.Version ?? "", images: images.length, volumes: volumes.Volumes?.length ?? 0, guestId: null };
  const port = (id: string, media: Port["media"]): Port => ({ id, name: id, media, up: true, enabled: true, speed: media === "virtual" ? 10_000 : 1000, maxSpeed: 10_000, poeW: null, nativeVlan: null, taggedVlans: [], rxBps: 0, txBps: 0, rxErrors: 0, txErrors: 0, macLocked: false, label: "" });
  return {
    dockerHosts: [host], containers, updates,
    devices: [
      { id: hostId, kind: "docker", name: conn.name, model: `Docker ${host.version}`, ip: "", mac: "", online: true, parentId: null, ports: [port("eth0", "rj45"), port("br0", "virtual")], cpu: null, mem: null },
      ...containers.map((c): Device => ({ id: c.id, kind: "container", name: c.name, model: c.image, ip: "", mac: "", online: c.status === "running", parentId: hostId, ports: [port("net", "virtual")], cpu: c.cpu, mem: null })),
    ],
    cables: containers.map((c): Cable => ({ id: `${hostId}:br0--${c.id}:net`, a: { device: hostId, port: "br0" }, b: { device: c.id, port: "net" }, media: "virtual", speed: 10_000, up: c.status === "running", health: c.status === "running" ? "ok" : "down", poeW: 0, vlan: null, downBps: 0, upBps: 0, patchPort: null, note: "", manual: false })),
  };
}

/** Docker multiplexes stdout and stderr in 8-byte framed chunks unless a TTY is attached. */
export function demuxDockerLog(buf: Buffer): string {
  const out: string[] = [];
  let i = 0;
  while (i + 8 <= buf.length) {
    if (buf[i] > 2 || buf[i + 1] || buf[i + 2] || buf[i + 3]) return buf.toString("utf8");
    const len = buf.readUInt32BE(i + 4);
    out.push(buf.toString("utf8", i + 8, i + 8 + len));
    i += 8 + len;
  }
  return out.join("");
}

export async function dockerLogs(conn: Conn, id: string) {
  const res = await request(conn, `/containers/${encodeURIComponent(id)}/logs?stdout=1&stderr=1&timestamps=1&tail=200`);
  return demuxDockerLog(Buffer.from(await res.arrayBuffer()));
}

// -------------------------------------------------------------------- DNS

async function adguardCollect(conn: Conn): Promise<Part> {
  const headers = adguardAuth(conn);
  const [log, rules] = await Promise.all([getJson(conn, "/control/querylog?limit=300", { headers }), getJson(conn, "/control/filtering/status", { headers })]);
  const dns: DnsEvent[] = (log.data ?? []).map((q: J, i: number) => ({
    id: `${q.time}-${i}`, at: q.time, clientMac: "", clientName: q.client_info?.name || q.client, clientIp: q.client, domain: q.question?.name ?? "", category: "", blocked: String(q.reason).startsWith("Filtered"),
  }));
  const blockedDomains = (rules.user_rules ?? []).map((r: string) => /^\|\|([^\^]+)\^$/.exec(r)?.[1]).filter(Boolean);
  return { dns, blockedDomains };
}
const adguardAuth = (c: Conn) => ({ Authorization: "Basic " + Buffer.from(`${c.config.username ?? ""}:${c.secret ?? ""}`).toString("base64"), "Content-Type": "application/json" });

const g = globalThis as unknown as { __homelabPihole?: Map<string, { sid: string; until: number }> };
const piSessions = (g.__homelabPihole ??= new Map());
async function piholeAuth(conn: Conn) {
  let s = piSessions.get(conn.id);
  if (!s || s.until < Date.now()) {
    const r = await getJson(conn, "/api/auth", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: conn.secret ?? "" }) });
    if (!r.session?.valid) throw new Error(`${conn.name}: sign-in refused`);
    s = { sid: r.session.sid ?? "", until: Date.now() + Math.max(30, num(r.session.validity, 300) - 30) * 1000 };
    piSessions.set(conn.id, s);
  }
  return { "X-FTL-SID": s.sid, "Content-Type": "application/json" };
}
async function piholeCollect(conn: Conn): Promise<Part> {
  const headers = await piholeAuth(conn);
  const [q, deny] = await Promise.all([getJson(conn, "/api/queries?length=300", { headers }), getJson(conn, "/api/domains/deny/exact", { headers })]);
  return {
    dns: (q.queries ?? []).map((x: J): DnsEvent => ({ id: String(x.id), at: new Date(num(x.time) * 1000).toISOString(), clientMac: "", clientName: x.client?.name || x.client?.ip, clientIp: x.client?.ip ?? "", domain: x.domain, category: "", blocked: /GRAVITY|DENYLIST|REGEX|SPECIAL_DOMAIN/.test(x.status ?? "") })),
    blockedDomains: (deny.domains ?? []).map((d: J) => d.domain),
  };
}

// --------------------------------------------------------------- Registry

export const INTEGRATION_TYPES = ["unifi", "proxmox", "docker", "adguard", "pihole"] as const;

export const collectors: Record<string, (c: Conn) => Promise<Part>> = {
  unifi: unifiCollect, proxmox: proxmoxCollect, docker: dockerCollect, adguard: adguardCollect, pihole: piholeCollect,
};

/** Cheap call that proves the address and credentials work. */
export async function testConnection(c: Conn): Promise<string> {
  switch (c.type) {
    case "unifi": return `Connected. ${(await uf(c).get("stat/device")).length} UniFi devices found.`;
    case "proxmox": return `Connected. Proxmox VE ${(await pve(c).get("/version")).version}.`;
    case "docker": return `Connected. Docker ${(await getJson(c, "/version")).Version}.`;
    case "adguard": return `Connected. AdGuard Home ${(await getJson(c, "/control/status", { headers: adguardAuth(c) })).version}.`;
    case "pihole": await piholeAuth(c); return "Connected to Pi-hole.";
    default: throw new Error("Unknown integration type");
  }
}

export const live = {
  /** Measurements that Proxmox keeps itself, for one node or guest. */
  async proxmoxHistory(c: Conn, node: string, guest: { type: "vm" | "lxc"; vmid: number } | null, range: HistoryRange) {
    const [span, timeframe] = HISTORY[range], at = `/nodes/${encodeURIComponent(node)}${guest ? `/${guest.type === "vm" ? "qemu" : "lxc"}/${guest.vmid}` : ""}`;
    return historyPoints(await pve(c).get(`${at}/rrddata?timeframe=${timeframe}&cf=AVERAGE`), Date.now() - span);
  },
  unifiCmd: (c: Conn, mgr: string, body: unknown) => uf(c).post(`cmd/${mgr}`, body),
  proxmoxPower: (c: Conn, node: string, type: "vm" | "lxc", vmid: number, op: "start" | "stop" | "reboot") =>
    pve(c).post(`/nodes/${encodeURIComponent(node)}/${type === "vm" ? "qemu" : "lxc"}/${vmid}/status/${op === "stop" ? "shutdown" : op}`),
  dockerPost: (c: Conn, path: string) => request(c, path, { method: "POST" }),
  async dockerPull(c: Conn, image: string) {
    const res = await ufetch(`${c.url.replace(/\/+$/, "")}/images/create?fromImage=${encodeURIComponent(image.includes(":") ? image : `${image}:latest`)}`, { method: "POST", signal: AbortSignal.timeout(300_000), ...(c.verifyTls ? {} : { dispatcher: insecure }) });
    const text = await res.text();
    if (!res.ok || text.includes('"error"')) throw new Error(`Pull failed: ${text.slice(-200)}`);
    digestCache.delete(`${c.id}|${image}`);
  },
  async setDomain(c: Conn, domain: string, blocked: boolean) {
    if (c.type === "adguard") {
      const headers = adguardAuth(c), rule = `||${domain}^`;
      const cur: string[] = (await getJson(c, "/control/filtering/status", { headers })).user_rules ?? [];
      const rules = cur.filter((r) => r !== rule).concat(blocked ? [rule] : []);
      await request(c, "/control/filtering/set_rules", { method: "POST", headers, body: JSON.stringify({ rules }) });
    } else {
      const headers = await piholeAuth(c);
      if (blocked) await request(c, "/api/domains/deny/exact", { method: "POST", headers, body: JSON.stringify({ domain, comment: "Added by HomeLab" }) });
      else await request(c, `/api/domains/deny/exact/${encodeURIComponent(domain)}`, { method: "DELETE", headers });
    }
  },
};
