import { z } from "zod";
import { api, audit, HttpError, isHttps, zPassword, zUsername } from "@/lib/api";
import { createSession, hashPassword } from "@/lib/auth";
import { safeEqual } from "@/lib/crypto";
import { db } from "@/lib/db";
import { seedDemoMemories } from "@/lib/memory";
import { rateCount, rateHit } from "@/lib/net";

const body = z.object({ username: zUsername, password: zPassword, setupToken: z.string().max(200).default("") });

/** Creates the first Super Admin. Only works while there are no users. */
export const POST = api({ role: null, body }, async ({ req, body, ip }) => {
  if (rateCount(`setup:${ip}`, 900_000) >= 10) throw new HttpError(429, "Too many attempts. Wait 15 minutes.");
  const needed = process.env.HOMELAB_SETUP_TOKEN;
  if (needed && !safeEqual(needed, body.setupToken)) { rateHit(`setup:${ip}`); throw new HttpError(403, "Wrong setup code"); }
  const passwordHash = await hashPassword(body.password);
  const user = await db.$transaction(async (tx) => {
    if (await tx.user.count()) throw new HttpError(409, "HomeLab is already set up");
    return tx.user.create({ data: { username: body.username, passwordHash, role: "super_admin" } });
  });
  await seedDemoMemories();
  await createSession(user.id, { ip, userAgent: req.headers.get("user-agent") ?? "", secure: isHttps(req) });
  await audit({ actor: user.username, source: "ui", action: "setup", detail: "First admin created", ip });
});
