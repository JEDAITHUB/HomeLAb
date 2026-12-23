import { z } from "zod";
import { api, audit, HttpError } from "@/lib/api";
import { db } from "@/lib/db";
import { parseArgs, toolByName, toolText } from "@/lib/tools";

const body = z.object({ id: z.string().max(100), approve: z.boolean() });

/** The click that approves or rejects something the assistant wants to change. */
export const POST = api({ role: "operator", body }, async ({ body, user, ip }) => {
  const claimed = await db.pendingAction.updateMany({
    where: { id: body.id, userId: user.id, status: "pending", expiresAt: { gt: new Date() } },
    data: { status: body.approve ? "running" : "rejected" },
  });
  if (!claimed.count) throw new HttpError(409, "This request expired or was already answered");
  const a = await db.pendingAction.findUniqueOrThrow({ where: { id: body.id } });
  const note = (content: string) => db.chatMessage.create({ data: { conversationId: a.conversationId, role: "assistant", content } });
  if (!body.approve) {
    await audit({ actor: user.username, source: "chat", action: "reject_action", target: a.tool, detail: a.summary, ip });
    await note(`Rejected by the user: ${a.summary}`);
    return { status: "rejected", message: "Rejected" };
  }
  const tool = toolByName.get(a.tool)!;
  try {
    const message = toolText(await tool.run(parseArgs(tool, JSON.parse(a.args)), { name: user.username, source: "chat", ip }));
    await db.pendingAction.update({ where: { id: a.id }, data: { status: "done", result: message } });
    await note(`Approved and done: ${message}`);
    return { status: "done", message };
  } catch (e) {
    const message = e instanceof HttpError ? e.message : "The action failed";
    await db.pendingAction.update({ where: { id: a.id }, data: { status: "failed", result: message } });
    await note(`Approved, but it failed: ${message}`);
    return { status: "failed", message };
  }
});
