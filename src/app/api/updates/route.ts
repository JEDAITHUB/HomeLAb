import { z } from "zod";
import { api, audit } from "@/lib/api";
import { db } from "@/lib/db";

const body = z.object({ id: z.string().max(300), available: z.string().max(200), state: z.enum(["pending", "reviewed", "muted"]) });

export const PUT = api({ role: "operator", body }, async ({ body, user, ip }) => {
  const updateKey = `${body.id}@${body.available}`;
  if (body.state === "pending") await db.updateReview.deleteMany({ where: { updateKey } });
  else await db.updateReview.upsert({ where: { updateKey }, create: { updateKey, state: body.state, by: user.username }, update: { state: body.state, by: user.username } });
  await audit({ actor: user.username, source: "ui", action: "review_update", target: updateKey, detail: body.state, ip });
});
