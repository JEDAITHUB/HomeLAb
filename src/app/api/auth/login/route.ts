import { z } from "zod";
import { api, audit, HttpError, isHttps } from "@/lib/api";
import { checkPassword, createSession } from "@/lib/auth";
import { decrypt } from "@/lib/crypto";
import { db } from "@/lib/db";
import { rateCount, rateHit, rateReset } from "@/lib/net";
import { raiseAlert } from "@/lib/notify";
import { verifyTotp } from "@/lib/totp";

const body = z.object({ username: z.string().trim().toLowerCase().max(100), password: z.string().max(200), code: z.string().trim().max(10).default("") });
const WINDOW = 15 * 60_000;

export const POST = api({ role: null, body }, async ({ req, body, ip }) => {
  const perIp = `login:${ip}`, perUser = `login:${ip}:${body.username}`;
  if (rateCount(perIp, WINDOW) >= 25 || rateCount(perUser, WINDOW) >= 5) throw new HttpError(429, "Too many failed sign-ins. Wait 15 minutes.");
  const fail = async (why: string) => {
    rateHit(perIp); rateHit(perUser);
    await audit({ actor: body.username, source: "ui", action: "login", ok: false, detail: why, ip });
    if (rateCount(perUser, WINDOW) === 5) await raiseAlert("failed_login", "warning", `Repeated failed logins for ${body.username}`, `5 failures from ${ip} in 15 minutes.`, `login:${ip}:${body.username}`);
    throw new HttpError(401, why === "bad code" ? "That code is wrong or already used" : "Wrong username or password");
  };

  const user = await db.user.findUnique({ where: { username: body.username } });
  const ok = await checkPassword(user?.passwordHash ?? null, body.password);
  if (!user || !ok || user.disabled) return fail("bad credentials");
  if (user.totpEnabled && user.totpSecretEnc) {
    if (!body.code) return { totpRequired: true };
    const step = verifyTotp(decrypt(user.totpSecretEnc, `totp:${user.id}`), body.code, user.totpLastStep);
    if (step === null) return fail("bad code");
    // Conditional update: two requests can't both spend the same code.
    const spent = await db.user.updateMany({ where: { id: user.id, totpLastStep: { lt: step } }, data: { totpLastStep: step } });
    if (!spent.count) return fail("bad code");
  }
  rateReset(perUser);
  await db.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  await createSession(user.id, { ip, userAgent: req.headers.get("user-agent") ?? "", secure: isHttps(req) });
  await audit({ actor: user.username, source: "ui", action: "login", ip });
  return { ok: true };
});
