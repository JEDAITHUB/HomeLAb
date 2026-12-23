import { z } from "zod";
import { api, audit, HttpError } from "@/lib/api";
import { randomToken, sha256 } from "@/lib/crypto";
import { db } from "@/lib/db";
import { validateIpList } from "@/lib/net";

const body = z.object({ name: z.string().trim().min(1).max(60), canWrite: z.boolean(), ipAllowlist: z.string().max(500) });

export const GET = api({ role: "super_admin" }, async () => db.mcpToken.findMany({
  orderBy: { createdAt: "desc" }, select: { id: true, name: true, prefix: true, canWrite: true, ipAllowlist: true, createdAt: true, lastUsedAt: true, revokedAt: true },
}));
export const POST = api({ role: "super_admin", body }, async ({ body, user, ip }) => {
  try { validateIpList(body.ipAllowlist); } catch (e) { throw new HttpError(400, (e as Error).message); }
  const token = `hlm_${randomToken()}`;
  await db.mcpToken.create({ data: { ...body, tokenHash: sha256(token), prefix: token.slice(0, 9) } });
  await audit({ actor: user.username, source: "ui", action: "create_mcp_token", target: body.name, detail: body.canWrite ? "write" : "read-only", ip });
  return { token }; // shown once, only the hash is stored
});
export const DELETE = api({ role: "super_admin" }, async ({ query, user, ip }) => {
  const id = query.get("id") ?? "";
  await db.mcpToken.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
  await audit({ actor: user.username, source: "ui", action: "revoke_mcp_token", target: id, ip });
});
