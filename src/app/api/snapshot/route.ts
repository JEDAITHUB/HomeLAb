import { api } from "@/lib/api";
import { getSnapshot } from "@/lib/collector";
import { db } from "@/lib/db";

export const GET = api({ role: "viewer" }, async () => {
  const [snapshot, openAlerts, services] = await Promise.all([
    getSnapshot(),
    db.alert.findMany({ where: { ackAt: null }, orderBy: { createdAt: "desc" }, take: 50 }),
    db.serviceCheck.findMany({ orderBy: { name: "asc" } }),
  ]);
  return { ...snapshot, openAlerts, services };
});
