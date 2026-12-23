import { z } from "zod";
import { api, audit, HttpError } from "@/lib/api";
import { tick } from "@/lib/collector";
import { db } from "@/lib/db";
import { INTEGRATION_TYPES, testConnection } from "@/lib/integrations";
import { deleteSecret, getSecret, getSetting, secretKeys, setSecret } from "@/lib/settings";

const body = z.object({
  id: z.string().max(100).optional(), type: z.enum(INTEGRATION_TYPES), name: z.string().trim().min(1).max(60), url: z.url({ protocol: /^https?$/ }).max(300),
  config: z.record(z.string().max(40), z.string().max(300)), secret: z.string().max(2000).optional(), verifyTls: z.boolean(), enabled: z.boolean(), testOnly: z.boolean().default(false),
});

export const GET = api({ role: "super_admin" }, async () => {
  const secrets = await secretKeys();
  return (await db.integration.findMany({ orderBy: { name: "asc" } })).map((i) => ({ ...i, config: JSON.parse(i.config), hasSecret: secrets.has(`integration:${i.id}`) }));
});

export const POST = api({ role: "super_admin", body }, async ({ body, user, ip }) => {
  const { id, secret, testOnly, config, ...rest } = body;
  const row = id ? await db.integration.findUnique({ where: { id } }) : null;
  if (id && !row) throw new HttpError(404, "Integration not found");
  // Changing the address requires typing the credential again, so it can't be sent somewhere new.
  if (row && row.url !== rest.url && !secret && (await secretKeys()).has(`integration:${row.id}`)) throw new HttpError(400, "Enter the credential again when you change the address");
  if (testOnly) {
    const useSecret = secret || (row ? await getSecret(`integration:${row.id}`) : null);
    try { return { message: await testConnection({ id: id ?? "test", config, secret: useSecret, ...rest }) }; }
    catch (e) { throw new HttpError(502, (e as Error).message); }
  }
  const data = { ...rest, config: JSON.stringify(config) };
  const saved = row ? await db.integration.update({ where: { id: row.id }, data }) : await db.integration.create({ data });
  if (secret) await setSecret(`integration:${saved.id}`, secret);
  await audit({ actor: user.username, source: "ui", action: row ? "edit_integration" : "add_integration", target: saved.name, detail: `${saved.type} ${saved.url}`, ip });
  // Demo mode doesn't poll, so check the connection here; settings then offers to switch to real data.
  if (saved.enabled && (await getSetting("general")).demoMode) {
    try {
      await testConnection({ id: saved.id, config, secret: await getSecret(`integration:${saved.id}`), ...rest });
      await db.integration.updateMany({ where: { id: saved.id }, data: { lastSyncAt: new Date(), lastError: null } });
    } catch (e) {
      await db.integration.updateMany({ where: { id: saved.id }, data: { lastError: (e as Error).message.slice(0, 400) } });
      return { id: saved.id, message: "Saved, but the connection doesn't work yet. The reason is in the list." };
    }
  }
  void tick();
  return { id: saved.id };
});

export const DELETE = api({ role: "super_admin" }, async ({ query, user, ip }) => {
  const id = query.get("id") ?? "";
  await db.integration.deleteMany({ where: { id } });
  await deleteSecret(`integration:${id}`);
  await audit({ actor: user.username, source: "ui", action: "delete_integration", target: id, ip });
});
