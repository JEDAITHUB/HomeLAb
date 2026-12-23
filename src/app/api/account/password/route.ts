import { z } from "zod";
import { api, audit, HttpError, zPassword } from "@/lib/api";
import { checkPassword, hashPassword, revokeSessions } from "@/lib/auth";
import { db } from "@/lib/db";
import { rateCount, rateHit } from "@/lib/net";

const body = z.object({ current: z.string().max(200), next: zPassword });

export const POST = api({ role: "viewer", body }, async ({ user, body, ip }) => {
  const key = `pw:${user.id}`;
  if (rateCount(key, 900_000) >= 5) throw new HttpError(429, "Too many attempts. Wait 15 minutes.");
  const row = await db.user.findUniqueOrThrow({ where: { id: user.id } });
  if (!(await checkPassword(row.passwordHash, body.current))) { rateHit(key); throw new HttpError(403, "Your current password is wrong"); }
  await db.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(body.next) } });
  await revokeSessions(user.id, true);
  await audit({ actor: user.username, source: "ui", action: "change_password", ip });
});
