import { z } from "zod";
import { ACTIONS, runAction, type ActionName } from "@/lib/actions";
import { api } from "@/lib/api";

const body = z.object({ action: z.enum(Object.keys(ACTIONS) as [ActionName, ...ActionName[]]), args: z.record(z.string(), z.unknown()).default({}) });

export const POST = api({ role: "operator", body }, async ({ body, user, ip }) => ({
  message: await runAction(body.action, body.args, { name: user.username, source: "ui", ip }),
}));
