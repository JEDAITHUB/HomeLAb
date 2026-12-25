// Demo data: a believable home lab that changes over time and reacts to actions.
// All names and addresses are fictional.
import type { ActionArgs, ActionName } from "./actions";
import { HISTORY, type HistoryRange } from "./proxmox";
import type {
  AppUsage, Cable, Client, Container, Device, DeviceKind, DnsEvent, Guest, HistoryPoint, Port, PortMedia, PveNode,
  SecurityEvent, Snapshot, Update,
} from "./types";

const M = 1e6, GB = 1e9, TB = 1e12;
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

/** Smooth pseudo-random value in 0..1 that is stable for a given seed and time. */
export function wave(seed: number, t: number, periodS = 60) {
  const x = t / 1000 / periodS + seed * 17.31;
  const n = Math.sin(x * 6.283) * 0.5 + Math.sin(x * 14.7 + seed) * 0.3 + Math.sin(x * 37.1 + seed * 3) * 0.2;
  return Math.min(1, Math.max(0, (n + 1) / 2));
}

export function demoMetric(t: number) {
  const hour = (t / 3_600_000) % 24;
  const evening = Math.exp(-((hour - 20.5) ** 2) / 10) + 0.45 * Math.exp(-((hour - 13) ** 2) / 14);
  const burst = wave(3, t, 900) ** 4;
  return {
    downBps: (18 + 260 * evening * wave(1, t, 420) + 420 * burst) * M,
    upBps: (4 + 38 * evening * wave(2, t, 500) + 30 * burst) * M,
    latencyMs: 7 + 5 * wave(4, t, 700) + 14 * wave(5, t, 1500) ** 8,
    lossPct: Math.max(0, wave(6, t, 2400) ** 12 * 2.2),
    connections: Math.round(420 + 900 * evening * wave(7, t, 800) + 200 * burst),
  };
}

function port(id: string, name: string, media: PortMedia, maxSpeed: number, extra: Partial<Port> = {}): Port {
  return {
    id, name, media, maxSpeed, up: false, enabled: true, speed: 0, poeW: null, nativeVlan: 1, taggedVlans: [],
    rxBps: 0, txBps: 0, rxErrors: 0, txErrors: 0, macLocked: false, label: "", ...extra,
  };
}
const rj = (n: number, max = 1000, poe = false) => port(`p${n}`, `Port ${n}`, "rj45", max, poe ? { poeW: 0 } : {});
const sfp = (n: number, label = `SFP+ ${n}`) => port(`p${n}`, label, "sfp", 10_000);
const range = (n: number, from = 1) => Array.from({ length: n }, (_, i) => i + from);

