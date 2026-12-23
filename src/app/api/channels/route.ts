import { z } from "zod";
import { api, audit, HttpError } from "@/lib/api";
import { db } from "@/lib/db";
import { PLUGINS, sendVia } from "@/lib/notify";
import { deleteSecret, secretKeys, setSecret } from "@/lib/settings";

const body = z.object({
  id: z.string().max(100).optional(), type: z.enum(Object.keys(PLUGINS) as [string, ...string[]]), name: z.string().trim().min(1).max(60),
  config: z.record(z.string().max(40), z.string().max(500)), secret: z.string().max(2000).optional(), minSeverity: z.enum(["info", "warning", "critical"]), enabled: z.boolean(),
});

export const GET = api({ role: "super_admin" }, async () => {
  const secrets = await secretKeys();
  return (await db.notificationChannel.findMany({ orderBy: { name: "asc" } })).map((c) => ({ ...c, config: JSON.parse(c.config), hasSecret: secrets.has(`channel:${c.id}`) }));
});
export const POST = api({ role: "super_admin", body }, async ({ body, user, ip }) => {
  const { id, secret, config, ...rest } = body;
  if (!/^https?:\/\/\S+$/.test(config.url ?? "")) throw new HttpError(400, "Enter a URL that starts with http:// or https://");
  const row = id ? await db.notificationChannel.findUnique({ where: { id } }) : null;
  if (id && !row) throw new HttpError(404, "Channel not found");
  if (row && JSON.parse(row.config).url !== config.url && !secret) await deleteSecret(`channel:${row.id}`);
  const data = { ...rest, config: JSON.stringify(config) };
  const saved = row ? await db.notificationChannel.update({ where: { id: row.id }, data }) : await db.notificationChannel.create({ data });
  if (secret) await setSecret(`channel:${saved.id}`, secret);
  await audit({ actor: user.username, source: "ui", action: "save_channel", target: saved.name, detail: saved.type, ip });
});
/** Sends a test message. */
export const PUT = api({ role: "super_admin", body: z.object({ id: z.string().max(100) }) }, async ({ body, user, ip }) => {
  let ok = true;
  try { await sendVia(body.id, { event: "test", severity: "info", title: "HomeLab test", body: "Notifications are working." }); }
  catch (e) { ok = false; throw new HttpError(502, (e as Error).message); }
  finally { await audit({ actor: user.username, source: "ui", action: "test_channel", target: body.id, ok, ip }); }
  return { message: "Test sent" };
});
export const DELETE = api({ role: "super_admin" }, async ({ query, user, ip }) => {
  const id = query.get("id") ?? "";
  await db.notificationChannel.deleteMany({ where: { id } });
  await deleteSecret(`channel:${id}`);
  await audit({ actor: user.username, source: "ui", action: "delete_channel", target: id, ip });
});
