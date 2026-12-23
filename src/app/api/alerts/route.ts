import { z } from "zod";
import { api, audit } from "@/lib/api";
import { db } from "@/lib/db";

const body = z.object({ id: z.string().max(100) }).describe("Use id 'all' to acknowledge every open alert");

export const GET = api({ role: "viewer" }, async () => db.alert.findMany({ orderBy: { createdAt: "desc" }, take: 200 }));
export const PUT = api({ role: "operator", body }, async ({ body, user, ip }) => {
  const { count } = await db.alert.updateMany({ where: { ackAt: null, ...(body.id === "all" ? {} : { id: body.id }) }, data: { ackAt: new Date(), ackBy: user.username } });
  await audit({ actor: user.username, source: "ui", action: "acknowledge_alert", target: body.id, detail: `${count} acknowledged`, ip });
});
