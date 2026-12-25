// Shapes shared by collectors, API routes, MCP tools and the UI.

import type { ThreatCategory } from "./threats";

export type Role = "super_admin" | "operator" | "viewer";
export type Severity = "info" | "warning" | "critical";

export type DeviceKind =
  | "internet" | "modem" | "gateway" | "switch" | "ap" | "proxmox" | "nas"
  | "docker" | "vm" | "lxc" | "container" | "server" | "client" | "patch";

export type PortMedia = "rj45" | "sfp" | "virtual" | "wifi";

export interface Port {
  id: string;
  name: string;
  media: PortMedia;
  up: boolean;
  enabled: boolean;
  speed: number; // negotiated link speed in Mbps, 0 when down
  maxSpeed: number;
  poeW: number | null; // null = port has no PoE
  nativeVlan: number | null;
  taggedVlans: number[];
  rxBps: number;
  txBps: number;
  rxErrors: number;
  txErrors: number;
  macLocked: boolean;
  label: string;
}

export interface Device {
  id: string;
  kind: DeviceKind;
  name: string;
  model: string;
  ip: string;
  mac: string;
  online: boolean;
  parentId: string | null;
  ports: Port[];
  cpu: number | null; // percent
  mem: number | null; // percent
  signal?: number; // dBm, wireless clients
  icon?: string; // client type hint
  rackU?: number; // 1 = top of the rack
  image?: string; // uploaded image URL
  sameAs?: string; // a client that is really this Proxmox node or guest
}

export interface Cable {
  id: string;
  a: { device: string; port: string };
  b: { device: string; port: string };
  media: "copper" | "fiber" | "wifi" | "virtual";
  speed: number;
  up: boolean;
  health: "ok" | "degraded" | "down";
  poeW: number;
  vlan: number | null;
  downBps: number; // a -> b
  upBps: number; // b -> a
  patchPort: number | null;
  note: string;
  manual: boolean;
}

export interface Client {
  mac: string;
  name: string;
  ip: string;
  icon: string;
  wired: boolean;
  vlan: number | null;
  band: "2.4" | "5" | "6" | null;
  signal: number | null;
  attachedTo: string; // device id
  attachedPort: string;
  attachedLabel: string; // "Core Switch · Port 12"
  downBps: number;
  upBps: number;
  bytesToday: number;
  blocked: boolean;
  lastSeen: string;
  // merged from the database
  known?: boolean;
  trusted?: boolean;
  label?: string;
  owner?: string;
}

export interface Vlan { id: number; name: string; subnet: string }

export interface WifiBand { band: "2.4" | "5" | "6"; clients: number; quality: number; channels: string; utilization: number }

export interface PveNode {
  id: string;
  name: string;
  online: boolean;
  cpu: number;
  cores: number;
  memUsed: number;
  memTotal: number;
  load: number[];
  uptimeS: number;
  netInBps: number;
  netOutBps: number;
  cpuTempC: number | null;
  nvmeTempC: number | null;
  version: string;
  ip: string;
  cluster: string; // empty for a standalone node
  bridges: { name: string; cidr: string; gateway: string }[];
  webUrl: string; // the node's own web page
  rootUsed: number;
  rootTotal: number;
  disks: { type: string; healthy: boolean; model: string; size: number; wear: number | null }[]; // wear: percent of its life used
  storage: { name: string; type: string; used: number; total: number; shared: boolean }[];
  zfs: { name: string; health: string }[];
}

export interface Guest {
  id: string;
  vmid: number;
  name: string;
  type: "vm" | "lxc";
  node: string;
  status: "running" | "stopped" | "restarting";
  ip: string;
  cpu: number;
  cores: number;
  memUsed: number;
  memTotal: number;
  uptimeS: number;
  mac: string;
  bridge: string;
  vlan: number | null;
  disks: string[]; // storages it uses
  netInBps: number;
  netOutBps: number;
  diskReadBps: number; // bytes per second
  diskWriteBps: number;
  lastBackup: { at: string; ok: boolean } | null;
  tags: string[];
  diskUsed: number | null; // null when neither Proxmox nor a guest agent can tell
  diskTotal: number;
  filesystems: { mount: string; used: number; total: number }[]; // from the guest agent
}

