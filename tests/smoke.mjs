// End-to-end check of a production build. Uses a throwaway database and a
// random password, and never touches ./data.  Run: npm run build && npm run test:smoke
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "homelab-smoke-"));
const port = await new Promise((ok) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const base = `http://127.0.0.1:${port}`, password = crypto.randomBytes(18).toString("base64url");
const env = { ...process.env, DATA_DIR: dir, DATABASE_URL: "", HOST: "127.0.0.1", PORT: String(port), TRUST_PROXY: "false", APP_URL: "", HOMELAB_SETUP_TOKEN: "", HOMELAB_ENCRYPTION_KEY: "", NEXT_TELEMETRY_DISABLED: "1" };

execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { env, stdio: "pipe" });
const server = spawn(process.execPath, ["server.mjs"], { env, stdio: ["ignore", "pipe", "pipe"] });
let log = "";
server.stdout.on("data", (d) => (log += d));
server.stderr.on("data", (d) => (log += d));

class Session {
  cookie = "";
  async call(method, url, body, headers = {}) {
    const res = await fetch(base + url, { method, redirect: "manual", headers: { ...(this.cookie ? { cookie: this.cookie } : {}), ...(body ? { "content-type": "application/json" } : {}), origin: base, ...headers }, body: body && JSON.stringify(body) });
    const set = res.headers.getSetCookie().find((c) => c.startsWith("homelab_session="));
    if (set) { this.cookie = set.split(";")[0]; this.setCookie = set; }
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, body: json, headers: res.headers };
  }
}
async function step(name, fn) {
  try { await fn(); console.log(`ok    ${name}`); }
  catch (e) { console.error(`FAIL  ${name}\n${e.stack}`); process.exitCode = 1; }
}
const admin = new Session(), viewer = new Session(), nobody = new Session();
const snap = async () => (await admin.call("GET", "/api/snapshot")).body;
const act = (action, args, who = admin) => who.call("POST", "/api/actions", { action, args });
const b32 = (s) => { let bits = ""; for (const c of s) bits += "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0"); return Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2))); };
const totp = (secret, offset = 0) => { const m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + offset)); const h = crypto.createHmac("sha1", b32(secret)).update(m).digest(), o = h[19] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, "0"); };

