import { z } from "zod";
import { api, audit } from "@/lib/api";
import { runServiceChecks } from "@/lib/collector";
import { db } from "@/lib/db";

const host = /^[a-zA-Z0-9]([a-zA-Z0-9.:-]{0,250})$/;
const body = z.object({ name: z.string().trim().min(1).max(60), kind: z.enum(["ping", "http", "tcp"]), target: z.string().trim().max(500) }).superRefine((v, c) => {
  const ok = v.kind === "http" ? /^https?:\/\/\S+$/.test(v.target) : v.kind === "tcp" ? /^\S+:\d{1,5}$/.test(v.target) && Number(v.target.split(":").at(-1)) < 65536 : host.test(v.target);
  if (!ok) c.addIssue({ code: "custom", path: ["target"], message: { http: "Enter a URL such as http://192.168.1.10:8080", tcp: "Enter host:port", ping: "Enter a hostname or IP address" }[v.kind] });
});

export const POST = api({ role: "super_admin", body }, async ({ body, user, ip }) => {
  const s = await db.serviceCheck.create({ data: body });
  await audit({ actor: user.username, source: "ui", action: "add_service", target: s.name, detail: `${s.kind} ${s.target}`, ip });
  await runServiceChecks();
});
export const DELETE = api({ role: "super_admin" }, async ({ query, user, ip }) => {
  const id = query.get("id") ?? "";
  await db.serviceCheck.deleteMany({ where: { id } });
  await audit({ actor: user.username, source: "ui", action: "delete_service", target: id, ip });
});
