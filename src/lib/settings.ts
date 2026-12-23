import { db } from "./db";
import { decrypt, encrypt } from "./crypto";

export interface General {
  siteName: string;
  timezone: string;
  retentionDays: number;
  maintenance: boolean;
  demoMode: boolean;
}
export type Provider = "none" | "anthropic" | "openai" | "gemini" | "ollama";
export interface AiConfig { provider: Provider; model: string; baseUrl: string }
export type ToolPolicy = Record<string, { exposed: boolean; execute: boolean }>;
/** event type -> channel ids that receive it */
export type Routing = Record<string, string[]>;

const DEFAULTS = {
  general: { siteName: "HomeLab", timezone: "UTC", retentionDays: 30, maintenance: false, demoMode: true } as General,
  ai: { provider: "none", model: "", baseUrl: "" } as AiConfig,
  mcpTools: {} as ToolPolicy,
  routing: {} as Routing,
};
type Keys = keyof typeof DEFAULTS;

export async function getSetting<K extends Keys>(key: K): Promise<(typeof DEFAULTS)[K]> {
  const row = await db.setting.findUnique({ where: { key } });
  return { ...DEFAULTS[key], ...(row ? JSON.parse(row.value) : {}) };
}

export async function setSetting<K extends Keys>(key: K, value: (typeof DEFAULTS)[K]) {
  const json = JSON.stringify(value);
  await db.setting.upsert({ where: { key }, create: { key, value: json }, update: { value: json } });
}

export async function getSecret(key: string): Promise<string | null> {
  const row = await db.secret.findUnique({ where: { key } });
  return row ? decrypt(row.ciphertext, key) : null;
}
export async function setSecret(key: string, value: string) {
  const ciphertext = encrypt(value, key);
  await db.secret.upsert({ where: { key }, create: { key, ciphertext }, update: { ciphertext } });
}
export async function deleteSecret(key: string) {
  await db.secret.deleteMany({ where: { key } });
}
export async function secretKeys(): Promise<Set<string>> {
  return new Set((await db.secret.findMany({ select: { key: true } })).map((s) => s.key));
}
