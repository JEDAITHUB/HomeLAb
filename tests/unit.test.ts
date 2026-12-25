import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { decrypt, encrypt, parseKey } from "@/lib/crypto";
import { DemoLab } from "@/lib/demo";
import { alarmKind, demuxDockerLog, explainError, logEvent, nameThreats } from "@/lib/integrations";
import { guestHardware, linkSystems, rate } from "@/lib/link";
import { backupResults, filesystems, hasAgent, historyPoints, splitTags } from "@/lib/proxmox";
import { ipAllowed, rateCount, rateHit, validateIpList } from "@/lib/net";
import { categorize, groupThreats } from "@/lib/threats";
import { totpAt, verifyTotp } from "@/lib/totp";
import { changelog, parseChangelog, VERSION } from "@/lib/version";
import { geometry, hierarchy } from "@/components/topology/geometry";
import { curve, matches, problems, relations, roleOf, subnetOf, trunk } from "@/components/topology/proxmox";
import type { Live } from "@/lib/client";

beforeAll(() => { process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "homelab-unit-")); });

describe("secrets", () => {
  it("round-trips and never repeats a ciphertext", () => {
    const a = encrypt("hunter2", "k");
    expect(decrypt(a, "k")).toBe("hunter2");
    expect(encrypt("hunter2", "k")).not.toBe(a);
  });
  it("refuses a ciphertext moved to another record or altered", () => {
    const a = encrypt("hunter2", "integration:1");
    expect(() => decrypt(a, "integration:2")).toThrow();
    expect(() => decrypt(a.slice(0, -4) + "AAAA", "integration:1")).toThrow();
  });
  it("rejects short keys", () => expect(() => parseKey("c2hvcnQ=")).toThrow());
});

describe("totp", () => {
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"; // RFC 6238 test key
  it("matches the RFC 6238 vectors", () => {
    expect(totpAt(secret, Math.floor(59 / 30))).toBe("287082");
    expect(totpAt(secret, Math.floor(1111111109 / 30))).toBe("081804");
    expect(totpAt(secret, Math.floor(20000000000 / 30))).toBe("353130");
  });
  it("allows one step of drift and blocks replay", () => {
    const now = 1_700_000_000_000, step = Math.floor(now / 30_000), code = totpAt(secret, step - 1);
    expect(verifyTotp(secret, code, 0, now)).toBe(step - 1);
    expect(verifyTotp(secret, code, step - 1, now)).toBeNull();
    expect(verifyTotp(secret, totpAt(secret, step - 3), 0, now)).toBeNull();
  });
});

describe("ip allowlist", () => {
  it("matches addresses and ranges", () => {
    expect(ipAllowed("192.168.1.9", "10.0.0.1, 192.168.1.0/24")).toBe(true);
    expect(ipAllowed("192.168.2.9", "10.0.0.1, 192.168.1.0/24")).toBe(false);
    expect(ipAllowed("fd00::5", "fd00::/8")).toBe(true);
    expect(ipAllowed("unknown", "10.0.0.0/8")).toBe(false);
    expect(ipAllowed("1.2.3.4", "")).toBe(true);
  });
  it("rejects bad entries", () => {
    expect(() => validateIpList("192.168.1.0/33")).toThrow();
    expect(() => validateIpList("10.0.0.0/")).toThrow();
    expect(() => validateIpList("home")).toThrow();
  });
});

it("rate limiter forgets old attempts", () => {
  rateHit("t", 1000); rateHit("t", 5000);
  expect(rateCount("t", 10_000, 6000)).toBe(2);
  expect(rateCount("t", 3000, 6000)).toBe(1);
});

it("decodes multiplexed Docker logs", () => {
  const frame = (s: string) => { const h = Buffer.alloc(8); h[0] = 1; h.writeUInt32BE(Buffer.byteLength(s), 4); return Buffer.concat([h, Buffer.from(s)]); };
  expect(demuxDockerLog(Buffer.concat([frame("one\n"), frame("two\n")]))).toBe("one\ntwo\n");
});

