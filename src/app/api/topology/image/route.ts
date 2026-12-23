import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { api, audit, HttpError } from "@/lib/api";
import { DATA_DIR, db } from "@/lib/db";

const dir = path.join(DATA_DIR, "images");
const body = z.object({ deviceId: z.string().min(1).max(200), data: z.string().max(2_800_000) });

/** Checks the file's real signature. SVG is refused because it can carry scripts. */
function sniff(b: Buffer): string | null {
  if (b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return null;
}
const removeFile = (file: string) => fs.rm(path.join(dir, path.basename(file)), { force: true });

export const GET = api({ role: "viewer" }, async ({ query }) => {
  const row = await db.deviceImage.findUnique({ where: { deviceId: query.get("device") ?? "" } });
  if (!row) throw new HttpError(404, "No image");
  const buf = await fs.readFile(path.join(dir, path.basename(row.file)));
  return new Response(new Uint8Array(buf), { headers: { "Content-Type": row.mime, "Cache-Control": "private, max-age=86400" } });
});

export const PUT = api({ role: "operator", body }, async ({ body, user, ip }) => {
  const buf = Buffer.from(body.data.replace(/^data:[^,]*,/, ""), "base64");
  const mime = sniff(buf);
  if (!mime) throw new HttpError(400, "Use a PNG, JPEG or WebP image");
  await fs.mkdir(dir, { recursive: true });
  const old = await db.deviceImage.findUnique({ where: { deviceId: body.deviceId } });
  const file = crypto.randomUUID();
  await fs.writeFile(path.join(dir, file), buf);
  await db.deviceImage.upsert({ where: { deviceId: body.deviceId }, create: { deviceId: body.deviceId, file, mime }, update: { file, mime } });
  if (old) await removeFile(old.file);
  await audit({ actor: user.username, source: "ui", action: "set_device_image", target: body.deviceId, ip });
});

export const DELETE = api({ role: "operator" }, async ({ query, user, ip }) => {
  const deviceId = query.get("device") ?? "";
  const row = await db.deviceImage.findUnique({ where: { deviceId } });
  if (!row) return;
  await db.deviceImage.delete({ where: { deviceId } });
  await removeFile(row.file);
  await audit({ actor: user.username, source: "ui", action: "remove_device_image", target: deviceId, ip });
});
