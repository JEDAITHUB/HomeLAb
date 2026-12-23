import { db } from "./db";
import { getSecret, getSetting } from "./settings";
import type { EventType, Severity } from "./types";

export interface Notice { event: string; severity: Severity; title: string; body: string }
type Config = Record<string, string>;
export interface ChannelPlugin {
  label: string;
  secretLabel: string;
  fields: { key: string; label: string; placeholder?: string; options?: string[] }[];
  send(n: Notice, config: Config, secret: string | null): Promise<void>;
}

async function post(url: string, init: RequestInit) {
  if (!/^https?:\/\//.test(url)) throw new Error("The URL must start with http:// or https://");
  const res = await fetch(url, { ...init, method: "POST", signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

/** To add a channel type, add an entry here. The settings page builds its form from `fields`. */
export const PLUGINS: Record<string, ChannelPlugin> = {
  whatsapp: {
    label: "WhatsApp",
    secretLabel: "Access token",
    fields: [
      { key: "format", label: "Provider", options: ["meta", "generic"] },
      { key: "url", label: "API endpoint", placeholder: "https://graph.facebook.com/v23.0/<phone-number-id>/messages" },
      { key: "recipients", label: "Recipients, comma separated", placeholder: "15550123456" },
    ],
    async send(n, c, token) {
      const to = (c.recipients ?? "").split(",").map((s) => s.trim()).filter(Boolean);
      if (!to.length) throw new Error("Add at least one recipient");
      const text = `[${n.severity.toUpperCase()}] ${n.title}\n${n.body}`.trim();
      for (const r of to) {
        await post(c.url, {
          headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify(c.format === "generic" ? { to: r, message: text } : { messaging_product: "whatsapp", to: r, type: "text", text: { body: text } }),
        });
      }
    },
  },
  webhook: {
    label: "Webhook",
    secretLabel: "Bearer token (optional)",
    fields: [
      { key: "format", label: "Format", options: ["json", "discord", "slack", "ntfy", "gotify"] },
      { key: "url", label: "URL", placeholder: "https://ntfy.example.com/homelab" },
    ],
    async send(n, c, token) {
      const text = `${n.title}\n${n.body}`.trim();
      const auth: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
      if (c.format === "ntfy") {
        // HTTP headers only carry Latin-1, so keep the title in the body.
        return post(c.url, { headers: { ...auth, Priority: { info: "3", warning: "4", critical: "5" }[n.severity] }, body: text });
      }
      const body =
        c.format === "discord" ? { content: `**${n.title}**\n${n.body}`.slice(0, 1900), allowed_mentions: { parse: [] } }
        : c.format === "slack" ? { text }
        : c.format === "gotify" ? { title: n.title, message: n.body || n.title, priority: { info: 3, warning: 6, critical: 9 }[n.severity] }
        : { ...n, source: "homelab", at: new Date().toISOString() };
      return post(c.url, { headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    },
  },
};

const LEVEL: Record<string, number> = { info: 0, warning: 1, critical: 2 };

export function windowActive(w: { startsAt: Date; endsAt: Date; repeat: string }, now = new Date()): boolean {
  if (now < w.startsAt) return false;
  if (w.repeat === "none") return now < w.endsAt;
  const period = w.repeat === "daily" ? 86_400_000 : 7 * 86_400_000;
  return (now.getTime() - w.startsAt.getTime()) % period < w.endsAt.getTime() - w.startsAt.getTime();
}

export async function sendVia(channelId: string, n: Notice) {
  const ch = await db.notificationChannel.findUniqueOrThrow({ where: { id: channelId } });
  const plugin = PLUGINS[ch.type];
  if (!plugin) throw new Error(`Unknown channel type ${ch.type}`);
  await plugin.send(n, JSON.parse(ch.config), await getSecret(`channel:${ch.id}`));
}

/** Records an alert in the app, then sends it to the channels routed for its event. */
export async function raiseAlert(event: EventType, severity: Severity, title: string, body: string, dedupeKey: string) {
  if (await db.alert.findFirst({ where: { dedupeKey, ackAt: null }, select: { id: true } })) return;
  const general = await getSetting("general");
  await db.alert.create({ data: { event, severity, title, body, dedupeKey, demo: general.demoMode } });
  if (general.demoMode || general.maintenance) return; // demo alerts never leave the app
  if ((await db.muteWindow.findMany()).some((w) => windowActive(w))) return;

  const ids = (await getSetting("routing"))[event] ?? [];
  const channels = await db.notificationChannel.findMany({ where: { id: { in: ids }, enabled: true } });
  await Promise.all(channels.filter((c) => LEVEL[severity] >= LEVEL[c.minSeverity]).map((c) =>
    sendVia(c.id, { event, severity, title, body }).catch((e) => console.error(`Notification via "${c.name}" failed: ${(e as Error).message}`))));
}
