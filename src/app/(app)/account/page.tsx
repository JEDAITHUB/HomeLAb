"use client";
import { useState, type FormEvent } from "react";
import { change, send, useSession } from "@/lib/client";
import { Badge, Button, Card, Field, Input, Page } from "@/components/ui";

const ROLE = { super_admin: "Super Admin", operator: "Operator", viewer: "Viewer" };
const form = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>; };

export default function AccountPage() {
  const s = useSession();
  const [totp, setTotp] = useState(s.totpEnabled), [pair, setPair] = useState<{ secret: string; qr: string } | null>(null);
  return (
    <Page title="Your account">
      <p className="text-muted">Signed in as <b className="text-ink">{s.username}</b>, {ROLE[s.role]}.</p>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Password">
          <form className="space-y-3" onSubmit={async (e) => { const el = e.currentTarget, f = form(e); if (await change(send("POST", "/api/account/password", { current: f.current, next: f.next }), "Password changed. Other sessions were signed out.")) el.reset(); }}>
            <Field label="Current password"><Input name="current" type="password" autoComplete="current-password" required /></Field>
            <Field label="New password" hint="At least 12 characters"><Input name="next" type="password" autoComplete="new-password" minLength={12} required /></Field>
            <Button type="submit" variant="primary">Change password</Button>
          </form>
        </Card>
        <Card title="Two-factor sign-in" action={<Badge tone={totp ? "good" : "warn"}>{totp ? "On" : "Off"}</Badge>}>
          {totp ? (
            <form className="space-y-3" onSubmit={async (e) => { if (await change(send("POST", "/api/account/totp", { op: "disable", password: form(e).password }), "Two-factor sign-in is off")) setTotp(false); }}>
              <p className="text-muted">You need a code from your authenticator app each time you sign in.</p><Field label="Password"><Input name="password" type="password" autoComplete="current-password" required /></Field><Button type="submit" variant="danger">Turn off</Button>
            </form>
          ) : pair ? (
            <form className="space-y-3" onSubmit={async (e) => { if (await change(send("POST", "/api/account/totp", { op: "confirm", code: form(e).code }), "Two-factor sign-in is on")) { setTotp(true); setPair(null); } }}>
              <p className="text-muted">Scan this with your authenticator app, then enter the code it shows.</p>
              {/* eslint-disable-next-line @next/next/no-img-element -- data URL */}
              <img src={pair.qr} alt="Authenticator QR code" width={180} height={180} className="rounded-md bg-white" /><p className="break-all font-mono text-xs">{pair.secret}</p>
              <Field label="6-digit code"><Input name="code" inputMode="numeric" pattern="\d{6}" autoComplete="one-time-code" required /></Field><Button type="submit" variant="primary">Turn on</Button>
            </form>
          ) : (
            <form className="space-y-3" onSubmit={async (e) => { const r = await change(send<{ secret: string; qr: string; message?: string }>("POST", "/api/account/totp", { op: "begin", password: form(e).password })); if (r) setPair(r); }}>
              <p className="text-muted">Add a second step with any authenticator app.</p><Field label="Password"><Input name="password" type="password" autoComplete="current-password" required /></Field><Button type="submit" variant="primary">Set up</Button>
            </form>
          )}
        </Card>
      </div>
    </Page>
  );
}
