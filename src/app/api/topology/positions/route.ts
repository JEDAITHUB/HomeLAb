import { z } from "zod";
import { api } from "@/lib/api";
import { db } from "@/lib/db";

const coord = z.number().finite().min(-100_000).max(100_000);
const body = z.object({ positions: z.array(z.object({ deviceId: z.string().max(200), x: coord, y: coord })).max(1000) });

export const GET = api({ role: "viewer" }, async () => db.nodePosition.findMany());
export const PUT = api({ role: "operator", body }, async ({ body }) => {
  await db.$transaction(body.positions.map((p) => db.nodePosition.upsert({ where: { deviceId: p.deviceId }, create: p, update: { x: p.x, y: p.y } })));
});
export const DELETE = api({ role: "operator" }, async () => { await db.nodePosition.deleteMany(); });
