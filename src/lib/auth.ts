import { hash, verify } from "@node-rs/argon2";
import { cookies } from "next/headers";
import { db } from "./db";
import { randomToken, sha256 } from "./crypto";
import type { Role } from "./types";

export const COOKIE = "homelab_session";
const SESSION_DAYS = 7;
const RANK: Record<Role, number> = { viewer: 1, operator: 2, super_admin: 3 };

export interface SessionUser {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  totpEnabled: boolean;
}

export const hasRole = (role: Role, needed: Role) => RANK[role] >= RANK[needed];

// Argon2id, OWASP baseline parameters.
export const hashPassword = (p: string) => hash(p, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
let dummy: Promise<string> | null = null;
/** Always does the same work, so response time doesn't reveal whether a user exists. */
export async function checkPassword(stored: string | null, password: string) {
  const ok = await verify(stored ?? (await (dummy ??= hashPassword(randomToken()))), password);
  return ok && stored !== null;
}

export async function createSession(userId: string, meta: { ip: string; userAgent: string; secure: boolean }) {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await db.session.create({
    data: { tokenHash: sha256(token), userId, ip: meta.ip, userAgent: meta.userAgent.slice(0, 200), expiresAt },
  });
  (await cookies()).set(COOKIE, token, {
    httpOnly: true, sameSite: "lax", secure: meta.secure, path: "/", expires: expiresAt,
  });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await db.session.deleteMany({ where: { tokenHash: sha256(token) } });
  jar.delete(COOKIE);
}

/** Signs a user out everywhere, optionally keeping the current session. */
export async function revokeSessions(userId: string, keepCurrent = false) {
  const token = keepCurrent ? (await cookies()).get(COOKIE)?.value : undefined;
  await db.session.deleteMany({ where: { userId, ...(token ? { NOT: { tokenHash: sha256(token) } } : {}) } });
}

export async function currentUser(): Promise<SessionUser | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const s = await db.session.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
  if (!s || s.expiresAt < new Date() || s.user.disabled) return null;
  const { id, username, displayName, role, totpEnabled } = s.user;
  return { id, username, displayName, role: role as Role, totpEnabled };
}
