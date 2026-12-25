// Pure logic behind the Proxmox map: what a machine is for, what is wrong with it,
// what it is connected to, and where the trunk lines run.
import type { Live } from "@/lib/client";
import type { Guest, PveNode } from "@/lib/types";

export const ROLES = {
  entry: ["Ways in", "#b4520a"], network: ["Network and DNS", "#1b69c9"], security: ["Passwords and sign-in", "#374151"], media: ["Media and photos", "#7441d6"],
  home: ["Smart home", "#0c7489"], games: ["Games and voice", "#b02a72"], monitor: ["Monitoring and updates", "#4650c4"], docker: ["Docker and apps", "#0a6cab"],
  data: ["Storage and databases", "#3f6b51"], desktop: ["Desktops", "#52617a"], other: ["Everything else", "#5b6472"],
} as const;
export type Role = keyof typeof ROLES;

const RULES: [Role, RegExp][] = [
  ["entry", /cloudflared|tunnel|traefik|caddy|nginx|\bnpm\b|haproxy|guacamole|wireguard|wg-easy|tailscale|headscale|openvpn|pangolin/],
  ["network", /pi-?hole|adguard|unbound|technitium|unifi|opnsense|pfsense|omada|openwrt/],
  ["security", /vaultwarden|bitwarden|authentik|authelia|keycloak|passbolt/],
  ["media", /jellyfin|plex|emby|sonarr|radarr|lidarr|readarr|prowlarr|bazarr|s[eo]*rr\b|torrent|sabnzbd|immich|photoprism|dispatcharr|navidrome|tdarr|media/],
  ["home", /home-?ass|hass|mqtt|mosquitto|zigbee|z-?wave|frigate|esphome|node-?red|homebridge/],
  ["games", /valheim|minecraft|crafty|teamspeak|\bts\d|pterodactyl|pelican|palworld|mumble|\bgame/],
  ["monitor", /pulse|grafana|prometheus|uptime|patchmon|zabbix|netdata|influx|\bloki|checkmk|^homelab/],
  ["docker", /docker|portainer|\bk[38]s|kube|podman|coolify|dockge/],
  ["data", /\bnas\b|truenas|backup|\bpbs\b|postgres|mysql|mariadb|redis|mongo|nextcloud|syncthing|samba|minio/],
  ["desktop", /(^|[-_ ])win(dows)?([-_ \d]|$)|desktop|workstation/],
];
/** A guess from the name: Proxmox and Docker don't say what a machine is for. */
export const roleOf = (name: string): Role => RULES.find(([, re]) => re.test(name.toLowerCase()))?.[0] ?? "other";

export const pct = (a: number, b: number) => (b > 0 ? (a / b) * 100 : 0);
export const storageId = (n: PveNode, name: string, shared: boolean) => (shared ? `st:${n.cluster}:${name}` : `st:${n.id}:${name}`);
export const bridgeId = (name: string) => `br:${name}`;

/** Problems per map item, worst first. */
export function problems(s: Live): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const add = (id: string, ...list: (string | false | null | undefined)[]) => { const found = list.filter((x): x is string => !!x); if (found.length) out.set(id, [...(out.get(id) ?? []), ...found]); };
  const memory = (m: number) => m >= 90 && `Memory ${Math.round(m)}%`;
  for (const n of s.nodes) {
    add(n.id, !n.online && "Offline", memory(pct(n.memUsed, n.memTotal)), n.cpu >= 90 && `CPU ${Math.round(n.cpu)}%`, ...n.zfs.map((z) => z.health !== "ONLINE" && `ZFS ${z.name}: ${z.health}`), n.disks.some((d) => !d.healthy) && "A disk is failing");
    for (const d of n.storage) { const id = storageId(n, d.name, d.shared); if (pct(d.used, d.total) >= 85 && !out.has(id)) add(id, `${Math.round(pct(d.used, d.total))}% full`); }
  }
  for (const g of s.guests) if (g.status === "running") add(g.id, memory(pct(g.memUsed, g.memTotal)), g.cpu >= 95 && `CPU ${Math.round(g.cpu)}%`, g.diskUsed !== null && pct(g.diskUsed, g.diskTotal) >= 90 && `Disk ${Math.round(pct(g.diskUsed, g.diskTotal))}% full`, g.lastBackup && !g.lastBackup.ok && "Last backup failed");
  for (const c of s.containers) add(c.id, c.status === "restarting" && "Restarting", c.health === "unhealthy" && "Unhealthy");
  for (const h of s.dockerHosts) add(h.id, !h.online && "Offline");
  for (const c of s.services) add(`ck:${c.id}`, c.status === "down" && `Down: ${c.detail}`);
  return out;
}