try {
  for (let i = 0; ; i++) { if (i > 100) throw new Error(`Server didn't start\n${log}`); if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) break; await new Promise((r) => setTimeout(r, 200)); }

  await step("everything is closed before sign-in", async () => {
    for (const u of ["/api/snapshot", "/api/settings", "/api/users", "/api/audit", "/api/memory", "/api/alerts", "/api/tokens"]) assert.equal((await nobody.call("GET", u)).status, 401, u);
    const r = await nobody.call("GET", "/");
    assert.equal(r.status, 307);
    assert.match(r.headers.get("location"), /\/login$/);
    assert.match(r.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  });
  await step("first-run setup works once, and rejects weak passwords", async () => {
    assert.equal((await admin.call("POST", "/api/auth/setup", { username: "admin", password: "short" })).status, 400);
    assert.equal((await admin.call("POST", "/api/auth/setup", { username: "admin", password })).status, 200);
    assert.match(admin.setCookie, /HttpOnly/i);
    assert.match(admin.setCookie, /SameSite=lax/i);
    assert.equal((await nobody.call("POST", "/api/auth/setup", { username: "evil", password })).status, 409);
  });
  await step("cross-site writes are blocked", async () => {
    assert.equal((await admin.call("POST", "/api/actions", { action: "sync" }, { origin: "https://evil.example" })).status, 403);
    assert.equal((await admin.call("POST", "/api/actions", { action: "sync" }, { origin: "https://evil.example", "x-forwarded-host": "evil.example" })).status, 403);
  });
  await step("every page renders", async () => {
    for (const p of ["/", "/topology", "/topology?kiosk=1", "/clients", "/security", "/traffic", "/proxmox", "/docker", "/updates", "/memory", "/account", "/settings"]) assert.equal((await admin.call("GET", p)).status, 200, p);
  });
  await step("demo snapshot, metrics and alerts", async () => {
    const s = await snap();
    assert.equal(s.source, "demo");
    assert.ok(s.devices.length > 30 && s.cables.length > 30 && s.clients.length > 10);
    assert.ok(s.openAlerts.some((a) => a.event === "new_device" && a.title.includes("unknown-esp32")));
    for (const r of ["1h", "1d", "1w", "1m"]) { const m = (await admin.call("GET", `/api/metrics?range=${r}`)).body; assert.ok(m.length >= 118 && m[0].down.min <= m[0].down.avg, r); }
    assert.equal((await admin.call("GET", "/api/metrics?range=9y")).status, 400);
  });
  await step("roles are enforced", async () => {
    assert.equal((await admin.call("POST", "/api/users", { username: "guest", password, role: "viewer" })).status, 200);
    assert.equal((await viewer.call("POST", "/api/auth/login", { username: "guest", password })).status, 200);
    assert.equal((await viewer.call("GET", "/api/snapshot")).status, 200);
    assert.equal((await act("sync", {}, viewer)).status, 403);
    for (const u of ["/api/settings", "/api/users", "/api/audit", "/api/tokens", "/api/integrations"]) assert.equal((await viewer.call("GET", u)).status, 403, u);
    // The page may already be streaming, so the redirect can arrive inside a 200. No settings may come with it.
    const page = await viewer.call("GET", "/settings");
    assert.ok(page.status === 307 || (page.body.includes("NEXT_REDIRECT") && !page.body.includes("SettingsView")), "viewer is sent away from /settings");
    assert.ok((await admin.call("GET", "/settings")).body.includes("SettingsView"), "the check above looks for the right name");
    const about = (await admin.call("GET", "/api/settings")).body;
    assert.equal(about.version, JSON.parse(fs.readFileSync("package.json", "utf8")).version);
    assert.equal(about.changelog[0].version, about.version);
    const me = (await admin.call("GET", "/api/users")).body.find((u) => u.username === "admin");
    assert.equal(me.passwordHash, undefined);
    assert.equal((await admin.call("PUT", "/api/users", { id: me.id, role: "viewer" })).status, 409);
  });
  await step("actions change the lab and are audited", async () => {
    const mac = (await snap()).clients.find((c) => c.name === "unknown-esp32").mac;
    assert.equal((await act("block_client", { mac, blocked: true })).status, 200);
    assert.equal((await snap()).clients.find((c) => c.mac === mac).blocked, true);
    assert.equal((await act("block_client", { mac: "nope", blocked: true })).status, 400);
    assert.equal((await act("cycle_poe", { deviceId: "core", port: "p17" })).status, 200);
    assert.ok((await admin.call("GET", "/api/audit?q=block_client")).body.length >= 1);
  });
  await step("topology positions, labels, cables and images are saved", async () => {
    await admin.call("PUT", "/api/topology/positions", { positions: [{ deviceId: "nas", x: 12, y: 34 }] });
    assert.deepEqual((await admin.call("GET", "/api/topology/positions")).body, [{ deviceId: "nas", x: 12, y: 34 }]);
    await admin.call("PUT", "/api/topology/ports", { deviceId: "core", port: "p3", label: "Desk" });
    const cable = { aDevice: "core", aPort: "p10", bDevice: "gw", bPort: "p2", media: "copper", patchPort: 20, note: "spare" };
    assert.equal((await admin.call("POST", "/api/topology/cables", cable)).status, 200);
    assert.equal((await admin.call("POST", "/api/topology/cables", { ...cable, bPort: "p99" })).status, 404);
    const s = await snap();
    assert.equal(s.devices.find((d) => d.id === "core").ports.find((p) => p.id === "p3").label, "Desk");
    assert.ok(s.cables.some((c) => c.manual && c.note === "spare"));
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    assert.equal((await admin.call("PUT", "/api/topology/image", { deviceId: "nas", data: png })).status, 200);
    assert.equal((await admin.call("GET", "/api/topology/image?device=nas")).headers.get("content-type"), "image/png");
    assert.equal((await admin.call("PUT", "/api/topology/image", { deviceId: "nas", data: Buffer.from("<svg onload=alert(1)>").toString("base64") })).status, 400);
  });
  await step("memory search finds notes, including after edits", async () => {
    await admin.call("POST", "/api/memory", { content: "The basement freezer sensor is on VLAN 40", tags: ["iot"], pinned: false });
    const [m] = (await admin.call("GET", "/api/memory?q=freezer")).body;
    assert.match(m.content, /freezer/);
    await admin.call("PUT", "/api/memory", { id: m.id, content: "The attic fan is on VLAN 40", tags: [], pinned: true });
    assert.equal((await admin.call("GET", "/api/memory?q=freezer")).body.length, 0);
    assert.equal((await admin.call("GET", "/api/memory?q=attic")).body.length, 1);
    assert.equal((await admin.call("GET", `/api/memory?q=${encodeURIComponent('" OR * NEAR(')}`)).status, 200);
  });
  await step("chat answers, and writes wait for approval", async () => {
    const r = (await admin.call("POST", "/api/chat", { conversationId: null, message: "Which port is pve-01 plugged into?" })).body;
    assert.match(r.text, /SFP\+ 3/);
    const w = (await admin.call("POST", "/api/chat", { conversationId: r.conversationId, message: "restart jellyfin" })).body;
    assert.equal(w.actions.length, 1);
    const state = async () => (await snap()).containers.find((c) => c.name === "jellyfin").status;
    assert.equal(await state(), "running");
    assert.equal((await viewer.call("POST", "/api/chat/actions", { id: w.actions[0].id, approve: true })).status, 403);
    assert.equal((await admin.call("POST", "/api/chat/actions", { id: w.actions[0].id, approve: true })).body.status, "done");
    assert.equal(await state(), "restarting");
    assert.equal((await admin.call("POST", "/api/chat/actions", { id: w.actions[0].id, approve: true })).status, 409);
    const v = (await viewer.call("POST", "/api/chat", { conversationId: null, message: "restart grafana" })).body;
    assert.equal(v.actions.length, 0);
  });
  await step("Chat Completions providers run the tool loop, and keys aren't sent to a new address", async () => {
    const seen = [];
    const fake = http.createServer((q, res) => {
      let b = ""; q.on("data", (d) => (b += d)); q.on("end", () => {
        const body = JSON.parse(b); seen.push({ auth: q.headers.authorization, body });
        const last = body.messages.at(-1);
        const message = last.role === "tool" ? { role: "assistant", content: `tool said ${last.content.length > 50}` } : { role: "assistant", content: null, tool_calls: [{ id: "1", type: "function", function: { name: "check_pending_updates", arguments: "{}" } }, { id: "2", type: "function", function: { name: "restart_vm_or_lxc", arguments: '{"guest":"postgres"}' } }] };
        res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ choices: [{ message }] }));
      });
    });
    await new Promise((ok) => fake.listen(0, "127.0.0.1", ok));
    const url = `http://127.0.0.1:${fake.address().port}/v1`;
    assert.equal((await admin.call("PUT", "/api/settings", { ai: { provider: "ollama", model: "test", baseUrl: url, apiKey: "sk-secret-value" } })).status, 200);
    const r = (await admin.call("POST", "/api/chat", { conversationId: null, message: "hello" })).body;
    assert.match(r.text, /tool said true/);
    assert.equal(r.actions.length, 1);
    assert.equal(seen[0].auth, "Bearer sk-secret-value");
    assert.ok(!JSON.stringify((await admin.call("GET", "/api/settings")).body).includes("sk-secret-value"));
    await admin.call("PUT", "/api/settings", { ai: { provider: "ollama", model: "test", baseUrl: `${url}/` } });
    assert.equal((await admin.call("GET", "/api/settings")).body.ai.hasKey, false);
    await admin.call("PUT", "/api/settings", { ai: { provider: "none", model: "", baseUrl: "" } });
    fake.close();
    for (const f of fs.readdirSync(dir)) if (f.startsWith("homelab.db")) assert.ok(!fs.readFileSync(path.join(dir, f)).includes("sk-secret-value"), `${f} holds a plain-text key`);
  });

  const mcp = async (token) => { const c = new Client({ name: "smoke", version: "1" }); await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/api/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } })); return c; };
  const newToken = async (t) => (await admin.call("POST", "/api/tokens", { name: "t", canWrite: false, ipAllowlist: "", ...t })).body.token;
  await step("MCP: tokens, read-only by default, write needs both switches", async () => {
    assert.equal((await nobody.call("POST", "/api/mcp", {})).status, 401);
    const ro = await newToken({}), rw = await newToken({ canWrite: true });
    const a = await mcp(ro), names = (await a.listTools()).tools.map((t) => t.name);
    for (const n of ["get_network_topology", "get_switch_port_map", "list_clients", "get_client_traffic_and_sites", "list_intrusions_and_alerts", "list_proxmox_nodes_vms", "list_docker_containers", "get_container_logs", "check_pending_updates", "search_memory"]) assert.ok(names.includes(n), n);
    assert.ok(!names.includes("block_client") && !names.includes("save_memory"));
    for (const [name, args] of [["get_network_topology", {}], ["get_switch_port_map", { switch: "Core Switch" }], ["get_client_traffic_and_sites", { client: "work-laptop" }], ["get_container_logs", { container: "grafana" }], ["search_memory", { query: "proxmox" }]]) {
      const r = await a.callTool({ name, arguments: args });
      assert.ok(!r.isError && r.content[0].text.length > 20, `${name}: ${r.content[0].text}`);
    }
    assert.equal((await a.callTool({ name: "get_container_logs", arguments: { container: "nope" } })).isError, true);
    assert.ok(!(await (await mcp(rw)).listTools()).tools.some((t) => t.name === "restart_vm_or_lxc"));
    await admin.call("PUT", "/api/settings", { mcpTools: { restart_vm_or_lxc: { exposed: true, execute: true }, list_clients: { exposed: false, execute: false } } });
    assert.ok(!(await (await mcp(ro)).listTools()).tools.some((t) => t.name === "restart_vm_or_lxc" || t.name === "list_clients"));
    const r = await (await mcp(rw)).callTool({ name: "restart_vm_or_lxc", arguments: { guest: "postgres" } });
    assert.match(r.content[0].text, /reboot requested/);
    assert.ok((await admin.call("GET", "/api/audit?q=mcp:t")).body.length >= 1);
  });
  await step("MCP: IP allowlist can't be bypassed with X-Forwarded-For, and revoking works", async () => {
    const t = await newToken({ ipAllowlist: "10.9.9.0/24" }), init = { jsonrpc: "2.0", id: 1, method: "tools/list" }, h = { authorization: `Bearer ${t}`, accept: "application/json, text/event-stream" };
    assert.equal((await nobody.call("POST", "/api/mcp", init, h)).status, 403);
    assert.equal((await nobody.call("POST", "/api/mcp", init, { ...h, "x-forwarded-for": "10.9.9.9", "x-homelab-ip": "10.9.9.9" })).status, 403);
    const ok = await newToken({ name: "gone", ipAllowlist: "127.0.0.1" });
    await mcp(ok);
    await admin.call("DELETE", `/api/tokens?id=${(await admin.call("GET", "/api/tokens")).body.find((x) => x.name === "gone").id}`);
    await assert.rejects(mcp(ok));
  });
  await step("webhook channel sends a test, and service checks run", async () => {
    let got; const hook = http.createServer((q, res) => { let b = ""; q.on("data", (d) => (b += d)); q.on("end", () => { got = { auth: q.headers.authorization, body: JSON.parse(b) }; res.end("ok"); }); });
    await new Promise((ok) => hook.listen(0, "127.0.0.1", ok));
    const url = `http://127.0.0.1:${hook.address().port}/`;
    await admin.call("POST", "/api/channels", { type: "webhook", name: "hook", config: { format: "discord", url }, secret: "tok", minSeverity: "info", enabled: true });
    const [c] = (await admin.call("GET", "/api/channels")).body;
    assert.equal(c.hasSecret, true);
    assert.equal((await admin.call("PUT", "/api/channels", { id: c.id })).status, 200);
    assert.equal(got.auth, "Bearer tok");
    assert.match(got.body.content, /HomeLab test/);
    for (const s of [{ name: "web", kind: "http", target: base }, { name: "tcp", kind: "tcp", target: `127.0.0.1:${port}` }, { name: "ping", kind: "ping", target: "127.0.0.1" }]) assert.equal((await admin.call("POST", "/api/services", s)).status, 200);
    assert.equal((await admin.call("POST", "/api/services", { name: "x", kind: "ping", target: "-f 1.1.1.1" })).status, 400);
    const services = (await snap()).services;
    assert.deepEqual(services.map((s) => `${s.name} ${s.status}`), ["ping up", "tcp up", "web up"]);
    hook.close();
  });
  await step("two-factor sign-in, with replay blocked", async () => {
    const { secret } = (await viewer.call("POST", "/api/account/totp", { op: "begin", password })).body;
    assert.equal((await viewer.call("POST", "/api/account/totp", { op: "confirm", code: totp(secret, -1) })).status, 200);
    const s = new Session(), login = (code) => s.call("POST", "/api/auth/login", { username: "guest", password, code });
    assert.equal((await login("")).body.totpRequired, true);
    const code = totp(secret);
    assert.equal((await login(code)).status, 200);
    assert.equal((await login(code)).status, 401);
  });
  await step("live mode reads a UniFi, Proxmox, Docker and AdGuard API", async () => {
    // Small stand-ins for the real APIs: they prove parsing and merging, not compatibility with every firmware.
    const posts = [];
    const json = {
      "/proxy/network/api/s/default/stat/device": { data: [
        { type: "udm", mac: "aa:00:00:00:00:01", name: "GW", model: "UDMPRO", ip: "203.0.113.2", lan_ip: "10.0.0.1", state: 1, uptime: 500, wan1: { port_idx: 9 }, port_table: [{ port_idx: 1, up: true, speed: 1000, media: "GE" }, { port_idx: 9, up: true, speed: 1000, media: "GE" }] },
        { type: "usw", mac: "aa:00:00:00:00:02", name: "SW", model: "US8P60", ip: "10.0.0.2", state: 1, upgradable: true, version: "1", upgrade_to_firmware: "2", uplink: { uplink_mac: "aa:00:00:00:00:01", uplink_remote_port: 1, port_idx: 8 }, port_table: [{ port_idx: 5, up: true, speed: 1000, media: "GE", port_poe: true, poe_power: "4.5" }, { port_idx: 8, up: true, speed: 1000, media: "GE" }] }] },
      "/proxy/network/api/s/default/stat/sta": { data: [{ mac: "aa:00:00:00:00:09", hostname: "pc", ip: "10.0.0.50", is_wired: true, sw_mac: "aa:00:00:00:00:02", sw_port: 5, last_seen: 1 }] },
      "/proxy/network/api/s/default/stat/health": { data: [{ subsystem: "wan", wan_ip: "203.0.113.2", isp_name: "ISP" }, { subsystem: "www", status: "ok", latency: 9, "rx_bytes-r": 1000 }] },
      "/proxy/network/api/s/default/rest/networkconf": { data: [{ _id: "1", name: "LAN", purpose: "corporate", ip_subnet: "10.0.0.1/24" }] },
      "/proxy/network/api/s/default/stat/alarm": { data: [{ _id: "a1", key: "EVT_SW_Lost_Contact", time: Date.now(), msg: "SW was disconnected" }] },
      "/api2/json/cluster/resources": { data: [{ type: "node", node: "pve", status: "online", cpu: 0.5, maxcpu: 4, mem: 1, maxmem: 2, disk: 3, maxdisk: 9 }, { type: "qemu", vmid: 100, name: "vm1", node: "pve", status: "running", maxmem: 1, tags: "prod;web" }, { type: "storage", storage: "nfs", node: "pve", shared: 1, disk: 1, maxdisk: 2 }] },
      "/api2/json/cluster/status": { data: [{ type: "cluster", name: "lab" }, { type: "node", name: "pve", ip: "10.0.0.50" }] }, "/api2/json/nodes/pve/network": { data: [{ iface: "vmbr0", type: "bridge", cidr: "10.0.0.50/24", gateway: "10.0.0.1" }] },
      "/api2/json/nodes/pve/disks/list": { data: [{ type: "nvme", health: "PASSED" }] }, "/api2/json/nodes/pve/qemu/100/config": { data: { net0: "virtio=AA:00:00:00:00:77,bridge=vmbr0", agent: "1", scsi0: "nfs:100/vm.qcow2,size=8G", description: "private note" } },
      "/api2/json/nodes/pve/tasks": { data: [{ upid: "UPID:pve:1", id: "", type: "vzdump", status: "job errors", endtime: 1700000000 }] },
      "/api2/json/nodes/pve/tasks/UPID%3Apve%3A1/log": { data: [{ n: 1, t: "INFO: Finished Backup of VM 100 (00:00:09)" }, { n: 2, t: "ERROR: Backup of VM 101 failed - no space" }] },
      "/api2/json/nodes/pve/qemu/100/agent/get-fsinfo": { data: { result: [{ name: "sda1", mountpoint: "/", type: "ext4", "used-bytes": 25, "total-bytes": 100 }] } },
      "/api2/json/cluster/backup": { data: [{ id: "b1", schedule: "02:00", storage: "nfs", all: 1, comment: "private note" }] },
      "/api2/json/nodes/pve/qemu/100/rrddata": { data: [{ time: Math.floor(Date.now() / 1000) - 60, cpu: 0.25, mem: 1, maxmem: 4, netin: 10, netout: 1 }, { time: 5, cpu: 1 }] },
      "/api2/json/cluster/tasks": { data: [] }, "/api2/json/nodes/pve/status": { data: { loadavg: ["0.1"], pveversion: "pve-manager/9.0.1/x" } }, "/api2/json/nodes/pve/disks/zfs": { data: [] },
      "/api2/json/nodes/pve/apt/update": { data: [{ Package: "curl", OldVersion: "1", Version: "2", Origin: "Debian" }] },
      "/version": { Version: "28.0" }, "/containers/json": [{ Id: "abcdef1234567890", Names: ["/web"], Image: "nginx:1", State: "running", Status: "Up (healthy)", Created: 1, Ports: [{ PublicPort: 80 }] }],
      "/containers/abcdef1234567890/stats": {}, "/images/json": [{ RepoTags: ["nginx:1"], RepoDigests: ["nginx@sha256:old"] }], "/volumes": { Volumes: [] }, "/distribution/nginx:1/json": { Descriptor: { digest: "sha256:new" } },
      "/control/querylog": { data: [{ time: new Date().toISOString(), client: "10.0.0.50", question: { name: "example.org" }, reason: "NotFilteredNotFound" }] }, "/control/filtering/status": { user_rules: ["||bad.example^"] },
    };
    let log = null; // the newer UniFi event log; null = a version without it
    const fake = http.createServer((q, res) => {
      const u = q.url.split("?")[0];
      if (u.endsWith("/v2/api/site/default/system-log/all")) {
        let b = ""; q.on("data", (d) => (b += d)); q.on("end", () => {
          res.statusCode = !log ? 404 : JSON.parse(b).categories.length > 1 ? 400 : 200; // this version knows only SECURITY
          res.end(JSON.stringify({ data: log ?? [] }));
        }); return;
      }
      if (u.endsWith("/v2/api/site/default/traffic-flows")) { q.resume(); q.on("end", () => res.end(JSON.stringify({ data: (log ?? []).map((e) => ({ id: `f${e.id}`, time: e.timestamp + 500, source: { ip: "10.0.0.50" }, destination: { ip: e.parameters.DST_IP.ip }, ips: { signature: "ET P2P BitTorrent ping" } })) }))); return; }
      if (q.method === "POST") { let b = ""; q.on("data", (d) => (b += d)); q.on("end", () => { posts.push(`${u} ${b}`); res.end("{}"); }); return; }
      if (q.headers["x-api-key"] === "wrong") { res.statusCode = 401; res.end("{}"); return; }
      res.statusCode = u in json ? 200 : 404; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(json[u] ?? {}));
    });
    await new Promise((ok) => fake.listen(0, "127.0.0.1", ok));
    const url = `http://127.0.0.1:${fake.address().port}`;
    for (const [type, config] of [["unifi", { site: "default" }], ["proxmox", { tokenId: "a@pve!b" }], ["docker", {}], ["adguard", { username: "u" }]]) assert.equal((await admin.call("POST", "/api/integrations", { type, name: type, url, config, secret: "s", verifyTls: true, enabled: true })).status, 200, type);
    const moved = (await admin.call("GET", "/api/integrations")).body.find((i) => i.type === "unifi");
    assert.equal(moved.secret, undefined);
    assert.equal((await admin.call("POST", "/api/integrations", { ...moved, url: "http://127.0.0.1:1", secret: undefined, testOnly: true })).status, 400);
    assert.ok(moved.lastSyncAt && !moved.lastError, "saving in demo mode checks the connection");
    const refused = await admin.call("POST", "/api/integrations", { ...moved, secret: "wrong", testOnly: true });
    assert.equal(refused.status, 502);
    assert.match(refused.body.error, /Site Manager.*HTTP 401/);
    const { general } = (await admin.call("GET", "/api/settings")).body;
    assert.equal((await admin.call("PUT", "/api/settings", { general: { ...general, demoMode: false } })).status, 200);
    const s = await snap();
    assert.deepEqual(s.events.map((e) => `${e.kind} ${e.action}`), ["system info"]);
    assert.deepEqual(s.eventErrors, []);
    delete json["/proxy/network/api/s/default/stat/alarm"];
    assert.equal((await act("sync", {})).status, 200);
    const broken = await snap();
    assert.equal(broken.events.length, 0);
    assert.match(broken.eventErrors[0], /HTTP 404/);
    assert.equal(broken.clients.length, 1);
    const hit = (id, key, severity = "HIGH") => ({ id, key, category: "SECURITY", severity, timestamp: Date.now() - Number(id), parameters: { SRC_CLIENT: { id: "aa:00:00:00:00:09", name: "pc 00:09" }, DST_IP: { ip: `203.0.113.${id}` } } });
    log = [hit("1", "THREAT_BLOCKED_V3"), hit("2", "THREAT_DETECTED"), hit("3", "THREAT_DETECTED")];
    assert.equal((await act("sync", {})).status, 200);
    const newer = await snap();
    assert.deepEqual(newer.eventErrors, []);
    assert.deepEqual(newer.events.map((e) => `${e.kind} ${e.action}`), ["ids blocked", "ids detected", "ids detected"]);
    const threats = async () => (await snap()).openAlerts.filter((a) => a.event === "intrusion").map((a) => `${a.severity} ${a.title} ${a.body.split(",")[0]}`);
    assert.deepEqual(await threats(), ["warning File sharing: pc 2 events in the last hour"]);
    log.push(hit("4", "THREAT_DETECTED")); await act("sync", {});
    assert.deepEqual(await threats(), ["warning File sharing: pc 3 events in the last hour"], "repeats update the open alert");
    await admin.call("PUT", "/api/alerts", { id: "all" }); await act("sync", {});
    assert.deepEqual(await threats(), [], "an acknowledged threat stays quiet");
    log.push(hit("5", "THREAT_DETECTED", "VERY_HIGH")); await act("sync", {});
    assert.deepEqual(await threats(), ["critical File sharing: pc 4 events in the last hour"], "unless it gets worse");
    assert.deepEqual((await admin.call("GET", "/api/integrations")).body.map((i) => i.lastError), [null, null, null, null]);
    assert.equal(s.source, "live");
    assert.deepEqual([s.nodes[0].cluster, s.nodes[0].bridges[0].name, s.nodes[0].storage[0].shared, s.guests[0].mac, s.guests[0].disks], ["lab", "vmbr0", true, "aa:00:00:00:00:77", ["nfs"]]);
    assert.ok(!JSON.stringify(s).includes("private note"), "guest notes stay in Proxmox");
    const g = (await snap()).guests[0]; // slower details arrive a poll or two after the first
    assert.deepEqual([g.lastBackup, g.diskUsed, g.diskTotal, g.tags], [{ at: new Date(1700000000000).toISOString(), ok: true }, 25, 100, ["prod", "web"]]);
    assert.deepEqual((await snap()).backupJobs.map((j) => [j.guests, j.schedule, j.enabled]), [["All", "02:00", true]]);
    assert.ok(!JSON.stringify(await snap()).includes("private note"));
    const past = await admin.call("GET", `/api/proxmox/history?id=${g.id}&range=1h`);
    assert.deepEqual(past.body.map(({ cpu, mem, netIn }) => [cpu, mem, netIn]), [[25, 25, 80]]);
    assert.equal((await admin.call("GET", "/api/proxmox/history?id=g-x-1")).status, 404);
    const pveDev = s.devices.find((d) => d.kind === "proxmox");
    assert.equal(s.devices.find((d) => d.id === pveDev.parentId).name, "SW", "the node hangs off the switch port UniFi sees it on");
    assert.equal(s.gateway.ip, "10.0.0.1");
    assert.equal(s.clients[0].attachedLabel, "SW · Port 5");
    assert.equal(s.dns[0].clientName, "pc");
    assert.deepEqual(s.blockedDomains, ["bad.example"]);
    assert.deepEqual(s.updates.map((u) => u.category).sort(), ["docker", "os", "unifi"]);
    assert.ok(!s.openAlerts.some((a) => a.title.includes("esp32")), "demo alerts are gone");
    const sw = s.devices.find((d) => d.name === "SW");
    assert.equal((await act("cycle_poe", { deviceId: sw.id, port: "p5" })).status, 200);
    assert.equal((await act("guest_power", { id: s.guests[0].id, op: "reboot" })).status, 200);
    assert.equal((await act("container_action", { id: s.containers[0].id, op: "restart" })).status, 200);
    assert.equal((await act("block_domain", { domain: "ads.example.com", blocked: true })).status, 200);
    assert.equal((await act("set_port_enabled", { deviceId: sw.id, port: "p5", enabled: false })).status, 501);
    const all = posts.join("\n");
    for (const want of ['"cmd":"power-cycle","mac":"aa:00:00:00:00:02","port_idx":5', "/api2/json/nodes/pve/qemu/100/status/reboot", "/containers/abcdef123456/restart", "||ads.example.com^"]) assert.ok(all.includes(want), want);
    fake.closeAllConnections(); fake.close();
  });
  await step("sign-in is rate limited", async () => {
    for (let i = 0; i < 5; i++) assert.equal((await nobody.call("POST", "/api/auth/login", { username: "admin", password: "wrong" })).status, 401);
    assert.equal((await nobody.call("POST", "/api/auth/login", { username: "admin", password })).status, 429);
  });
  await step("no unexpected server errors", async () => { const bad = log.split("\n").filter((l) => /error/i.test(l)); assert.deepEqual(bad, []); });
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  if (process.exitCode) console.error(`--- server log ---\n${log.slice(-4000)}`);
  server.kill();
  await new Promise((r) => server.once("exit", r));
  fs.rmSync(dir, { recursive: true, force: true });
}
