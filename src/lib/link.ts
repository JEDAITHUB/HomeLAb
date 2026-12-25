// Joins what separate systems say about the same machine: UniFi knows the IP address
// and switch port, Proxmox knows the VM, Docker knows only the address it answers on.
import type { Cable, Device, Port, Snapshot } from "./types";

const samples = new Map<string, { at: number; v: number }[]>();
/** Turns a growing counter into a rate per second over the last minute. Restarts at zero when the counter does. */
export function rate(key: string, value: number, now = Date.now()): number {
  let list = samples.get(key) ?? [];
  if (list.length && value < list.at(-1)!.v) list = [];
  list.push({ at: now, v: value });
  while (list.length > 2 && now - list[0].at > 60_000) list.shift();
  samples.set(key, list);
  const span = now - list[0].at;
  return span >= 5000 ? (value - list[0].v) / (span / 1000) : 0;
}

/** Network cards and storages in a VM or container config. Nothing else in the config is kept. */
export function guestHardware(config: Record<string, unknown>): { mac: string; bridge: string; vlan: number | null; ip: string; disks: string[] } {
  const nets = Object.keys(config).filter((k) => /^net\d+$/.test(k)).sort((a, b) => Number(a.slice(3)) - Number(b.slice(3)));
  const parts = String(config[nets[0]] ?? "").split(",").map((p) => p.split("=") as [string, string | undefined]);
  const get = (k: string) => parts.find(([n]) => n === k)?.[1] ?? "";
  const mac = parts.map(([, v]) => v ?? "").find((v) => /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(v)) ?? "";
  const ip = /^\d/.test(get("ip")) ? get("ip").split("/")[0] : "";
  const disks = Object.entries(config).filter(([k, v]) => /^(rootfs|mp\d+|(scsi|virtio|sata|ide)\d+)$/.test(k) && !/media=cdrom/.test(String(v)))
    .map(([, v]) => /^([A-Za-z][\w.-]*):/.exec(String(v))?.[1]).filter((v): v is string => !!v);
  return { mac: mac.toLowerCase(), bridge: get("bridge"), vlan: get("tag") ? Number(get("tag")) : null, ip, disks: [...new Set(disks)] };
}

const hostOf = (url: string) => { try { return new URL(url).hostname; } catch { return ""; } };

/** Returns a copy; the collected parts are kept between polls and must not change. */
export function linkSystems(s: Snapshot): Snapshot {
  const byMac = new Map(s.clients.map((c) => [c.mac.toLowerCase(), c])), byIp = new Map(s.clients.filter((c) => c.ip).map((c) => [c.ip, c]));
  const same = new Map<string, string>(); // client device id -> the same machine in Proxmox
  const cables = [...s.cables];

  const guests = s.guests.map((g) => {
    const c = g.mac ? byMac.get(g.mac) : undefined;
    if (c) same.set(`c-${c.mac}`, g.id);
    return { ...g, ip: g.ip || c?.ip || "" };
  });
  const guestById = new Map(guests.map((g) => [g.id, g])), guestByIp = new Map(guests.filter((g) => g.ip).map((g) => [g.ip, g]));
  const dockerHosts = s.dockerHosts.map((h) => ({ ...h, guestId: h.guestId ?? guestByIp.get(hostOf(h.address))?.id ?? null }));
  const nodeIp = new Map(s.nodes.map((n) => [n.id, n.ip])), inGuest = new Map(dockerHosts.filter((h) => h.guestId).map((h) => [h.id, h.guestId!]));
  const hosting = new Set(inGuest.values());

  const devices = s.devices.map((d): Device => {
    if (d.kind === "proxmox") {
      const ip = nodeIp.get(d.id) ?? "", c = ip ? byIp.get(ip) : undefined;
      const plug = c?.wired ? s.cables.find((x) => x.b.device === `c-${c.mac}`) : undefined;
      if (c) same.set(`c-${c.mac}`, d.id);
      if (!c || !plug || !d.ports.some((p) => p.id === "nic0")) return { ...d, ip: d.ip || ip };
      const cable: Cable = { ...plug, id: `${plug.a.device}:${plug.a.port}--${d.id}:nic0`, b: { device: d.id, port: "nic0" } };
      cables.push(cable);
      return { ...d, ip: d.ip || ip, mac: d.mac || c.mac, parentId: plug.a.device, ports: d.ports.map((p) => (p.id === "nic0" ? { ...p, up: plug.up, speed: plug.speed, rxBps: plug.downBps, txBps: plug.upBps } : p)) };
    }
    const g = guestById.get(d.id);
    if (g) {
      const br0: Port = { ...d.ports[0], id: "br0", name: "br0", rxBps: 0, txBps: 0 };
      return { ...d, ip: d.ip || g.ip, mac: d.mac || g.mac, ports: hosting.has(d.id) && d.ports.length && !d.ports.some((p) => p.id === "br0") ? [...d.ports, br0] : d.ports };
    }
    const host = inGuest.get(d.id);
    if (d.kind === "docker" && host && !d.parentId) {
      cables.push({ id: `${host}:br0--${d.id}:eth0`, a: { device: host, port: "br0" }, b: { device: d.id, port: "eth0" }, media: "virtual", speed: 10_000, up: d.online, health: d.online ? "ok" : "down", poeW: 0, vlan: null, downBps: 0, upBps: 0, patchPort: null, note: "", manual: false });
      return { ...d, parentId: host };
    }
    return { ...d };
  });
  for (const d of devices) if (same.has(d.id)) d.sameAs = same.get(d.id);
  return { ...s, devices, cables, guests, dockerHosts };
}