/** Everything directly tied to one item, including itself. */
export function relations(s: Live): (id: string) => Set<string> {
  const near = new Map<string, Set<string>>();
  const tie = (a: string, b: string) => { for (const [x, y] of [[a, b], [b, a]]) near.set(x, (near.get(x) ?? new Set()).add(y)); };
  const nodeOf = nodeFinder(s);
  for (const n of s.nodes) {
    for (const b of n.bridges) { tie(n.id, bridgeId(b.name)); if (b.gateway) tie(bridgeId(b.name), "gateway"); }
    for (const d of n.storage) tie(n.id, storageId(n, d.name, d.shared));
  }
  for (const g of s.guests) {
    const n = nodeOf(g);
    if (n) { tie(g.id, n.id); for (const name of g.disks) { const d = n.storage.find((x) => x.name === name); if (d) tie(g.id, storageId(n, d.name, d.shared)); } }
    if (g.bridge) tie(g.id, bridgeId(g.bridge));
  }
  for (const h of s.dockerHosts) if (h.guestId) tie(h.id, h.guestId);
  for (const c of s.containers) tie(c.id, c.hostId);
  return (id) => new Set([id, ...(near.get(id) ?? [])]);
}

/** Node names repeat between clusters, so the device tree decides which node a guest is on. */
export function nodeFinder(s: Pick<Live, "devices" | "nodes">): (g: Guest) => PveNode | undefined {
  const parent = new Map(s.devices.map((d) => [d.id, d.parentId])), byId = new Map(s.nodes.map((n) => [n.id, n]));
  return (g) => byId.get(parent.get(g.id) ?? "") ?? s.nodes.find((n) => n.name === g.node);
}

export function matches(s: Live, query: string): Set<string> {
  const q = query.trim().toLowerCase(), out = new Set<string>();
  const test = (id: string, ...text: (string | number)[]) => { if (text.some((t) => String(t).toLowerCase().includes(q))) out.add(id); };
  for (const n of s.nodes) { test(n.id, n.name, n.ip); for (const d of n.storage) test(storageId(n, d.name, d.shared), d.name); for (const b of n.bridges) test(bridgeId(b.name), b.name, b.cidr); }
  for (const g of s.guests) test(g.id, g.name, g.vmid, g.ip, g.mac);
  for (const h of s.dockerHosts) test(h.id, h.name);
  for (const c of s.containers) test(c.id, c.name, c.image, c.stack, ...c.ports);
  for (const c of s.services) test(`ck:${c.id}`, c.name, c.target);
  return out;
}

/** 192.168.1.71/24 -> 192.168.1.0/24. Anything that isn't IPv4 is returned as it is. */
export function subnetOf(cidr: string): string {
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)\/(\d+)$/.exec(cidr);
  if (!m) return cidr;
  const bits = Number(m[5]), ip = m.slice(1, 5).reduce((a, x) => a * 256 + Number(x), 0), size = 2 ** (32 - bits), net = Math.floor(ip / size) * size;
  return `${[24, 16, 8, 0].map((s) => Math.floor(net / 2 ** s) % 256).join(".")}/${bits}`;
}

export interface Rect { x: number; y: number; w: number; h: number }
export interface Trunk { bus: string; drops: { id: string; x: number; y1: number; y2: number }[] }
/** One bar above each row of boxes. Rows after the first are fed from a rail on the left. */
export function trunk(bar: Rect, boxes: { id: string; rect: Rect }[], railX: number): Trunk {
  const rows: { y: number; items: typeof boxes }[] = [];
  for (const b of [...boxes].sort((p, q) => p.rect.y - q.rect.y)) { const r = rows.at(-1); if (r && Math.abs(r.y - b.rect.y) < 24) r.items.push(b); else rows.push({ y: b.rect.y, items: [b] }); }
  const from = bar.x + bar.w / 2, mid = (r: Rect) => r.x + r.w / 2, paths: string[] = [], drops: Trunk["drops"] = [];
  // A cluster frame has a title above its boxes, so the first bar sits just under the source.
  rows.forEach((row, i) => {
    const y = i ? row.y - 22 : bar.y + bar.h + 16, xs = row.items.map((b) => mid(b.rect));
    const left = i || rows.length > 1 ? railX : Math.min(from, ...xs), right = Math.max(...xs, ...(i ? [] : [from]));
    if (!i) paths.push(`M${from} ${bar.y + bar.h}V${y}`);
    paths.push(`M${left} ${y}H${right}`);
    for (const b of row.items) drops.push({ id: b.id, x: mid(b.rect), y1: y, y2: b.rect.y });
  });
  if (rows.length > 1) paths.push(`M${railX} ${bar.y + bar.h + 16}V${rows.at(-1)!.y - 22}`);
  return { bus: paths.join(""), drops };
}

/** A curve between the facing edges of two items. */
export function curve(a: Rect, b: Rect): { d: string; x: number; y: number } {
  const ac = { x: a.x + a.w / 2, y: a.y + a.h / 2 }, bc = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  const apart = b.y >= a.y + a.h || a.y >= b.y + b.h;
  if (apart) {
    const down = bc.y > ac.y, y1 = down ? a.y + a.h : a.y, y2 = down ? b.y : b.y + b.h, k = (y2 - y1) * 0.5;
    return { d: `M${ac.x} ${y1}C${ac.x} ${y1 + k},${bc.x} ${y2 - k},${bc.x} ${y2}`, x: bc.x, y: y2 };
  }
  const right = bc.x > ac.x, x1 = right ? a.x + a.w : a.x, x2 = right ? b.x : b.x + b.w, k = (x2 - x1) * 0.5;
  return { d: `M${x1} ${ac.y}C${x1 + k} ${ac.y},${x2 - k} ${bc.y},${x2} ${bc.y}`, x: x2, y: bc.y };
}