function dev(id: string, kind: DeviceKind, name: string, model: string, ip: string, parentId: string | null, ports: Port[], extra: Partial<Device> = {}): Device {
  const h = [...id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const mac = "02:00:" + h.toString(16).padStart(8, "0").match(/../g)!.join(":");
  return { id, kind, name, model, ip, mac, online: true, parentId, ports, cpu: null, mem: null, ...extra };
}

type ClientSeed = [name: string, icon: string, vlan: number, at: string, port: string, mbps: number, band?: "2.4" | "5" | "6", signal?: number];
const CLIENTS: ClientSeed[] = [
  ["office-desktop", "desktop", 10, "core", "p3", 48],
  ["living-room-tv", "tv", 20, "core", "p5", 26],
  ["game-console", "game", 20, "core", "p7", 62],
  ["office-printer", "printer", 10, "core", "p9", 0.02],
  ["hallway-camera", "camera", 40, "lite", "p2", 6],
  ["driveway-camera", "camera", 40, "lite", "p3", 7],
  ["garage-pi", "server", 40, "lite", "p5", 0.4],
  ["work-laptop", "laptop", 10, "ap1", "wifi", 34, "6", -48],
  ["alex-phone", "phone", 10, "ap1", "wifi", 5, "5", -55],
  ["sam-phone", "phone", 10, "ap1", "wifi", 3, "5", -61],
  ["kids-tablet-1", "tablet", 30, "ap2", "wifi", 11, "5", -58],
  ["kids-tablet-2", "tablet", 30, "ap2", "wifi", 8, "5", -66],
  ["robot-vacuum", "iot", 40, "ap2", "wifi", 0.05, "2.4", -71],
  ["smart-speaker", "speaker", 40, "ap2", "wifi", 0.4, "2.4", -63],
  ["thermostat", "iot", 40, "ap3", "wifi", 0.01, "2.4", -69],
  ["smart-plug-07", "iot", 40, "ap3", "wifi", 0.01, "2.4", -74],
  ["unknown-esp32", "unknown", 40, "ap3", "wifi", 0.3, "2.4", -79],
];

type GuestSeed = [vmid: number, name: string, type: "vm" | "lxc", node: string, ip: string, cores: number, memGb: number, load: number, running?: boolean];
const GUESTS: GuestSeed[] = [
  [100, "docker-vm", "vm", "pve1", "192.168.10.30", 6, 16, 34],
  [101, "home-assistant", "vm", "pve1", "192.168.40.5", 2, 4, 12],
  [102, "adguard", "lxc", "pve1", "192.168.10.53", 1, 0.5, 3],
  [103, "media-server", "lxc", "pve1", "192.168.20.10", 4, 8, 41],
  [200, "win11-lab", "vm", "pve2", "192.168.10.60", 4, 8, 0, false],
  [201, "postgres", "lxc", "pve2", "192.168.10.61", 2, 4, 18],
  [202, "backup-server", "vm", "pve2", "192.168.10.62", 2, 4, 7],
  [203, "lab-test-vm", "vm", "pve2", "192.168.10.63", 2, 2, 0, false],
];

type ContainerSeed = [host: string, name: string, image: string, stack: string, ports: string[], cpu: number, memMb: number, health: Container["health"]];
const CONTAINERS: ContainerSeed[] = [
  ["dvm", "traefik", "traefik:v3.4", "proxy", ["80", "443"], 1.2, 96, "healthy"],
  ["dvm", "jellyfin", "jellyfin/jellyfin:10.10", "media", ["8096"], 22, 1400, "healthy"],
  ["dvm", "sonarr", "linuxserver/sonarr:latest", "media", ["8989"], 0.8, 310, "none"],
  ["dvm", "vaultwarden", "vaultwarden/server:1.32", "apps", ["8222"], 0.2, 74, "healthy"],
  ["dvm", "immich", "ghcr.io/immich-app/immich-server:release", "photos", ["2283"], 9, 980, "unhealthy"],
  ["mini", "grafana", "grafana/grafana:12.0", "monitoring", ["3001"], 1.1, 190, "healthy"],
  ["mini", "prometheus", "prom/prometheus:v3.3", "monitoring", ["9090"], 3.2, 640, "healthy"],
  ["mini", "uptime-kuma", "louislam/uptime-kuma:1", "monitoring", ["3002"], 0.9, 150, "healthy"],
  ["mini", "mosquitto", "eclipse-mosquitto:2", "iot", ["1883"], 0.1, 12, "none"],
];

const SITES: [string, string][] = [
  ["youtube.com", "Streaming"], ["netflix.com", "Streaming"], ["github.com", "Development"], ["registry.npmjs.org", "Development"],
  ["wikipedia.org", "Reference"], ["spotify.com", "Music"], ["discord.com", "Social"], ["reddit.com", "Social"],
  ["store.steampowered.com", "Gaming"], ["roblox.com", "Gaming"], ["bbc.co.uk", "News"], ["icloud.com", "Cloud"],
  ["ads.doubleclick.net", "Advertising"], ["telemetry.example-iot.net", "Telemetry"], ["cdn.example-video.net", "Streaming"],
  ["login.microsoftonline.com", "Work"],
];

const UPDATES: Update[] = [
  { id: "os:pve1", category: "os", target: "pve-01", name: "openssl, libssl3 (+12 packages)", current: "3.0.15", available: "3.0.17", severity: "security", notesUrl: "https://www.debian.org/security/" },
  { id: "os:pve2", category: "os", target: "pve-02", name: "Proxmox VE", current: "8.4.1", available: "8.4.5", severity: "minor", notesUrl: "https://pve.proxmox.com/wiki/Roadmap" },
  { id: "docker:jellyfin", category: "docker", target: "docker-vm", name: "jellyfin/jellyfin", current: "10.10.6", available: "10.10.7", severity: "patch", notesUrl: "https://github.com/jellyfin/jellyfin/releases" },
  { id: "docker:vaultwarden", category: "docker", target: "docker-vm", name: "vaultwarden/server", current: "1.32.0", available: "1.34.1", severity: "security", notesUrl: "https://github.com/dani-garcia/vaultwarden/releases" },
  { id: "docker:uptime-kuma", category: "docker", target: "mini-docker", name: "louislam/uptime-kuma", current: "1.23.16", available: "2.0.2", severity: "major", notesUrl: "https://github.com/louislam/uptime-kuma/releases" },
  { id: "unifi:core", category: "unifi", target: "Core Switch", name: "Switch firmware", current: "7.1.26", available: "7.2.10", severity: "minor", notesUrl: "https://community.ui.com/releases" },
  { id: "unifi:ap2", category: "unifi", target: "AP Upstairs", name: "Access point firmware", current: "8.0.19", available: "8.0.26", severity: "patch", notesUrl: "https://community.ui.com/releases" },
  { id: "app:ha", category: "app", target: "home-assistant", name: "Home Assistant Core", current: "2026.11.2", available: "2026.12.1", severity: "major", notesUrl: "https://www.home-assistant.io/blog/" },
];

const DEMO_TAGS: Record<number, string[]> = { 100: ["docker", "prod"], 101: ["prod"], 102: ["dns", "prod"], 103: ["media"], 201: ["database"], 203: ["test"] };

/** Made-up history for one node or guest. */
export function demoHistory(id: string, range: HistoryRange): HistoryPoint[] {
  const span = HISTORY[range][0], n = 90, end = Date.now(), seed = [...id].reduce((a, c) => a + c.charCodeAt(0), 0) % 97, period = span / 9000;
  return Array.from({ length: n }, (_, i) => {
    const t = end - span + ((i + 1) / n) * span, w = (k: number) => wave(seed + k, t, period);
    return { t, cpu: 5 + 45 * w(1), mem: 40 + 25 * w(2), netIn: 60 * M * w(3) ** 2, netOut: 20 * M * w(4) ** 2, diskRead: id.startsWith("g") ? 9 * M * w(5) ** 3 : null, diskWrite: id.startsWith("g") ? 6 * M * w(6) ** 2 : null };
  });
}

export class DemoLab {
  private bootedAt = Date.now() - 41 * 86_400_000;
  private devices: Device[];
  private cables: Cable[] = [];
  private base = new Map<string, number>(); // cable id -> typical Mbps
  private clients: Client[];
  private guests: Guest[];
  private containers: Container[];
  private updates = UPDATES.map((u) => ({ ...u }));
  private dns: DnsEvent[] = [];
  private blockedDomains = new Set(["ads.doubleclick.net", "telemetry.example-iot.net"]);
  private events: SecurityEvent[];
  private restoreAt = new Map<string, number>(); // "guest:id", "ctr:id" or "poe:dev:port" -> time
  private speedTest = { at: ago(190), downMbps: 942, upMbps: 118, pingMs: 8 };
  private seq = 0;
  private lastTick = Date.now();

  constructor() {
    this.devices = this.buildDevices();
    this.buildCables();
    this.clients = CLIENTS.map(([name, icon, vlan, at, p, , band, signal], i) => {
      const d = this.dev(`c-${name}`);
      return {
        mac: d.mac, name, ip: d.ip, icon, wired: !band, vlan, band: band ?? null, signal: signal ?? null,
        attachedTo: at, attachedPort: p, attachedLabel: band ? `${this.dev(at).name} · ${band} GHz` : `${this.dev(at).name} · Port ${p.slice(1)}`,
        downBps: 0, upBps: 0, bytesToday: CLIENTS[i][5] * 0.55 * GB, blocked: false, lastSeen: ago(0),
      };
    });
    this.guests = GUESTS.map(([vmid, name, type, node, ip, cores, mem, , running = true]) => ({
      id: `g${vmid}`, vmid, name, type, mac: this.dev(`g${vmid}`).mac, bridge: "vmbr0", vlan: Number(ip.split(".")[2]), disks: type === "vm" && vmid !== 101 ? ["local-zfs", "tank"] : ["local-zfs"],
      netInBps: 0, netOutBps: 0, diskReadBps: 0, diskWriteBps: 0, node: node === "pve1" ? "pve-01" : "pve-02", status: running ? "running" : "stopped", ip, cpu: 0, cores,
      memUsed: running ? mem * GB * 0.6 : 0, memTotal: mem * GB, uptimeS: running ? 86400 * (3 + (vmid % 17)) : 0,
      tags: DEMO_TAGS[vmid] ?? [], diskUsed: null, diskTotal: (type === "vm" ? 64 : 16) * GB, filesystems: [],
      lastBackup: vmid === 203 ? null : { at: ago(60 * (7 + (vmid % 5))), ok: vmid !== 201 },
    }));
    this.containers = CONTAINERS.map(([hostId, name, image, stack, ports, cpu, mem, health]) => ({
      id: `k-${name}`, hostId, hostName: hostId === "dvm" ? "docker-vm" : "mini-docker", name, image, stack, status: "running", health,
      ports, cpu, memUsed: mem * M, startedAt: ago(60 * 24 * (2 + name.length)),
    }));
    this.events = [
      { id: "e1", at: ago(14), kind: "ids", severity: "critical", message: "ET SCAN: port sweep across 38 ports", source: "203.0.113.77", destination: "198.51.100.24", action: "blocked", category: "scan" },
      { id: "e2", at: ago(31), kind: "firewall", severity: "info", message: "IoT to LAN blocked by rule 'Isolate IoT'", source: "192.168.40.77", destination: "192.168.10.20", action: "dropped" },
      { id: "e3", at: ago(52), kind: "wifi", severity: "warning", message: "5 failed Wi-Fi sign-ins on 'Home'", source: "9a:31:0c:5e:22:10", destination: "AP Upstairs", action: "detected" },
      { id: "e4", at: ago(420), kind: "wan", severity: "warning", message: "WAN failover test: primary restored after 41 s", source: "WAN1", destination: "", action: "info" },
    ];
    for (let i = 160; i > 0; i--) this.addDns(Date.now() - i * 45_000);
  }

  private dev(id: string) {
    const d = this.devices.find((x) => x.id === id);
    if (!d) throw new Error(`Unknown demo device ${id}`);
    return d;
  }

  private buildDevices(): Device[] {
    const list = [
      dev("inet", "internet", "Internet", "Example Fibre 1000/120", "", null, [port("wan", "Uplink", "sfp", 10_000)]),
      dev("ont", "modem", "Fibre ONT", "Fibre Gateway", "192.168.100.1", "inet", [port("pon", "Fibre", "sfp", 10_000), port("lan", "LAN", "rj45", 2500)], { rackU: 1 }),
      dev("gw", "gateway", "Gateway", "UniFi Dream Machine Pro", "192.168.1.1", "ont", [
        ...range(8).map((n) => rj(n)), port("p9", "WAN 1", "rj45", 2500), sfp(10, "SFP+ WAN 2"), sfp(11, "SFP+ LAN"),
      ], { cpu: 21, mem: 58, rackU: 2 }),
      dev("agg", "switch", "Aggregation", "USW Aggregation", "192.168.1.2", "gw", range(8).map((n) => sfp(n)), { cpu: 9, mem: 31, rackU: 3 }),
      dev("core", "switch", "Core Switch", "USW Pro 24 PoE", "192.168.1.3", "agg", [
        ...range(24).map((n) => rj(n, n > 16 ? 2500 : 1000, true)), sfp(25, "SFP+ 1"), sfp(26, "SFP+ 2"),
      ], { cpu: 14, mem: 37, rackU: 5 }),
      dev("lite", "switch", "Garage Switch", "USW Lite 8 PoE", "192.168.1.4", "core", range(8).map((n) => rj(n, 1000, n <= 4)), { cpu: 7, mem: 29 }),
      dev("pve1", "proxmox", "pve-01", "Proxmox VE 8.4 · 2U", "192.168.10.11", "agg", [port("eno1", "eno1", "rj45", 1000), port("enp3s0", "enp3s0", "sfp", 10_000)], { rackU: 6 }),
      dev("pve2", "proxmox", "pve-02", "Proxmox VE 8.4 · 2U", "192.168.10.12", "agg", [port("eno1", "eno1", "rj45", 1000), port("enp3s0", "enp3s0", "sfp", 10_000)], { rackU: 8 }),
      dev("nas", "nas", "vault-nas", "8-bay NAS", "192.168.10.20", "agg", [port("eth0", "eth0", "rj45", 1000), port("sfp0", "sfp0", "sfp", 10_000)], { cpu: 17, mem: 44, rackU: 10 }),
      dev("mini", "docker", "mini-docker", "Mini PC · Docker 28", "192.168.10.31", "core", [port("eth0", "eth0", "rj45", 2500)], { cpu: 23, mem: 51 }),
      dev("ap1", "ap", "AP Office", "U7 Pro", "192.168.1.11", "core", [port("eth0", "Uplink", "rj45", 2500), port("wifi", "Radio", "wifi", 5760)], { cpu: 12, mem: 40 }),
      dev("ap2", "ap", "AP Upstairs", "U6 Long-Range", "192.168.1.12", "core", [port("eth0", "Uplink", "rj45", 1000), port("wifi", "Radio", "wifi", 3000)], { cpu: 11, mem: 38 }),
      dev("ap3", "ap", "AP Garage", "U6 Lite", "192.168.1.13", "lite", [port("eth0", "Uplink", "rj45", 1000), port("wifi", "Radio", "wifi", 1500)], { cpu: 6, mem: 33 }),
      ...GUESTS.map(([vmid, name, type, node, ip]) => dev(`g${vmid}`, type, name, type === "vm" ? "Virtual machine" : "LXC container", ip, node, [port("net0", "net0", "virtual", 10_000)])),
      ...CONTAINERS.map(([host, name, image]) => dev(`k-${name}`, "container", name, image, "", host === "dvm" ? "g100" : host, [port("net", "bridge", "virtual", 10_000)])),
      ...CLIENTS.map(([name, icon, vlan, at, , , band, signal], i) =>
        dev(`c-${name}`, "client", name, icon, `192.168.${vlan}.${100 + i}`, at, [band ? port("wlan0", "Wi-Fi", "wifi", 1200) : port("eth0", "eth0", "rj45", 1000)], { icon, signal })),
    ];
    for (const id of ["pve1", "pve2", "g100", "mini"]) {
      const d = list.find((x) => x.id === id)!;
      d.ports.push(port("br0", "vmbr0", "virtual", 10_000));
    }
    return list;
  }

  private link(a: string, ap: string, b: string, bp: string, media: Cable["media"], speed: number, mbps: number, extra: Partial<Cable> = {}) {
    const id = `${a}:${ap}--${b}:${bp}`;
    this.base.set(id, mbps);
    this.cables.push({
      id, a: { device: a, port: ap }, b: { device: b, port: bp }, media, speed, up: true, health: "ok", poeW: 0, vlan: null,
      downBps: 0, upBps: 0, patchPort: null, note: "", manual: false, ...extra,
    });
    const pa = this.dev(a).ports.find((p) => p.id === ap)!;
    if (extra.poeW !== undefined) pa.poeW = extra.poeW;
    if (extra.vlan) pa.nativeVlan = extra.vlan;
    else if (media === "copper" || media === "fiber") pa.taggedVlans = [10, 20, 30, 40];
  }

  private buildCables() {
    const L = this.link.bind(this);
    L("inet", "wan", "ont", "pon", "fiber", 10_000, 280);
    L("ont", "lan", "gw", "p9", "copper", 2500, 280);
    L("gw", "p11", "agg", "p1", "fiber", 10_000, 420);
    L("agg", "p2", "core", "p25", "fiber", 10_000, 310);
    L("agg", "p3", "pve1", "enp3s0", "fiber", 10_000, 1450, { patchPort: 4, note: "Patch Panel #4 -> Rack B -> pve-01 NIC2" });
    L("agg", "p4", "pve2", "enp3s0", "fiber", 10_000, 620, { patchPort: 5 });
    L("agg", "p5", "nas", "sfp0", "fiber", 10_000, 2100, { patchPort: 6 });
    L("core", "p1", "pve1", "eno1", "copper", 1000, 2, { vlan: 10 });
    L("core", "p2", "pve2", "eno1", "copper", 1000, 2, { vlan: 10 });
    L("core", "p12", "nas", "eth0", "copper", 1000, 1, { vlan: 10 });
    L("core", "p17", "ap1", "eth0", "copper", 2500, 44, { poeW: 14.2, patchPort: 9 });
    L("core", "p18", "ap2", "eth0", "copper", 1000, 21, { poeW: 9.6, patchPort: 10 });
    L("core", "p20", "mini", "eth0", "copper", 2500, 74, { vlan: 10 });
    L("core", "p24", "lite", "p8", "copper", 1000, 16, { patchPort: 12, note: "Buried run to the garage" });
    L("lite", "p1", "ap3", "eth0", "copper", 1000, 3, { poeW: 6.1 });
    for (const [vmid, , , node, , , , load] of GUESTS) L(node, "br0", `g${vmid}`, "net0", "virtual", 10_000, load * 9);
    for (const [host, name, , , , cpu] of CONTAINERS) L(host === "dvm" ? "g100" : host, "br0", `k-${name}`, "net", "virtual", 10_000, cpu * 6);
    for (const [name, icon, vlan, at, p, mbps, band] of CLIENTS) {
      if (band) L(at, "wifi", `c-${name}`, "wlan0", "wifi", band === "6" ? 2400 : band === "5" ? 1200 : 144, mbps, { vlan });
      else L(at, p, `c-${name}`, "eth0", "copper", icon === "printer" ? 100 : 1000, mbps, { vlan, ...(icon === "camera" ? { poeW: 4.8 } : {}) });
    }
  }

  private addDns(t: number) {
    const who = this.clients.filter((c) => !c.blocked);
    const c = who[Math.floor(Math.random() * who.length)];
    const pool = c.icon === "iot" || c.icon === "unknown" ? SITES.filter((s) => s[1] === "Telemetry") : SITES;
    const [domain, category] = pool[Math.floor(Math.random() * pool.length)];
    this.dns.unshift({
      id: `d${++this.seq}`, at: new Date(t).toISOString(), clientMac: c.mac, clientName: c.name, clientIp: c.ip, domain, category,
      blocked: this.blockedDomains.has(domain),
    });
    if (this.dns.length > 500) this.dns.length = 500;
  }

  private runTimers(now: number) {
    for (const [key, at] of this.restoreAt) {
      if (now < at) continue;
      this.restoreAt.delete(key);
      const [kind, id, p] = key.split("|");
      if (kind === "guest") { const g = this.guests.find((x) => x.id === id)!; g.status = "running"; g.uptimeS = 0; }
      if (kind === "ctr") { const k = this.containers.find((x) => x.id === id)!; k.status = "running"; k.startedAt = ago(0); if (k.health === "unhealthy") k.health = "healthy"; }
      if (kind === "poe") this.dev(id).ports.find((x) => x.id === p)!.enabled = true;
    }
  }

  snapshot(): Snapshot {
    const now = Date.now();
    const dt = Math.min(60, (now - this.lastTick) / 1000);
    this.lastTick = now;
    this.runTimers(now);
    if (Math.random() < 0.5) this.addDns(now);
    const net = demoMetric(now);

    const onlineGuest = new Set(this.guests.filter((g) => g.status === "running").map((g) => g.id));
    const onlineCtr = new Set(this.containers.filter((c) => c.status === "running" && (c.hostId !== "dvm" || onlineGuest.has("g100"))).map((c) => c.id));
    for (const d of this.devices) {
      if (d.kind === "vm" || d.kind === "lxc") d.online = onlineGuest.has(d.id);
      else if (d.kind === "container") d.online = onlineCtr.has(d.id);
      else if (d.kind === "client") d.online = !this.clients.find((c) => c.mac === d.mac)!.blocked;
      else d.online = true;
      for (const p of d.ports) { p.up = false; p.speed = 0; p.rxBps = 0; p.txBps = 0; }
    }

    // Walk from the internet down so a disabled port takes everything behind it offline.
    this.cables.forEach((c, i) => {
      const da = this.dev(c.a.device), dbb = this.dev(c.b.device);
      const pa = da.ports.find((p) => p.id === c.a.port)!, pb = dbb.ports.find((p) => p.id === c.b.port)!;
      c.up = pa.enabled && pb.enabled && da.online && dbb.online;
      if (!c.up && dbb.parentId === da.id) dbb.online = false;
      const mbps = c.up ? this.base.get(c.id)! * (0.35 + 1.3 * wave(i + 1, now, 40)) : 0;
      const isWan = c.a.device === "inet" || c.a.device === "ont";
      c.downBps = isWan && c.up ? net.downBps : Math.min(mbps, c.speed * 0.95) * M;
      c.upBps = isWan && c.up ? net.upBps : c.downBps * (0.08 + 0.3 * wave(i + 40, now, 55));
      if (c.id.startsWith("core:p24") && c.up) { c.health = "degraded"; pa.rxErrors = 1204 + Math.floor((now - this.bootedAt) / 9e6); }
      else c.health = c.up ? "ok" : "down";
      for (const p of [pa, pb]) if (c.up) { p.up = true; p.speed = c.speed; }
      pa.txBps += c.downBps; pa.rxBps += c.upBps;
      pb.rxBps += c.downBps; pb.txBps += c.upBps;
    });

    const nodes: PveNode[] = ["pve1", "pve2"].map((id, i) => {
      const cpu = 18 + 45 * wave(20 + i, now, 90);
      const memTotal = 64 * GB, memUsed = memTotal * (0.62 - i * 0.2 + 0.03 * wave(30 + i, now, 200));
      const d = this.dev(id);
      d.cpu = cpu; d.mem = (memUsed / memTotal) * 100;
      const up = this.cables.find((c) => c.b.device === id && c.b.port === "enp3s0")!;
      return {
        id, name: d.name, online: d.online, cpu, cores: 16, memUsed, memTotal, load: [cpu / 8, cpu / 9, cpu / 10],
        uptimeS: Math.floor((now - this.bootedAt) / 1000) - i * 700_000, netInBps: up.downBps, netOutBps: up.upBps,
        cpuTempC: 48 + 14 * wave(50 + i, now, 120), nvmeTempC: 41 + 6 * wave(60 + i, now, 240), version: "8.4.1",
        ip: d.ip, cluster: "homelab", bridges: [{ name: "vmbr0", cidr: `${d.ip}/24`, gateway: "192.168.10.1" }], webUrl: `https://${d.ip}:8006`, rootUsed: (31 + i * 20) * GB, rootTotal: 100 * GB,
        disks: [{ type: "nvme", healthy: true, model: "Example NVMe 2TB", size: 2 * TB, wear: 4 + i * 9 }, { type: "nvme", healthy: true, model: "Example NVMe 2TB", size: 2 * TB, wear: 6 + i * 9 }],
        storage: [
          { name: "local-zfs", type: "zfspool", used: (0.9 + i * 0.3) * TB, total: 2 * TB, shared: false },
          { name: "tank", type: "zfspool", used: (6.1 - i * 2) * TB, total: 8 * TB, shared: false },
          { name: "vault-nfs", type: "nfs", used: 21.4 * TB, total: 48 * TB, shared: true },
        ],
        zfs: [{ name: "rpool", health: "ONLINE" }, { name: "tank", health: i ? "DEGRADED" : "ONLINE" }],
      };
    });
    this.guests.forEach((g, i) => {
      const on = g.status === "running";
      g.cpu = on ? GUESTS[i][7] * (0.5 + wave(70 + i, now, 50)) : 0;
      g.memUsed = on ? g.memTotal * (0.45 + 0.25 * wave(80 + i, now, 300)) : 0;
      if (on) g.uptimeS += dt; else g.uptimeS = 0;
      const link = this.cables.find((c) => c.b.device === g.id)!;
      g.netInBps = link.downBps; g.netOutBps = link.upBps;
      const agent = g.type === "vm" && g.vmid !== 101; // Home Assistant shows a VM without a guest agent
      g.diskUsed = on && (g.type === "lxc" || agent) ? g.diskTotal * (0.25 + 0.12 * (i % 5)) : null;
      g.filesystems = on && agent ? [{ mount: "/", used: g.diskUsed! * 0.98, total: g.diskTotal * 0.98 }, { mount: "/boot", used: g.diskUsed! * 0.02, total: g.diskTotal * 0.02 }] : [];
      g.diskReadBps = on ? g.cpu * 40_000 : 0; g.diskWriteBps = on ? g.cpu * 25_000 : 0;
      const d = this.dev(g.id); d.cpu = g.cpu; d.mem = (g.memUsed / g.memTotal) * 100;
    });
    this.containers.forEach((c, i) => {
      const on = onlineCtr.has(c.id);
      c.cpu = on ? CONTAINERS[i][5] * (0.5 + wave(90 + i, now, 45)) : 0;
      c.memUsed = on ? CONTAINERS[i][6] * M : 0;
      this.dev(c.id).cpu = c.cpu;
    });
    for (const c of this.clients) {
      const cable = this.cables.find((x) => x.b.device === `c-${c.name}`)!;
      c.downBps = cable.downBps; c.upBps = cable.upBps;
      c.bytesToday += ((c.downBps + c.upBps) / 8) * dt;
      if (cable.up) c.lastSeen = new Date(now).toISOString();
    }

    const wifiClients = (b: string) => this.clients.filter((c) => c.band === b && !c.blocked).length;
    const apps: AppUsage[] = [
      ["YouTube", "Streaming", 38], ["Netflix", "Streaming", 27], ["Steam", "Gaming", 21], ["iCloud", "Cloud", 9.4],
      ["GitHub", "Development", 4.2], ["Spotify", "Music", 1.9], ["Microsoft 365", "Work", 1.4], ["Discord", "Social", 0.8],
    ].map(([name, category, gb]) => ({ name: name as string, category: category as string, bytes: (gb as number) * GB }));

    return structuredClone({
      source: "demo" as const,
      at: new Date(now).toISOString(),
      gateway: { name: "Gateway", model: "UniFi Dream Machine Pro", ip: "192.168.1.1", wanIp: "198.51.100.24", uptimeS: Math.floor((now - this.bootedAt) / 1000) },
      internet: { online: true, isp: "Example Fibre", ...net, speedTest: this.speedTest },
      devices: this.devices, cables: this.cables, clients: this.clients,
      vlans: [
        { id: 1, name: "Management", subnet: "192.168.1.0/24" }, { id: 10, name: "Trusted", subnet: "192.168.10.0/24" },
        { id: 20, name: "Media", subnet: "192.168.20.0/24" }, { id: 30, name: "Kids", subnet: "192.168.30.0/24" },
        { id: 40, name: "IoT", subnet: "192.168.40.0/24" },
      ],
      wifi: [
        { band: "2.4" as const, clients: wifiClients("2.4"), quality: 71, channels: "1, 6, 11", utilization: 46 },
        { band: "5" as const, clients: wifiClients("5"), quality: 92, channels: "36, 100, 149", utilization: 23 },
        { band: "6" as const, clients: wifiClients("6"), quality: 98, channels: "37", utilization: 6 },
      ],
      backupJobs: [{ id: "nightly", schedule: "02:30", storage: "vault-nfs", guests: "All except 203", enabled: true, nextRun: new Date(Math.ceil((now - 9e6) / 86_400_000) * 86_400_000 + 9e6).toISOString() }],
      replication: [{ id: "201-0", vmid: 201, source: "pve-02", target: "pve-01", schedule: "*/15", enabled: true, lastSync: new Date(Math.floor(now / 900_000) * 900_000).toISOString(), nextSync: new Date(Math.ceil(now / 900_000) * 900_000).toISOString(), error: "" }],
      nodes, guests: this.guests, containers: this.containers,
      dockerHosts: [
        { id: "dvm", name: "docker-vm", address: "192.168.10.30", online: onlineGuest.has("g100"), version: "28.1", images: 14, volumes: 11, guestId: "g100" },
        { id: "mini", name: "mini-docker", address: "192.168.10.31", online: this.dev("mini").online, version: "28.1", images: 9, volumes: 6, guestId: null },
      ],
      updates: this.updates, dns: this.dns, blockedDomains: [...this.blockedDomains], events: this.events, eventErrors: [], apps,
    });
  }

  containerLogs(id: string): string {
    const c = this.containers.find((x) => x.id === id);
    if (!c) throw new Error("Container not found");
    const lines = ["Listening on 0.0.0.0", "Health probe ok", "GET / 200 4ms", "Cache refreshed", "Scheduled job finished", "Connection pool: 4 idle"];
    const now = Date.now();
    return range(60).map((i) => {
      const t = Math.floor(now / 3000) * 3000 - (60 - i) * 3000;
      const msg = c.health === "unhealthy" && (t / 3000) % 5 === 0 ? "WARN database connection timed out, retrying" : lines[(t / 3000) % lines.length];
      return `${new Date(t).toISOString()} [${c.name}] ${msg}`;
    }).join("\n");
  }

  perform<A extends ActionName>(name: A, raw: ActionArgs<A>): string {
    const now = Date.now();
    const args = raw as Record<string, never>;
    const need = <T>(v: T | undefined, what: string): T => { if (!v) throw new Error(`${what} not found`); return v; };
    const findPort = () => need(this.devices.find((d) => d.id === args.deviceId)?.ports.find((p) => p.id === args.port), "Port");
    switch (name as ActionName) {
      case "block_client": {
        const c = need(this.clients.find((x) => x.mac === args.mac), "Client");
        c.blocked = args.blocked;
        return `${c.name} ${c.blocked ? "blocked" : "unblocked"}`;
      }
      case "block_domain":
        if (args.blocked) this.blockedDomains.add(args.domain); else this.blockedDomains.delete(args.domain);
        return `${args.domain} ${args.blocked ? "blocked" : "allowed"}`;
      case "cycle_poe": {
        const p = findPort();
        if (p.poeW === null) throw new Error("This port has no PoE");
        p.enabled = false;
        this.restoreAt.set(`poe|${args.deviceId}|${args.port}`, now + 10_000);
        return `${p.name} is power cycling and returns in about 10 seconds`;
      }
      case "set_port_enabled": {
        const p = findPort(); p.enabled = args.enabled;
        return `${p.name} ${p.enabled ? "enabled" : "disabled"}`;
      }
      case "lock_port_mac": {
        const p = findPort(); p.macLocked = args.locked;
        return `${p.name} MAC lock ${p.macLocked ? "on" : "off"}`;
      }
      case "guest_power": {
        const g = need(this.guests.find((x) => x.id === args.id), "Guest");
        if (args.op === "stop") g.status = "stopped";
        else { g.status = "restarting"; this.restoreAt.set(`guest|${g.id}`, now + 8000); }
        return `${g.name}: ${args.op} requested`;
      }
      case "container_action": {
        const c = need(this.containers.find((x) => x.id === args.id), "Container");
        if (args.op === "stop") c.status = "exited";
        else { c.status = "restarting"; this.restoreAt.set(`ctr|${c.id}`, now + 6000); }
        if (args.op === "update") this.updates = this.updates.filter((u) => u.id !== `docker:${c.name}`);
        return `${c.name}: ${args.op} requested`;
      }
      case "run_update": {
        const u = need(this.updates.find((x) => x.id === args.id), "Update");
        this.updates = this.updates.filter((x) => x !== u);
        return `${u.name} on ${u.target} updated to ${u.available}`;
      }
      case "speed_test": {
        const r = { at: new Date(now).toISOString(), downMbps: Math.round(900 + Math.random() * 45), upMbps: Math.round(110 + Math.random() * 9), pingMs: Math.round(6 + Math.random() * 4) };
        this.speedTest = r;
        return `Speed test: ${r.downMbps} Mbps down, ${r.upMbps} Mbps up, ${r.pingMs} ms`;
      }
      default: return `Scan finished: ${this.clients.length} clients seen`;
    }
  }
}