describe("UniFi alarms and connection errors", () => {
  it("only calls firewall alarms firewall", () => {
    expect(["EVT_IPS_IpsAlert", "EVT_GW_BlockedByFirewall", "EVT_GW_WANTransition", "EVT_AP_Lost_Contact", "EVT_SW_Lost_Contact", ""].map(alarmKind)).toEqual(["ids", "firewall", "wan", "wifi", "system", "system"]);
  });
  it("reads entries of the newer event log", () => {
    const threat = logEvent({ id: "1", key: "THREAT_BLOCKED_V3", category: "SECURITY", severity: "HIGH", timestamp: 1_700_000_000_000, message: "Threat from {SRC_IP}", parameters: { SRC_IP: { id: "203.0.113.7" }, DST_IP: { ip: "192.0.2.4" } } });
    expect(threat).toMatchObject({ id: "1", at: "2023-11-14T22:13:20.000Z", kind: "ids", severity: "warning", message: "Threat from 203.0.113.7", source: "203.0.113.7", destination: "192.0.2.4", action: "blocked" });
    expect(logEvent({ event: "NETWORK_WAN_FAILED", category: "INTERNET_AND_WAN", severity: "VERY_HIGH", timestamp: 1 })).toMatchObject({ id: "1-NETWORK_WAN_FAILED", kind: "wan", severity: "critical", message: "Network WAN failed", action: "info" });
    expect(logEvent({ key: "DEVICE_UNREACHABLE", category: "UNIFI_DEVICES", timestamp: 1, parameters: { DEVICE: { name: "Switch" } } })).toMatchObject({ kind: "system", source: "Switch" });
  });
  it("finds the rule name, but doesn't sort by device names", () => {
    const at = { key: "THREAT_DETECTED_KNOWN_SOURCE_CLIENT", category: "SECURITY", severity: "VERY_HIGH", timestamp: 1 };
    expect(logEvent({ ...at, parameters: { SRC_CLIENT: { name: "nas" }, X: { name: "ET P2P BitTorrent DHT ping request" } } })).toMatchObject({ category: "p2p", message: "ET P2P BitTorrent DHT ping request", source: "nas" });
    const unknown = logEvent({ ...at, parameters: { SRC_CLIENT: { name: "port scanner" } } });
    expect(unknown).toMatchObject({ category: "other", message: "Threat detected", action: "detected" });
    expect(unknown.details).toContain("parameters.SRC_CLIENT.name: port scanner");
  });
  it("takes threat names from the closest matching traffic flow", () => {
    const at = 1_700_000_000_000, log = (ip: string) => logEvent({ id: ip, key: "THREAT_DETECTED_KNOWN_SOURCE_CLIENT", category: "SECURITY", severity: "VERY_HIGH", timestamp: at, message_raw: "A network intrusion attempt from {SRC_CLIENT} to {DST_IP} has been detected.", parameters: { SRC_CLIENT: { id: "aa:bb", name: "nas a:bb" }, DST_IP: { id: ip, name: ip } } });
    const flow = (ip: string, time: number, signature: string) => ({ time, source: { ip: "192.168.1.9" }, destination: { ip }, ips: { signature, category_name: "x" } });
    const flows = [flow("203.0.113.1", at + 300_000, "ET SCAN Nmap"), flow("203.0.113.1", at + 1000, "ET P2P BitTorrent DHT"), flow("203.0.113.2", at + 3_600_000, "ET MALWARE Old")];
    const [near, late, none] = nameThreats(["203.0.113.1", "203.0.113.2", "203.0.113.3"].map(log), flows);
    expect(near).toMatchObject({ category: "p2p", message: "ET P2P BitTorrent DHT", details: undefined });
    expect([late.category, none.category]).toEqual(["other", "other"]);
    expect(late.details?.join()).toContain("No matching traffic flow among 3");
    expect(none.details?.join()).not.toContain("No matching");
  });
  it("shows a device by its name in the client list", () => {
    const names = new Map([["aa:bb", "nas"], ["192.168.1.9", "nas"]]), e = { key: "THREAT_DETECTED_V3", timestamp: 1 };
    expect([{ SRC_CLIENT: { id: "aa:bb", name: "nas a:bb" } }, { SRC_IP: { id: "192.168.1.9", name: "192.168.1.9" } }].map((parameters) => logEvent({ ...e, parameters }, names).source)).toEqual(["nas", "nas"]);
  });
  it("sorts threats", () => {
    expect(["ET MALWARE Win32 Checkin", "ET EXPLOIT Log4j", "ET SCAN Nmap", "ET DROP Dshield Block Listed", "ET TOR Known Tor Exit", "ET INFO Observed DNS Query", "A Network Trojan was detected", "potential-corporate torrent", "monitor", ""].map((x) => categorize(x)))
      .toEqual(["malware", "exploit", "scan", "reputation", "anonymizer", "policy", "malware", "p2p", "other", "other"]);
  });
  it("groups repeats by device and direction", () => {
    const ev = (source: string, destination: string, severity: "warning" | "critical" = "warning") => ({ id: source + destination, at: "2026-01-01T00:00:00.000Z", kind: "ids" as const, severity, message: "m", source, destination, action: "detected" as const, category: "p2p" as const });
    const g = groupThreats([ev("nas", "203.0.113.1"), ev("nas", "203.0.113.2", "critical"), ev("nas", "203.0.113.2"), ev("203.0.113.9", "192.168.1.5"), ev("203.0.113.9", "198.51.100.1")]);
    expect(g.map((x) => [x.device, x.outgoing, x.count, x.others.length, x.severity])).toEqual([["nas", true, 3, 2, "critical"], ["192.168.1.5", false, 1, 1, "warning"], ["", false, 1, 1, "warning"]]);
  });
  it("says what to do, and keeps the code", () => {
    expect(explainError("unifi", { code: "DEPTH_ZERO_SELF_SIGNED_CERT" })).toMatch(/turn off "Verify the TLS certificate".*DEPTH_ZERO/);
    expect(explainError("unifi", { status: 401, path: "/x" })).toMatch(/Site Manager.*HTTP 401 from \/x/);
    expect(explainError("proxmox", { status: 401, path: "/x" })).toMatch(/Token ID/);
    expect(explainError("docker", { code: "ECONNREFUSED" })).toMatch(/address and port/);
    expect(explainError("docker", { code: "TIMEOUT" })).toMatch(/No answer/);
    expect(explainError("docker", { code: "SOMETHING_NEW" })).toMatch(/SOMETHING_NEW/);
  });
});

