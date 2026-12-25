import { z } from "zod";
import { api, HttpError } from "@/lib/api";
import { connections, getSnapshot } from "@/lib/collector";
import { demoHistory } from "@/lib/demo";
import { live } from "@/lib/integrations";

/** Past CPU, memory, network and disk use of one node or guest. Proxmox keeps these; HomeLab only passes them on. */
export const GET = api({ role: "viewer" }, async ({ query }) => {
  const range = z.enum(["1h", "12h", "24h", "7d"]).parse(query.get("range") ?? "1h"), id = query.get("id") ?? "", s = await getSnapshot();
  const node = s.nodes.find((n) => n.id === id), guest = s.guests.find((g) => g.id === id);
  if (!node && !guest) throw new HttpError(404, "That machine isn't in Proxmox any more");
  if (s.source === "demo") return demoHistory(id, range);
  const [conn] = await connections({ id: id.split("-")[1], type: "proxmox" });
  if (!conn) throw new HttpError(400, "This Proxmox integration is turned off");
  try {
    return await live.proxmoxHistory(conn, guest?.node ?? node!.name, guest ?? null, range);
  } catch (e) { throw new HttpError(502, (e as Error).message); }
});
