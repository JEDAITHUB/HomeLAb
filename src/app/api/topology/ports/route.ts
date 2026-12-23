import { z } from "zod";
import { api, audit } from "@/lib/api";
import { db } from "@/lib/db";

const body = z.object({ deviceId: z.string().max(200), port: z.string().max(40), label: z.string().trim().max(60) });

export const PUT = api({ role: "operator", body }, async ({ body, user, ip }) => {
  const { deviceId, port, label } = body;
  await db.portOverride.upsert({ where: { deviceId_port: { deviceId, port } }, create: body, update: { label } });
  await audit({ actor: user.username, source: "ui", action: "label_port", target: `${deviceId}:${port}`, detail: label, ip });
});
