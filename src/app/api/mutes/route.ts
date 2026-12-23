import { z } from "zod";
import { api, audit } from "@/lib/api";
import { db } from "@/lib/db";

const zDate = z.string().max(40).transform((s) => new Date(s)).refine((d) => !Number.isNaN(d.getTime()), "Enter a date and time");
const body = z.object({ name: z.string().trim().min(1).max(60), startsAt: zDate, endsAt: zDate, repeat: z.enum(["none", "daily", "weekly"]) })
  .refine((w) => w.endsAt > w.startsAt, { path: ["endsAt"], message: "The end must be after the start" });

export const GET = api({ role: "super_admin" }, async () => db.muteWindow.findMany({ orderBy: { startsAt: "asc" } }));
export const POST = api({ role: "super_admin", body }, async ({ body, user, ip }) => {
  await db.muteWindow.create({ data: body });
  await audit({ actor: user.username, source: "ui", action: "add_mute_window", target: body.name, ip });
});
export const DELETE = api({ role: "super_admin" }, async ({ query, user, ip }) => {
  const id = query.get("id") ?? "";
  await db.muteWindow.deleteMany({ where: { id } });
  await audit({ actor: user.username, source: "ui", action: "delete_mute_window", target: id, ip });
});
