import { z } from "zod";
import { api, audit, HttpError, zPassword, zRole, zUsername } from "@/lib/api";
import { hashPassword, revokeSessions } from "@/lib/auth";
import { db } from "@/lib/db";

const create = z.object({ username: zUsername, displayName: z.string().trim().max(60).default(""), password: zPassword, role: zRole });
const edit = z.object({ id: z.string().max(100), displayName: z.string().trim().max(60).optional(), role: zRole.optional(), disabled: z.boolean().optional(), password: zPassword.optional(), resetTotp: z.boolean().optional() });

const otherAdmins = (id: string) => db.user.count({ where: { role: "super_admin", disabled: false, NOT: { id } } });

export const GET = api({ role: "super_admin" }, async () => db.user.findMany({
  orderBy: { createdAt: "asc" }, select: { id: true, username: true, displayName: true, role: true, disabled: true, totpEnabled: true, lastLoginAt: true, createdAt: true },
}));
export const POST = api({ role: "super_admin", body: create }, async ({ body, user, ip }) => {
  const { password, ...data } = body;
  if (await db.user.findUnique({ where: { username: data.username } })) throw new HttpError(409, "That username is taken");
  await db.user.create({ data: { ...data, passwordHash: await hashPassword(password) } });
  await audit({ actor: user.username, source: "ui", action: "create_user", target: data.username, detail: data.role, ip });
});
export const PUT = api({ role: "super_admin", body: edit }, async ({ body, user, ip }) => {
  const { id, password, resetTotp, ...data } = body;
  const row = await db.user.findUnique({ where: { id } });
  if (!row) throw new HttpError(404, "User not found");
  const loses = data.disabled === true || (data.role !== undefined && data.role !== "super_admin");
  if (row.role === "super_admin" && loses && !(await otherAdmins(id))) throw new HttpError(409, "HomeLab needs at least one active Super Admin");
  await db.user.update({ where: { id }, data: { ...data, ...(password ? { passwordHash: await hashPassword(password) } : {}), ...(resetTotp ? { totpEnabled: false, totpSecretEnc: null, totpLastStep: 0 } : {}) } });
  if (password || data.disabled || data.role || resetTotp) await revokeSessions(id, id === user.id);
  await audit({ actor: user.username, source: "ui", action: "edit_user", target: row.username, detail: JSON.stringify({ ...data, password: password ? "changed" : undefined, resetTotp }), ip });
});
export const DELETE = api({ role: "super_admin" }, async ({ query, user, ip }) => {
  const row = await db.user.findUnique({ where: { id: query.get("id") ?? "" } });
  if (!row) throw new HttpError(404, "User not found");
  if (row.id === user.id) throw new HttpError(409, "You can't delete your own account");
  if (row.role === "super_admin" && !(await otherAdmins(row.id))) throw new HttpError(409, "HomeLab needs at least one active Super Admin");
  await db.user.delete({ where: { id: row.id } });
  await audit({ actor: user.username, source: "ui", action: "delete_user", target: row.username, ip });
});
