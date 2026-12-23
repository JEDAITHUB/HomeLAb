import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

let cached: Buffer | null = null;

export function parseKey(raw: string): Buffer {
  const v = raw.trim();
  const key = /^[0-9a-f]{64}$/i.test(v) ? Buffer.from(v, "hex") : Buffer.from(v, "base64");
  if (key.length !== 32) throw new Error("HOMELAB_ENCRYPTION_KEY must be 32 bytes, base64 or hex encoded");
  return key;
}

function masterKey(): Buffer {
  if (cached) return cached;
  if (process.env.HOMELAB_ENCRYPTION_KEY) return (cached = parseKey(process.env.HOMELAB_ENCRYPTION_KEY));
  const dir = path.resolve(/* turbopackIgnore: true */ process.env.DATA_DIR || "./data");
  const file = path.join(dir, "secret.key");
  fs.mkdirSync(dir, { recursive: true });
  try {
    // "wx" fails if the file exists, so an existing key is never replaced.
    fs.writeFileSync(file, crypto.randomBytes(32).toString("base64") + "\n", { flag: "wx", mode: 0o600 });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  }
  return (cached = parseKey(fs.readFileSync(file, "utf8")));
}

/** AES-256-GCM. `context` is authenticated, so a ciphertext can't be moved to another record. */
export function encrypt(plain: string, context: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", masterKey(), iv);
  c.setAAD(Buffer.from(context));
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), body.toString("base64")].join(".");
}

export function decrypt(token: string, context: string): string {
  const [v, iv, tag, body] = token.split(".");
  if (v !== "v1" || !iv || !tag || body === undefined) throw new Error("Unknown secret format");
  const d = crypto.createDecipheriv("aes-256-gcm", masterKey(), Buffer.from(iv, "base64"), { authTagLength: 16 });
  d.setAAD(Buffer.from(context));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(body, "base64")), d.final()]).toString("utf8");
}

export const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString("base64url");

export function safeEqual(a: string, b: string) {
  return crypto.timingSafeEqual(Buffer.from(sha256(a)), Buffer.from(sha256(b)));
}
