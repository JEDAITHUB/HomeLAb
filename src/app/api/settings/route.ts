import { z } from "zod";
import { api, audit } from "@/lib/api";
import { DEFAULT_MODEL } from "@/lib/assistant";
import { resetCollector, tick } from "@/lib/collector";
import { db } from "@/lib/db";
import { deleteSecret, getSetting, secretKeys, setSecret, setSetting } from "@/lib/settings";
import { TOOLS } from "@/lib/tools";
import { EVENTS } from "@/lib/types";
import { PLUGINS } from "@/lib/notify";
import { changelog, VERSION } from "@/lib/version";

const zTimezone = z.string().max(60).refine((tz) => { try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; } }, "Unknown timezone");
const body = z.object({
  general: z.object({ siteName: z.string().trim().min(1).max(40), timezone: zTimezone, retentionDays: z.number().int().min(1).max(730), maintenance: z.boolean(), demoMode: z.boolean() }).optional(),
  ai: z.object({ provider: z.enum(["none", "anthropic", "openai", "gemini", "ollama"]), model: z.string().trim().max(100), baseUrl: z.union([z.literal(""), z.url({ protocol: /^https?$/ })]), apiKey: z.string().max(500).optional(), clearKey: z.boolean().optional() }).optional(),
  mcpTools: z.record(z.string(), z.object({ exposed: z.boolean(), execute: z.boolean() })).optional(),
  routing: z.record(z.string(), z.array(z.string().max(100)).max(50)).optional(),
});

export const GET = api({ role: "super_admin" }, async () => {
  const [general, ai, mcpTools, routing, secrets] = await Promise.all([getSetting("general"), getSetting("ai"), getSetting("mcpTools"), getSetting("routing"), secretKeys()]);
  return {
    version: VERSION, changelog: changelog(),
    general, ai: { ...ai, hasKey: secrets.has("ai") }, mcpTools, routing, events: EVENTS, defaultModels: DEFAULT_MODEL,
    tools: TOOLS.map((t) => ({ name: t.name, description: t.description, kind: t.kind })),
    plugins: Object.fromEntries(Object.entries(PLUGINS).map(([k, p]) => [k, { label: p.label, secretLabel: p.secretLabel, fields: p.fields }])),
  };
});

export const PUT = api({ role: "super_admin", body }, async ({ body, user, ip }) => {
  if (body.general) {
    const before = await getSetting("general");
    await setSetting("general", body.general);
    if (before.demoMode !== body.general.demoMode) {
      if (!body.general.demoMode) {
        // Leaving demo mode removes the sample records it created.
        await db.alert.deleteMany({ where: { demo: true } });
        await db.knownDevice.deleteMany({ where: { demo: true } });
        await db.memory.deleteMany({ where: { demo: true } });
      }
      resetCollector();
      await tick();
    }
  }
  if (body.ai) {
    const { apiKey, clearKey, ...ai } = body.ai;
    const before = await getSetting("ai");
    await setSetting("ai", ai);
    // A stored key is never sent to a different provider or address than it was saved for.
    if (clearKey || (!apiKey && (before.provider !== ai.provider || before.baseUrl !== ai.baseUrl))) await deleteSecret("ai");
    if (apiKey) await setSecret("ai", apiKey);
  }
  if (body.mcpTools) await setSetting("mcpTools", body.mcpTools);
  if (body.routing) await setSetting("routing", body.routing);
  await audit({ actor: user.username, source: "ui", action: "change_settings", target: Object.keys(body).join(", "), detail: body.general ? JSON.stringify(body.general) : "", ip });
});
