import { NextResponse } from "next/server";
import { z, ZodError, type ZodType } from "zod";
import { db } from "./db";
import { currentUser, hasRole, type SessionUser } from "./auth";
import type { Role } from "./types";

/** An error whose message is safe to show to the user. */
export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function audit(e: {
  actor: string; source: "ui" | "chat" | "mcp" | "system"; action: string;
  target?: string; detail?: string; ok?: boolean; ip?: string;
}) {
  await db.auditLog.create({ data: { ...e, detail: (e.detail ?? "").slice(0, 1000) } });
}

export const clientIp = (req: Request) => req.headers.get("x-homelab-ip") || "unknown";
export const isHttps = (req: Request) =>
  req.headers.get("x-forwarded-proto")?.split(",")[0].trim() === "https" || (process.env.APP_URL ?? "").startsWith("https://");

/** Blocks cross-site writes: the browser's Origin must be this host (or APP_URL). */
function sameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) return req.headers.get("sec-fetch-site") !== "cross-site";
  let host: string;
  try { host = new URL(origin).host; } catch { return false; }
  const allowed = [req.headers.get("host"), req.headers.get("x-forwarded-host")];
  if (process.env.APP_URL) allowed.push(new URL(process.env.APP_URL).host);
  return allowed.includes(host);
}

type Ctx<B, R extends Role | null> = {
  req: Request;
  ip: string;
  body: B;
  params: Record<string, string>;
  query: URLSearchParams;
  user: R extends null ? null : SessionUser;
};

/**
 * Wraps a route handler with sign-in, role, same-origin and body checks.
 * `role: null` makes the route public.
 */
export function api<R extends Role | null, B = undefined>(
  opts: { role: R; body?: ZodType<B> },
  fn: (c: Ctx<B, R>) => Promise<unknown>,
) {
  return async (req: Request, route: { params: Promise<Record<string, string>> }) => {
    try {
      if (req.method !== "GET" && !sameOrigin(req)) throw new HttpError(403, "Cross-site request blocked");
      const user = opts.role ? await currentUser() : null;
      if (opts.role) {
        if (!user) throw new HttpError(401, "Please sign in");
        if (!hasRole(user.role, opts.role)) throw new HttpError(403, "Your role doesn't allow this");
      }
      let body = undefined as B;
      if (opts.body) {
        if (Number(req.headers.get("content-length") ?? 0) > 4_000_000) throw new HttpError(413, "Request too large");
        body = opts.body.parse(await req.json().catch(() => { throw new HttpError(400, "Invalid JSON"); }));
      }
      const out = await fn({
        req, body, ip: clientIp(req), params: await route.params,
        query: new URL(req.url).searchParams, user: user as Ctx<B, R>["user"],
      });
      return out instanceof Response ? out : NextResponse.json(out ?? { ok: true });
    } catch (e) {
      if (e instanceof HttpError) return NextResponse.json({ error: e.message }, { status: e.status });
      if (e instanceof ZodError) {
        const i = e.issues[0];
        return NextResponse.json({ error: `${i.path.join(".") || "Input"}: ${i.message}` }, { status: 400 });
      }
      console.error(`${req.method} ${new URL(req.url).pathname}`, e);
      return NextResponse.json({ error: "Something went wrong. Check the server log." }, { status: 500 });
    }
  };
}

export const zPassword = z.string().min(12, "Use at least 12 characters").max(200);
export const zUsername = z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{2,40}$/, "Use 2-40 letters, digits, dot, dash or underscore");
export const zRole = z.enum(["super_admin", "operator", "viewer"]);
export const zMac = z.string().toLowerCase().regex(/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/, "Invalid MAC address");