describe("version", () => {
  it("has a changelog entry on top for the current version, and a matching lockfile", () => {
    const [latest] = changelog(), lock = JSON.parse(fs.readFileSync("package-lock.json", "utf8"));
    expect(latest.version).toBe(VERSION);
    expect(latest.changes.length).toBeGreaterThan(0);
    expect([lock.version, lock.packages[""].version]).toEqual([VERSION, VERSION]);
  });
  it("reads headings and their lines", () => {
    expect(parseChangelog("# Title\r\n- stray\r\n## 1.2.3 - 2026-01-31\r\n\r\n- One\r\n- Two\r\n")).toEqual([{ version: "1.2.3", date: "2026-01-31", changes: ["One", "Two"] }]);
  });
});

describe("proxmox answers", () => {
  it("reads each guest's result from a shared backup log", () => {
    expect(backupResults(["INFO: Starting Backup of VM 101 (lxc)", "INFO: Finished Backup of VM 101 (00:00:12)", "ERROR: Backup of VM 102 failed - job failed", "INFO: Backup job finished with errors"]))
      .toEqual([{ vmid: 101, ok: true }, { vmid: 102, ok: false }]);
  });
  it("counts each disk of a VM once", () => {
    const f = (name: string, mountpoint: string, type: string, used: number, total: number) => ({ name, mountpoint, type, "used-bytes": used, "total-bytes": total });
    expect(filesystems([f("sda1", "/var/lib/x", "ext4", 5, 10), f("sda1", "/", "ext4", 5, 10), f("loop0", "/snap", "squashfs", 9, 9), { name: "sdb", mountpoint: "/x", type: "ext4" }])).toEqual([{ mount: "/", used: 5, total: 10 }]);
    expect(filesystems(undefined)).toEqual([]);
  });
  it("knows when a guest agent is on, and splits tags", () => {
    expect(["1", "enabled=1,fstrim_cloned_disks=1", 1, "0", "enabled=0", undefined].map((agent) => hasAgent({ agent }))).toEqual([true, true, true, false, false, false]);
    expect([splitTags("a;b"), splitTags(undefined)]).toEqual([["a", "b"], []]);
  });
  it("keeps only the asked period, and skips gaps", () => {
    expect(historyPoints([{ time: 1, cpu: 1 }, { time: 10 }, { time: 10, cpu: 0.5, memused: 1, memtotal: 2, netin: 1 }], 5000)).toEqual([{ t: 10_000, cpu: 50, mem: 50, netIn: 8, netOut: null, diskRead: null, diskWrite: null }]);
  });
});

