import { z } from "zod";
import { api, HttpError } from "@/lib/api";
import { respond } from "@/lib/assistant";
import { db } from "@/lib/db";
import { rateCount, rateHit } from "@/lib/net";

const body = z.object({ conversationId: z.string().max(100).nullable(), message: z.string().trim().min(1).max(4000) });

export const POST = api({ role: "viewer", body }, async ({ body, user, ip }) => {
  if (rateCount(`chat:${user.id}`, 60_000) >= 20) throw new HttpError(429, "Slow down a little and try again in a minute");
  rateHit(`chat:${user.id}`);
  const conv = body.conversationId
    ? await db.conversation.findFirst({ where: { id: body.conversationId, userId: user.id } })
    : await db.conversation.create({ data: { userId: user.id } });
  if (!conv) throw new HttpError(404, "Conversation not found");
  const past = (await db.chatMessage.findMany({ where: { conversationId: conv.id }, orderBy: { createdAt: "desc" }, take: 30 })).reverse();
  while (past.length && past[0].role !== "user") past.shift();
  const history = [...past.map((m) => ({ role: m.role as "user" | "assistant", content: m.content })), { role: "user" as const, content: body.message }];
  const reply = await respond(user, conv.id, history, ip);
  const text = reply.text || "Done.";
  await db.chatMessage.create({ data: { conversationId: conv.id, role: "user", content: body.message } });
  await db.chatMessage.create({ data: { conversationId: conv.id, role: "assistant", content: text } });
  return { conversationId: conv.id, ...reply, text };
});
