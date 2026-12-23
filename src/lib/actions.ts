// Every change HomeLab can make to the network goes through runAction, whether
// it comes from a button, the assistant or an MCP client. It is always audited.
import { z } from "zod";
import { audit, HttpError, zMac } from "./api";
import { connections, demoLab, getSnapshot, tick } from "./collector";
import { dockerLogs, live, type Conn } from "./integrations";
import { getSetting } from "./settings";

const id = z.string().min(1).max(200);
const portRef = { deviceId: id, port: z.string().min(1).max(40) };
const domain = z.string().trim().toLowerCase().max(253).regex(/^(?=.{1,253}$)([a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/, "Enter a domain like example.com");

export const ACTIONS = {
  block_client: z.object({ mac: zMac, blocked: z.boolean() }),
  block_domain: z.object({ domain, blocked: z.boolean() }),
  cycle_poe: z.object(portRef),
  set_port_enabled: z.object({ ...portRef, enabled: z.boolean() }),
  lock_port_mac: z.object({ ...portRef, locked: z.boolean() }),
  guest_power: z.object({ id, op: z.enum(["start", "stop", "reboot"]) }),
  container_action: z.object({ id, op: z.enum(["start", "stop", "restart", "update"]) }),
  run_update: z.object({ id }),
  speed_test: z.object({}),
  scan_network: z.object({}),
  sync: z.object({}),
};
export type ActionName = keyof typeof ACTIONS;
export type ActionArgs<A extends ActionName> = z.infer<(typeof ACTIONS)[A]>;

export interface Actor { name: string; source: "ui" | "chat" | "mcp"; ip?: string }

export async function runAction(name: ActionName, raw: unknown, actor: Actor): Promise<string> {
  const args = ACTIONS[name].parse(raw);
  const target = Object.values(args).map(String).join(" ");
  try {
    const demo = (await getSetting("general")).demoMode;
    const message = demo ? `${demoLab().perform(name, args as never)} (demo)` : await performLive(name, args as Record<string, never>);
    await audit({ actor: actor.name, source: actor.source, ip: actor.ip, action: name, target, detail: message });
    await tick();
    return message;
  } catch (e) {
    await audit({ actor: actor.name, source: actor.source, ip: actor.ip, action: name, target, detail: (e as Error).message, ok: false });
    throw e instanceof HttpError ? e : new HttpError(502, (e as Error).message);
  }
}

async function one(type: string, connId?: string): Promise<Conn> {
  const [c] = await connections({ type, ...(connId ? { id: connId } : {}) });
  if (!c) throw new HttpError(409, `No ${type} integration is connected`);
  return c;
}

/** Finds an item by id in the current snapshot, so callers can't reach anything we didn't discover. */
const found = <T>(v: T | undefined, what: string): T => { if (!v) throw new HttpError(404, `${what} not found`); return v; };

/** "k-<connection>-<docker id>" */
function dockerRef(containerId: string) {
  const [, connId, short] = containerId.split("-");
  return { connId, short };
}

async function performLive(name: ActionName, a: Record<string, never>): Promise<string> {
  const s = await getSnapshot();
  switch (name) {
    case "block_client": {
      const mac: string = a.mac, blocked: boolean = a.blocked;
      await live.unifiCmd(await one("unifi"), "stamgr", { cmd: blocked ? "block-sta" : "unblock-sta", mac });
      return `${mac} ${blocked ? "blocked" : "unblocked"}`;
    }
    case "block_domain": {
      const all = [...(await connections({ type: "adguard" })), ...(await connections({ type: "pihole" }))];
      if (!all.length) throw new HttpError(409, "Connect AdGuard Home or Pi-hole first");
      for (const c of all) await live.setDomain(c, a.domain, a.blocked);
      return `${a.domain} ${a.blocked ? "blocked" : "allowed"}`;
    }
    case "cycle_poe": {
      const d = found(s.devices.find((x) => x.id === a.deviceId), "Device");
      const p = found(d.ports.find((x) => x.id === a.port), "Port");
      if (p.poeW === null) throw new HttpError(400, "This port has no PoE");
      await live.unifiCmd(await one("unifi"), "devmgr", { cmd: "power-cycle", mac: d.mac, port_idx: Number(p.id.slice(1)) });
      return `${d.name} ${p.name} is power cycling`;
    }
    case "guest_power": {
      const g = found(s.guests.find((x) => x.id === a.id), "VM or container");
      await live.proxmoxPower(await one("proxmox", g.id.split("-")[1]), g.node, g.type, g.vmid, a.op);
      return `${g.name}: ${a.op} requested`;
    }
    case "container_action": {
      const c = found(s.containers.find((x) => x.id === a.id), "Container");
      const { connId, short } = dockerRef(c.id);
      const conn = await one("docker", connId);
      if ((a.op as string) === "update") {
        await live.dockerPull(conn, c.image);
        return `Pulled ${c.image}. Recreate the container (docker compose up -d) to use it.`;
      }
      await live.dockerPost(conn, `/containers/${short}/${a.op}`);
      return `${c.name}: ${a.op} requested`;
    }
    case "speed_test":
      await live.unifiCmd(await one("unifi"), "devmgr", { cmd: "speedtest" });
      return "Speed test started. The result appears within a minute or two.";
    case "scan_network":
    case "sync":
      return `Reading all integrations. ${s.clients.length} clients known so far.`;
    default:
      throw new HttpError(501, "HomeLab can't do this on real hardware yet. Use the device's own interface.");
  }
}

export async function containerLogs(containerId: string): Promise<string> {
  if ((await getSetting("general")).demoMode) return demoLab().containerLogs(containerId);
  const c = found((await getSnapshot()).containers.find((x) => x.id === containerId), "Container");
  const { connId, short } = dockerRef(c.id);
  return dockerLogs(await one("docker", connId), short);
}
