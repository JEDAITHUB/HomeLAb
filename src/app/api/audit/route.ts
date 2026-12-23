import { api } from "@/lib/api";
import { db } from "@/lib/db";

export const GET = api({ role: "super_admin" }, async ({ query }) => {
  const q = (query.get("q") ?? "").slice(0, 100);
  return db.auditLog.findMany({
    where: q ? { OR: [{ actor: { contains: q } }, { action: { contains: q } }, { target: { contains: q } }, { detail: { contains: q } }] } : {},
    orderBy: { id: "desc" }, take: 300,
  });
});
