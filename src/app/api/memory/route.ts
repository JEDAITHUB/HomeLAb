import { z } from "zod";
import { api, audit, HttpError } from "@/lib/api";
import { db } from "@/lib/db";
import { saveMemory, searchMemory } from "@/lib/memory";

const fields = { content: z.string().trim().min(3).max(1000), tags: z.array(z.string().max(30)).max(8), pinned: z.boolean() };

export const GET = api({ role: "viewer" }, async ({ query }) => searchMemory(query.get("q") ?? "", 200));
export const POST = api({ role: "operator", body: z.object(fields) }, async ({ body, user, ip }) => {
  const m = await saveMemory(body.content, body.tags, "manual", body.pinned);
  await audit({ actor: user.username, source: "ui", action: "save_memory", target: m.id, detail: m.content, ip });
});
export const PUT = api({ role: "operator", body: z.object({ id: z.string().max(100), ...fields }) }, async ({ body, user, ip }) => {
  const { count } = await db.memory.updateMany({ where: { id: body.id }, data: { content: body.content, pinned: body.pinned, tags: body.tags.map((t) => t.trim().toLowerCase()).filter(Boolean).join(",") } });
  if (!count) throw new HttpError(404, "Note not found");
  await audit({ actor: user.username, source: "ui", action: "edit_memory", target: body.id, detail: body.content, ip });
});
export const DELETE = api({ role: "operator" }, async ({ query, user, ip }) => {
  const id = query.get("id") ?? "";
  await db.memory.deleteMany({ where: { id } });
  await audit({ actor: user.username, source: "ui", action: "delete_memory", target: id, ip });
});
