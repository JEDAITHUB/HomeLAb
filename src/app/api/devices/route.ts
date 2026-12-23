import { z } from "zod";
import { api, audit, zMac } from "@/lib/api";
import { db } from "@/lib/db";

const body = z.object({ mac: zMac, label: z.string().trim().max(60).optional(), owner: z.string().trim().max(60).optional(), trusted: z.boolean().optional() });

export const GET = api({ role: "viewer" }, async () => db.knownDevice.findMany({ orderBy: { firstSeen: "desc" } }));
export const PUT = api({ role: "operator", body }, async ({ body, user, ip }) => {
  const { mac, ...data } = body;
  await db.knownDevice.upsert({ where: { mac }, create: { mac, ...data }, update: data });
  if (data.trusted) await db.alert.updateMany({ where: { dedupeKey: `new:${mac}`, ackAt: null }, data: { ackAt: new Date(), ackBy: user.username } });
  await audit({ actor: user.username, source: "ui", action: "edit_known_device", target: mac, detail: JSON.stringify(data), ip });
});
