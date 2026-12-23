"use client";
import { Network } from "lucide-react";
import { useState, type FormEvent } from "react";
import { send } from "@/lib/client";
import { Button, Field, Input } from "./ui";

export function AuthForm({ setup, needsCode, siteName }: { setup: boolean; needsCode: boolean; siteName: string }) {
  const [error, setError] = useState(""), [busy, setBusy] = useState(false), [totp, setTotp] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    if (setup && f.password !== f.confirm) return setError("The passwords don't match");
    setBusy(true);
    setError("");
    try {
      const r = await send<{ totpRequired?: boolean }>("POST", setup ? "/api/auth/setup" : "/api/auth/login",
        setup ? { username: f.username, password: f.password, setupToken: f.setupToken ?? "" } : { username: f.username, password: f.password, code: f.code ?? "" });
      if (r.totpRequired) { setTotp(true); setBusy(false); return; }
      window.location.assign("/");
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-xl border border-line bg-surface p-6">
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-lg bg-[#006fff] text-white"><Network size={20} /></span>
          <div>
            <h1 className="text-base font-semibold">{siteName}</h1>
            <p className="text-muted">{setup ? "Create the first Super Admin account" : "Sign in to continue"}</p>
          </div>
        </div>
        <Field label="Username"><Input name="username" autoComplete="username" autoFocus required readOnly={totp} /></Field>
        <Field label="Password" hint={setup ? "At least 12 characters" : undefined}>
          <Input name="password" type="password" autoComplete={setup ? "new-password" : "current-password"} minLength={setup ? 12 : undefined} required readOnly={totp} />
        </Field>
        {setup && <Field label="Repeat password"><Input name="confirm" type="password" autoComplete="new-password" required /></Field>}
        {setup && needsCode && <Field label="Setup code" hint="Printed by the installer"><Input name="setupToken" autoComplete="off" required /></Field>}
        {totp && <Field label="6-digit code" hint="From your authenticator app"><Input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" autoFocus required /></Field>}
        {error && <p role="alert" className="rounded-md bg-bad-soft px-3 py-2 text-bad">{error}</p>}
        <Button type="submit" variant="primary" className="w-full" disabled={busy}>{busy ? "Please wait…" : setup ? "Create account" : "Sign in"}</Button>
      </form>
    </main>
  );
}