describe("proxmox map", () => {
  it("reads network cards and storages from a guest's config", () => {
    expect(guestHardware({ net0: "virtio=BC:24:11:00:00:01,bridge=vmbr0,tag=20", scsi0: "fast:vm-1-disk-0,size=8G", scsi1: "fast:vm-1-disk-1", ide2: "local:iso/x.iso,media=cdrom", description: "secret" }))
      .toEqual({ mac: "bc:24:11:00:00:01", bridge: "vmbr0", vlan: 20, ip: "", disks: ["fast"] });
    expect(guestHardware({ net0: "name=eth0,bridge=vmbr1,hwaddr=BC:24:11:00:00:02,ip=192.0.2.9/24,type=veth", rootfs: "local-lvm:vm-2-disk-0", mp0: "/mnt/data,mp=/data" }))
      .toEqual({ mac: "bc:24:11:00:00:02", bridge: "vmbr1", vlan: null, ip: "192.0.2.9", disks: ["local-lvm"] });
    expect(guestHardware({ net0: "name=eth0,bridge=vmbr0,ip=dhcp" }).ip).toBe("");
  });
  it("turns counters into rates and survives a reboot", () => {
    expect(rate("t", 1000, 0)).toBe(0);
    expect(rate("t", 16_000, 15_000)).toBe(1000);
    expect(rate("t", 50, 30_000)).toBe(0);
    expect(rate("t", 1550, 45_000)).toBe(100);
  });
  it("joins UniFi clients, Proxmox and Docker without changing what was collected", () => {
    const s = new DemoLab().snapshot(), node = s.nodes[0], guest = s.guests[0], pc = s.clients.find((c) => c.wired)!, other = s.clients.find((c) => c.wired && c !== pc)!;
    const plug = s.cables.find((c) => c.b.device === `c-${pc.name}`)!;
    for (const [c, mac] of [[pc, pc.mac], [other, guest.mac]] as const) { const d = s.devices.find((x) => x.id === `c-${c.name}`)!, cable = s.cables.find((x) => x.b.device === d.id)!; c.mac = mac; d.id = cable.b.device = `c-${mac}`; }
    node.ip = pc.ip; guest.ip = ""; s.dockerHosts[0].guestId = null; s.dockerHosts[0].address = `http://${other.ip}:2375`;
    s.devices.find((d) => d.id === node.id)!.ports.push({ ...plug, id: "nic0", name: "nic0" } as never);
    const before = JSON.stringify(s), out = linkSystems(s), dev = (id: string) => out.devices.find((d) => d.id === id)!;
    expect(JSON.stringify(s)).toBe(before);
    expect(out.guests[0].ip).toBe(other.ip);
    expect(out.dockerHosts[0].guestId).toBe(guest.id);
    expect([dev(`c-${pc.mac}`).sameAs, dev(`c-${guest.mac}`).sameAs]).toEqual([node.id, guest.id]);
    expect(dev(node.id).parentId).toBe(plug.a.device);
    expect(out.cables.some((c) => c.b.device === node.id && c.b.port === "nic0" && c.a.port === plug.a.port)).toBe(true);
  });
  it("guesses what machines are for", () => {
    expect(["cloudflared", "Jellyfin", "seerr", "HOMEASSIST", "office-win4", "docker2", "pihole", "darwin", "patchmon", "teamspeak-server"].map(roleOf)).toEqual(["entry", "media", "media", "home", "desktop", "docker", "network", "other", "monitor", "games"]);
  });
  it("finds problems, relations and matches", () => {
    const s = { ...new DemoLab().snapshot(), openAlerts: [], services: [{ id: "x", name: "NAS", status: "down", detail: "timeout" }] } as unknown as Live;
    const p = problems(s);
    expect(p.get("pve2")).toContain("ZFS tank: DEGRADED");
    expect([p.get("g201"), p.get("k-immich"), p.get("ck:x")]).toEqual([expect.arrayContaining(["Last backup failed"]), ["Unhealthy"], ["Down: timeout"]]);
    expect([...relations(s)("g100")].sort()).toEqual(["br:vmbr0", "dvm", "g100", "pve1", "st:pve1:local-zfs", "st:pve1:tank"]);
    expect([...matches({ ...s, services: [] }, "8096")]).toEqual(["k-jellyfin"]);
  });
  it("works out subnets and lines", () => {
    expect([subnetOf("192.168.1.71/24"), subnetOf("192.0.2.200/26"), subnetOf("fd00::1/64")]).toEqual(["192.168.1.0/24", "192.0.2.192/26", "fd00::1/64"]);
    const t = trunk({ x: 100, y: 0, w: 100, h: 20 }, [{ id: "a", rect: { x: 0, y: 100, w: 100, h: 50 } }, { id: "b", rect: { x: 200, y: 104, w: 100, h: 50 } }, { id: "c", rect: { x: 100, y: 300, w: 100, h: 50 } }], 5);
    expect(t.drops.map((d) => [d.id, d.x, d.y1, d.y2])).toEqual([["a", 50, 36, 100], ["b", 250, 36, 104], ["c", 150, 278, 300]]);
    expect(t.bus).toContain("M5 36V278");
    expect(curve({ x: 0, y: 0, w: 10, h: 10 }, { x: 0, y: 50, w: 10, h: 10 }).d).toBe("M5 10C5 30,5 30,5 50");
  });
});

