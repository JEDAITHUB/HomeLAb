import { z } from "zod";
import { api, audit, HttpError } from "@/lib/api";
import { getSnapshot } from "@/lib/collector";
import { db } from "@/lib/db";

const id = z.string().min(1).max(200);
const create = z.object({ aDevice: id, aPort: id, bDevice: id, bPort: id, media: z.enum(["copper", "fiber"]), patchPort: z.number().int().min(1).max(96).nullable(), note: z.string().max(300) });
const edit = z.object({ id: z.string().min(1).max(500), patchPort: z.number().int().min(1).max(96).nullable(), note: z.string().max(300) });

/** Adds a cable HomeLab could not discover by itself. */
export const POST = api({ role: "operator", body: create }, async ({ body, user, ip }) => {
  const s = await getSnapshot();
  for (const [d, p] of [[body.aDevice, body.aPort], [body.bDevice, body.bPort]]) {
    if (!s.devices.find((x) => x.id === d)?.ports.some((x) => x.id === p)) throw new HttpError(404, "That device or port doesn't exist");
  }
  if (body.aDevice === body.bDevice) throw new HttpError(400, "Choose two different devices");
  const c = await db.cable.create({ data: body });
  await audit({ actor: user.username, source: "ui", action: "add_cable", target: c.id, detail: `${body.aDevice}:${body.aPort} to ${body.bDevice}:${body.bPort}`, ip });
});

/** Saves the note and patch panel port of any cable. */
export const PUT = api({ role: "operator", body: edit }, async ({ body, user, ip }) => {
  const c = (await getSnapshot()).cables.find((x) => x.id === body.id);
  if (!c) throw new HttpError(404, "Cable not found");
  const data = { note: body.note, patchPort: body.patchPort };
  await db.cable.upsert({
    where: { id: c.id }, update: data,
    create: { id: c.id, aDevice: c.a.device, aPort: c.a.port, bDevice: c.b.device, bPort: c.b.port, media: c.media, manual: false, ...data },
  });
  await audit({ actor: user.username, source: "ui", action: "edit_cable", target: c.id, detail: body.note, ip });
});

export const DELETE = api({ role: "operator" }, async ({ query, user, ip }) => {
  const target = query.get("id") ?? "";
  const { count } = await db.cable.deleteMany({ where: { id: target, manual: true } });
  if (!count) throw new HttpError(404, "Only cables you added can be removed");
  await audit({ actor: user.username, source: "ui", action: "delete_cable", target, ip });
});