export interface BackupJob { id: string; schedule: string; storage: string; guests: string; enabled: boolean; nextRun: string | null }
export interface Replication { id: string; vmid: number; source: string; target: string; schedule: string; enabled: boolean; lastSync: string | null; nextSync: string | null; error: string }
export interface HistoryPoint { t: number; cpu: number; mem: number | null; netIn: number | null; netOut: number | null; diskRead: number | null; diskWrite: number | null }

export interface DockerHost {
  id: string;
  name: string;
  address: string;
  online: boolean;
  version: string;
  images: number;
  volumes: number;
  guestId: string | null; // the VM or LXC it runs in
}

export interface Container {
  id: string;
  hostId: string;
  hostName: string;
  name: string;
  image: string;
  stack: string;
  status: "running" | "exited" | "restarting";
  health: "healthy" | "unhealthy" | "none";
  ports: string[];
  cpu: number | null;
  memUsed: number | null;
  startedAt: string;
}

export interface Update {
  id: string;
  category: "os" | "docker" | "unifi" | "app";
  target: string;
  name: string;
  current: string;
  available: string;
  severity: "security" | "major" | "minor" | "patch";
  notesUrl: string;
  state?: "pending" | "reviewed" | "muted";
}

export interface DnsEvent {
  id: string;
  at: string;
  clientMac: string;
  clientName: string;
  clientIp: string;
  domain: string;
  category: string;
  blocked: boolean;
}

export interface SecurityEvent {
  id: string;
  at: string;
  kind: "firewall" | "ids" | "wan" | "wifi" | "system";
  severity: Severity;
  message: string;
  source: string;
  destination: string;
  action: "blocked" | "dropped" | "detected" | "info";
  /** Kind of threat, for kind "ids". */
  category?: ThreatCategory;
  /** What the gateway sent, for threats HomeLab couldn't sort. */
  details?: string[];
}

export interface AppUsage { name: string; category: string; bytes: number }

export interface Snapshot {
  source: "demo" | "live";
  at: string;
  gateway: { name: string; model: string; ip: string; wanIp: string; uptimeS: number };
  internet: {
    online: boolean;
    isp: string;
    downBps: number;
    upBps: number;
    latencyMs: number;
    lossPct: number;
    connections: number;
    speedTest: { at: string; downMbps: number; upMbps: number; pingMs: number } | null;
  };
  devices: Device[];
  cables: Cable[];
  clients: Client[];
  vlans: Vlan[];
  wifi: WifiBand[];
  nodes: PveNode[];
  guests: Guest[];
  backupJobs: BackupJob[];
  replication: Replication[];
  dockerHosts: DockerHost[];
  containers: Container[];
  updates: Update[];
  dns: DnsEvent[];
  blockedDomains: string[];
  events: SecurityEvent[];
  eventErrors: string[]; // why gateway events may be missing
  apps: AppUsage[];
}

export interface MetricPoint {
  t: number;
  down: Agg;
  up: Agg;
  latency: Agg;
  loss: Agg;
  connections: Agg;
}
export interface Agg { min: number; max: number; avg: number }

export const EVENTS = {
  new_device: "New device joined",
  intrusion: "Intrusion or spoofing",
  high_latency: "High latency or packet loss",
  wan_down: "Internet outage",
  server_down: "Server or VM down",
  container_down: "Container down",
  service_down: "Service check failed",
  security_update: "Security update pending",
  backup_failed: "Backup failed",
  failed_login: "Repeated failed logins",
} as const;
export type EventType = keyof typeof EVENTS;