describe("demo lab", () => {
  const lab = new DemoLab(), first = lab.snapshot();
  it("only has cables between ports that exist and are drawn", () => {
    for (const c of first.cables) for (const e of [c.a, c.b]) {
      const d = first.devices.find((x) => x.id === e.device)!;
      expect(d.ports.some((p) => p.id === e.port), c.id).toBe(true);
      expect(geometry(d).ports[e.port], `${c.id} ${e.port}`).toBeDefined();
    }
  });
  it("has unique MAC and IP addresses", () => {
    expect(new Set(first.clients.map((c) => c.mac)).size).toBe(first.clients.length);
    expect(new Set(first.clients.map((c) => c.ip)).size).toBe(first.clients.length);
  });
  it("lays devices out without overlap", () => {
    const pos = hierarchy(first.devices), boxes = first.devices.map((d) => ({ id: d.id, ...pos.get(d.id)!, ...{ w: geometry(d).w, h: geometry(d).h } }));
    expect(pos.size).toBe(first.devices.length);
    for (const a of boxes) for (const b of boxes) if (a.id < b.id) {
      expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h, `${a.id} overlaps ${b.id}`).toBe(false);
    }
  });
  it("takes everything behind a disabled port offline", () => {
    lab.perform("set_port_enabled", { deviceId: "core", port: "p24", enabled: false });
    const s = lab.snapshot(), up = (id: string) => s.devices.find((d) => d.id === id)!.online;
    expect([up("lite"), up("ap3"), up("c-thermostat"), up("ap1")]).toEqual([false, false, false, true]);
    lab.perform("set_port_enabled", { deviceId: "core", port: "p24", enabled: true });
    expect(lab.snapshot().devices.every((d) => d.online || ["g200", "g203"].includes(d.id))).toBe(true);
  });
});
