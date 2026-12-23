import QRCode from "qrcode";
import { z } from "zod";
import { api, audit, HttpError } from "@/lib/api";
import { checkPassword } from "@/lib/auth";
import { decrypt, encrypt } from "@/lib/crypto";
import { db } from "@/lib/db";
import { rateCount, rateHit } from "@/lib/net";
import { getSetting } from "@/lib/settings";
import { newTotpSecret, otpauthUrl, verifyTotp } from "@/lib/totp";

const body = z.discriminatedUnion("op", [
  z.object({ op: z.literal("begin"), password: z.string().max(200) }),
  z.object({ op: z.literal("confirm"), code: z.string().trim().max(10) }),
  z.object({ op: z.literal("disable"), password: z.string().max(200) }),
]);

export const POST = api({ role: "viewer", body }, async ({ user, body, ip }) => {
  const key = `totp:${user.id}`;
  if (rateCount(key, 900_000) >= 5) throw new HttpError(429, "Too many attempts. Wait 15 minutes.");
  const row = await db.user.findUniqueOrThrow({ where: { id: user.id } });
  if (body.op !== "confirm" && !(await checkPassword(row.passwordHash, body.password))) { rateHit(key); throw new HttpError(403, "Wrong password"); }

  if (body.op === "begin") {
    if (row.totpEnabled) throw new HttpError(409, "Two-factor sign-in is already on");
    const secret = newTotpSecret();
    await db.user.update({ where: { id: user.id }, data: { totpSecretEnc: encrypt(secret, `totp:${user.id}`), totpLastStep: 0 } });
    return { secret, qr: await QRCode.toDataURL(otpauthUrl(secret, user.username, (await getSetting("general")).siteName)) };
  }
  if (body.op === "confirm") {
    if (!row.totpSecretEnc || row.totpEnabled) throw new HttpError(409, "Start the setup again");
    const step = verifyTotp(decrypt(row.totpSecretEnc, `totp:${user.id}`), body.code);
    if (step === null) { rateHit(key); throw new HttpError(400, "That code is wrong. Check the time on your phone."); }
    await db.user.update({ where: { id: user.id }, data: { totpEnabled: true, totpLastStep: step } });
  } else {
    await db.user.update({ where: { id: user.id }, data: { totpEnabled: false, totpSecretEnc: null, totpLastStep: 0 } });
  }
  await audit({ actor: user.username, source: "ui", action: `totp_${body.op}`, ip });
});
