"use client";
import { Copy, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { mutate } from "swr";
import { change, copyText, fmtAgo, fmtTime, send, toast, useApi, useSession } from "@/lib/client";
import { ChecksTab } from "./checks-tab";
import { Badge, Button, Card, Drawer, Field, IconButton, Input, Loading, Page, Segmented, Select, Status, Table, Toggle } from "../ui";

interface General { siteName: string; timezone: string; retentionDays: number; maintenance: boolean; demoMode: boolean }
interface Plugin { label: string; secretLabel: string; fields: { key: string; label: string; placeholder?: string; options?: string[] }[] }
interface SettingsData {
  version: string;
  changelog: { version: string; date: string; changes: string[] }[];
  general: General;
  ai: { provider: string; model: string; baseUrl: string; hasKey: boolean };
  mcpTools: Record<string, { exposed: boolean; execute: boolean }>;
  routing: Record<string, string[]>;
  events: Record<string, string>;
  defaultModels: Record<string, string>;
  tools: { name: string; description: string; kind: "read" | "memory" | "write" }[];
  plugins: Record<string, Plugin>;
}
const URL_ = "/api/settings";
const TABS = [["general", "General"], ["integrations", "Integrations"], ["checks", "Checks"], ["ai", "AI"], ["mcp", "MCP"], ["notifications", "Notifications"], ["users", "Users"], ["audit", "Audit log"]] as const;
const save = (body: object, ok = "Settings saved") => change(send("PUT", URL_, body), ok, URL_);
const form = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>; };

export function SettingsView() {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("general");
  const { data, error } = useApi<SettingsData>(URL_);
  return (
    <Page title="Settings">
      <Segmented label="Section" value={tab} onChange={setTab} options={TABS} />
      {!data ? <Loading error={error} /> : tab === "general" ? <GeneralTab d={data} /> : tab === "integrations" ? <IntegrationsTab d={data} /> : tab === "checks" ? <ChecksTab /> : tab === "ai" ? <AiTab key={data.ai.provider} d={data} /> : tab === "mcp" ? <McpTab d={data} /> : tab === "notifications" ? <NotificationsTab d={data} /> : tab === "users" ? <UsersTab /> : <AuditTab />}
    </Page>
  );
}

const Option = ({ title, text, ...t }: { title: string; text: string; checked: boolean; onChange: (v: boolean) => void }) => (
  <div className="flex items-center justify-between gap-6 border-t border-line py-3"><div><p className="font-medium">{title}</p><p className="text-muted">{text}</p></div><Toggle label={title} {...t} /></div>
);

function GeneralTab({ d }: { d: SettingsData }) {
  const [g, setG] = useState(d.general);
  const flip = async (patch: Partial<General>, ok: string) => { const next = { ...d.general, ...patch }; if (await save({ general: next }, ok)) setG({ ...g, ...patch }); };
  return (
    <div className="max-w-2xl space-y-4">
    <Card title="General">
      <form className="mb-5 grid gap-4 sm:grid-cols-2" onSubmit={async (e) => { e.preventDefault(); if (await save({ general: g })) window.location.reload(); }}>
        <Field label="Site name"><Input value={g.siteName} maxLength={40} required onChange={(e) => setG({ ...g, siteName: e.target.value })} /></Field>
        <Field label="Timezone"><Select value={g.timezone} onChange={(e) => setG({ ...g, timezone: e.target.value })}>{["UTC", ...Intl.supportedValuesOf("timeZone").filter((t) => t !== "UTC")].map((t) => <option key={t}>{t}</option>)}</Select></Field>
        <Field label="Keep history for (days)"><Input type="number" min={1} max={730} value={g.retentionDays} onChange={(e) => setG({ ...g, retentionDays: Number(e.target.value) })} /></Field>
        <div className="flex items-end"><Button type="submit" variant="primary" className="h-9">Save</Button></div>
      </form>
      <Option title="Demo data" text="Show a simulated home lab. Turning this off removes the sample alerts, devices and notes, then reads your integrations." checked={d.general.demoMode} onChange={(demoMode) => flip({ demoMode }, demoMode ? "Demo data is on" : "Now reading your real integrations")} />
      <Option title="Maintenance mode" text="Alerts still appear in the app, but no notifications are sent." checked={d.general.maintenance} onChange={(maintenance) => flip({ maintenance }, maintenance ? "Maintenance mode is on" : "Maintenance mode is off")} />
    </Card>
    <Card title="Version" action={<Badge tone="accent">HomeLab {d.version}</Badge>}>
      {!d.changelog.length && <p className="text-muted">The list of changes isn&apos;t available.</p>}
      {d.changelog.map((r) => (
        <details key={r.version} open={r.version === d.version} className="border-t border-line py-3">
          <summary className="cursor-pointer font-medium">{r.version} <span className="font-normal text-muted">{r.date}</span></summary>
          <ul className="mt-2 list-disc space-y-1 pl-5">{r.changes.map((c) => <li key={c}>{c}</li>)}</ul>
        </details>
      ))}
    </Card>
    </div>
  );
}

// ----------------------------------------------------------- integrations

interface Integration { id: string; type: string; name: string; url: string; config: Record<string, string>; verifyTls: boolean; enabled: boolean; hasSecret: boolean; lastSyncAt: string | null; lastError: string | null }
const TYPES: Record<string, { label: string; url: string; secret: string; fields: [key: string, label: string, placeholder: string][] }> = {
  unifi: { label: "UniFi Controller", url: "https://192.168.1.1", secret: "API key", fields: [["site", "Site ID", "default"]] },
  proxmox: { label: "Proxmox VE", url: "https://192.168.1.10:8006", secret: "Token secret", fields: [["tokenId", "Token ID", "homelab@pve!dashboard"]] },
  docker: { label: "Docker host (socket proxy)", url: "http://192.168.1.20:2375", secret: "", fields: [] },
  adguard: { label: "AdGuard Home", url: "http://192.168.1.2", secret: "Password", fields: [["username", "Username", "admin"]] },
  pihole: { label: "Pi-hole 6", url: "http://192.168.1.2", secret: "App password", fields: [] },
};

function IntegrationsTab({ d }: { d: SettingsData }) {
  const { data, error } = useApi<Integration[]>("/api/integrations", { refreshInterval: 10_000 });
  const [edit, setEdit] = useState<Integration | "new" | null>(null);
  if (!data) return <Loading error={error} />;
  const working = data.filter((i) => i.enabled && i.lastSyncAt && !i.lastError);
  return (
    <div className="space-y-4">
    {d.general.demoMode && working.length > 0 && (
      <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-good-soft p-4">
        <div><p className="font-medium">{working.map((i) => i.name).join(", ")} connected. HomeLab is still showing demo data.</p><p className="text-muted">Switching removes the sample alerts, devices and notes. After that, buttons act on your real equipment.</p></div>
        <Button variant="primary" onClick={() => save({ general: { ...d.general, demoMode: false } }, "Now reading your real integrations")}>Show my real network</Button>
      </div>
    )}
    <Card title="Integrations" flush action={<Button variant="primary" onClick={() => setEdit("new")}><Plus size={14} />Add integration</Button>}>
      <Table head={["Name", "Type", "Address", "Status", "Last sync", ""]} empty={!data.length && "Nothing connected yet. Add your UniFi gateway to start."}>
        {data.map((i) => <tr key={i.id}><td className="font-medium">{i.name}</td><td>{TYPES[i.type]?.label}</td><td className="font-mono text-xs">{i.url}</td><td className="!whitespace-normal">{!i.enabled ? <Badge>Off</Badge> : i.lastError ? <span className="text-bad">{i.lastError}</span> : <Status up={i.lastSyncAt ? true : null} text={i.lastSyncAt ? "Working" : "Not read yet"} />}</td><td>{fmtAgo(i.lastSyncAt)}</td>
          <td className="text-right"><Button onClick={() => setEdit(i)}>Edit</Button><IconButton label={`Remove ${i.name}`} onClick={() => { if (window.confirm(`Remove ${i.name} and its saved credential?`)) void change(send("DELETE", `/api/integrations?id=${i.id}`), "Integration removed", "/api/integrations"); }}><Trash2 size={15} /></IconButton></td></tr>)}
      </Table>
      {edit && <IntegrationForm key={edit === "new" ? "new" : edit.id} i={edit === "new" ? null : edit} onClose={() => setEdit(null)} />}
    </Card>
    </div>
  );
}

function IntegrationForm({ i, onClose }: { i: Integration | null; onClose: () => void }) {
  const [type, setType] = useState(i?.type ?? "unifi"), [tls, setTls] = useState(i?.verifyTls ?? true), [on, setOn] = useState(i?.enabled ?? true), [busy, setBusy] = useState(false);
  const t = TYPES[type];
  async function submit(e: FormEvent<HTMLFormElement>) {
    const f = form(e), testOnly = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "test";
    const body = { id: i?.id, type, name: f.name, url: f.url, config: Object.fromEntries(t.fields.map(([k]) => [k, f[k] ?? ""])), secret: f.secret || undefined, verifyTls: tls, enabled: on, testOnly };
    setBusy(true);
    const r = await change(send("POST", "/api/integrations", body), testOnly ? undefined : "Integration saved", "/api/integrations");
    setBusy(false);
    if (r && !testOnly) onClose();
  }
  return (
    <Drawer title={i ? `Edit ${i.name}` : "Add an integration"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4 p-4" key={type}>
        <Field label="Type"><Select value={type} disabled={!!i} onChange={(e) => setType(e.target.value)}>{Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select></Field>
        <Field label="Name"><Input name="name" required maxLength={60} defaultValue={i?.name ?? t.label} /></Field>
        <Field label="Address"><Input name="url" type="url" required defaultValue={i?.url} placeholder={t.url} /></Field>
        {t.fields.map(([k, label, ph]) => <Field key={k} label={label}><Input name={k} defaultValue={i?.config[k] ?? (k === "site" ? "default" : "")} placeholder={ph} /></Field>)}
        {t.secret && <Field label={t.secret} hint={i?.hasSecret ? "Saved and encrypted. Leave empty to keep it." : "Stored encrypted."}><Input name="secret" type="password" autoComplete="off" placeholder={i?.hasSecret ? "••••••••" : ""} /></Field>}
        {type === "docker" && <p className="rounded-md bg-warn-soft p-3">Use a Docker socket proxy, never the raw Docker socket. The setup is in docs/INTEGRATIONS.md.</p>}
        <div className="flex items-center justify-between"><div><p>Verify the TLS certificate</p><p className="text-xs text-muted">Turn off only for a self-signed certificate on your own network.</p></div><Toggle label="Verify the TLS certificate" checked={tls} onChange={setTls} /></div>
        <div className="flex items-center justify-between"><p>Enabled</p><Toggle label="Enabled" checked={on} onChange={setOn} /></div>
        <div className="flex gap-2"><Button type="submit" name="mode" value="save" variant="primary" disabled={busy}>Save</Button><Button type="submit" name="mode" value="test" disabled={busy}>{busy ? "Working…" : "Test connection"}</Button></div>
      </form>
    </Drawer>
  );
}

// --------------------------------------------------------------------- AI

function AiTab({ d }: { d: SettingsData }) {
  const [provider, setProvider] = useState(d.ai.provider), same = provider === d.ai.provider;
  const base: Record<string, string> = { anthropic: "https://api.anthropic.com", openai: "https://api.openai.com/v1", gemini: "https://generativelanguage.googleapis.com/v1beta/openai", ollama: "http://192.168.1.20:11434/v1" };
  return (
    <Card title="AI assistant" className="max-w-2xl">
      <form className="space-y-4" key={provider} onSubmit={(e) => { const f = form(e); void save({ ai: { provider, model: f.model ?? "", baseUrl: f.baseUrl ?? "", apiKey: f.apiKey || undefined } }); }}>
        <Field label="Provider"><Select value={provider} onChange={(e) => setProvider(e.target.value)}><option value="none">None (basic keyword answers)</option><option value="anthropic">Anthropic (Claude)</option><option value="openai">OpenAI</option><option value="gemini">Google (Gemini)</option><option value="ollama">Ollama or another OpenAI-compatible server</option></Select></Field>
        {provider !== "none" && <>
          <Field label="Model" hint={provider === "anthropic" ? `Leave empty for ${d.defaultModels.anthropic}` : "The model must support tool calling"}><Input name="model" required={provider !== "anthropic"} defaultValue={same ? d.ai.model : d.defaultModels[provider]} placeholder={d.defaultModels[provider] || "Model name"} /></Field>
          <Field label="API address" hint="Leave empty for the provider's default"><Input name="baseUrl" type="url" required={provider === "ollama"} defaultValue={same ? d.ai.baseUrl : ""} placeholder={base[provider]} /></Field>
          <Field label="API key" hint={same && d.ai.hasKey ? "Saved and encrypted. Leave empty to keep it. Changing the provider or address clears it." : provider === "ollama" ? "Usually not needed." : "Stored encrypted."}><Input name="apiKey" type="password" autoComplete="off" placeholder={same && d.ai.hasKey ? "••••••••" : ""} /></Field>
          {provider !== "ollama" && <p className="rounded-md bg-warn-soft p-3">Questions, and whatever the assistant looks up to answer them, are sent to this provider. That can include device names, IP addresses, visited domains and logs. Use Ollama to keep everything at home.</p>}
        </>}
        <Button type="submit" variant="primary">Save</Button>
      </form>
    </Card>
  );
}

// -------------------------------------------------------------------- MCP

interface Token { id: string; name: string; prefix: string; canWrite: boolean; ipAllowlist: string; createdAt: string; lastUsedAt: string | null; revokedAt: string | null }

const CopyRow = ({ what, text }: { what: string; text: string }) => (
  <div className="mt-2 flex items-center gap-2"><code className="min-w-0 flex-1 break-all font-mono text-xs">{text}</code><Button aria-label={`Copy ${what.toLowerCase()}`} onClick={async () => (await copyText(text)) ? toast(`${what} copied`) : toast(`Select the ${what.toLowerCase()} and copy it by hand`, true)}><Copy size={14} />Copy</Button></div>
);

function McpTab({ d }: { d: SettingsData }) {
  const { data: tokens } = useApi<Token[]>("/api/tokens"), [write, setWrite] = useState(false), [fresh, setFresh] = useState("");
  const policy = (n: string) => d.mcpTools[n] ?? { exposed: true, execute: false };
  const set = (n: string, p: Partial<{ exposed: boolean; execute: boolean }>) => save({ mcpTools: { ...d.mcpTools, [n]: { ...policy(n), ...p } } });
  return (
    <div className="space-y-4">
      <Card title="Access tokens" flush>
        <p className="px-4 pb-3 text-muted">MCP address: <code className="font-mono text-ink">{window.location.origin}/api/mcp</code>. Setup steps for each client are in docs/MCP_SETUP.md.</p>
        {fresh && <div className="mx-4 mb-4 rounded-md bg-good-soft p-3"><p className="font-medium">Copy this token now. It won&apos;t be shown again.</p><CopyRow what="Token" text={fresh} />
          <p className="mt-4 font-medium">Or connect Claude Code with this command</p><p className="text-muted">Run it in a terminal on the computer that has Claude Code, then start a new session. It contains the token, so don&apos;t share it. Other apps are covered in docs/MCP_SETUP.md.</p>
          <CopyRow what="Command" text={`claude mcp add --scope user --transport http homelab ${window.location.origin}/api/mcp --header "Authorization: Bearer ${fresh}"`} />
          <p className="mt-2 text-xs text-muted">No <code className="font-mono">claude</code> command? With Node.js installed, replace that first word with <code className="font-mono">npx -y &quot;@anthropic-ai/claude-code&quot;</code> (in PowerShell, <code className="font-mono">npx.cmd</code>).</p>
          <Button className="mt-3" onClick={() => setFresh("")}>Done</Button></div>}
        <form className="grid items-end gap-3 px-4 pb-4 sm:grid-cols-[1fr_1fr_auto_auto]" onSubmit={async (e) => { const el = e.currentTarget, f = form(e), r = await change(send<{ token: string; message?: string }>("POST", "/api/tokens", { name: f.name, ipAllowlist: f.ips ?? "", canWrite: write }), "Token created", "/api/tokens"); if (r) { setFresh(r.token); el.reset(); } }}>
          <Field label="Name"><Input name="name" required maxLength={60} placeholder="Claude Desktop" /></Field><Field label="Allowed IPs or ranges"><Input name="ips" placeholder="Any, or 192.168.1.0/24" /></Field>
          <div className="flex h-9 items-center gap-2"><Toggle label="Allow changes" checked={write} onChange={setWrite} />Allow changes</div><Button type="submit" variant="primary" className="h-9">Create token</Button>
        </form>
        <Table head={["Name", "Token", "Access", "Allowed IPs", "Last used", ""]} empty={!!tokens && !tokens.length && "No tokens yet."}>
          {tokens?.map((t) => <tr key={t.id} className={t.revokedAt ? "text-muted" : ""}><td className="font-medium">{t.name}</td><td className="font-mono text-xs">{t.prefix}…</td><td><Badge tone={t.canWrite ? "warn" : "good"}>{t.canWrite ? "Can change" : "Read-only"}</Badge></td><td>{t.ipAllowlist || "Any"}</td><td>{fmtAgo(t.lastUsedAt)}</td><td className="text-right">{t.revokedAt ? "Revoked" : <Button onClick={() => change(send("DELETE", `/api/tokens?id=${t.id}`), "Token revoked", "/api/tokens")}>Revoke</Button>}</td></tr>)}
        </Table>
      </Card>
      <Card title="Tools" flush>
        <p className="px-4 pb-3 text-muted">A tool that changes something runs only if it is allowed here and the token allows changes. MCP clients don&apos;t get the approval card that chat has.</p>
        <Table head={["Tool", "What it does", "Visible", "Allowed to run"]}>
          {d.tools.map((t) => <tr key={t.name}><td className="font-mono text-xs">{t.name}</td><td className="!whitespace-normal text-muted">{t.description}</td><td><Toggle label={`Show ${t.name}`} checked={policy(t.name).exposed} onChange={(exposed) => set(t.name, { exposed })} /></td><td>{t.kind === "read" ? <span className="text-muted">Read-only</span> : <Toggle label={`Let ${t.name} run`} checked={policy(t.name).execute} onChange={(execute) => set(t.name, { execute })} />}</td></tr>)}
        </Table>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------- notifications

interface Channel { id: string; type: string; name: string; config: Record<string, string>; minSeverity: string; enabled: boolean; hasSecret: boolean }
interface Mute { id: string; name: string; startsAt: string; endsAt: string; repeat: string }

function NotificationsTab({ d }: { d: SettingsData }) {
  const { timezone } = useSession();
  const { data: channels } = useApi<Channel[]>("/api/channels"), { data: mutes } = useApi<Mute[]>("/api/mutes"), [edit, setEdit] = useState<Channel | "new" | null>(null);
  const route = (ev: string, id: string, on: boolean) => { const cur = d.routing[ev] ?? []; return save({ routing: { ...d.routing, [ev]: on ? [...cur, id] : cur.filter((x) => x !== id) } }, "Routing saved"); };
  return (
    <div className="space-y-4">
      <Card title="Channels" flush action={<Button variant="primary" onClick={() => setEdit("new")}><Plus size={14} />Add channel</Button>}>
        <Table head={["Name", "Type", "Sends from", "Status", ""]} empty={!!channels && !channels.length && "Alerts always appear in the app. Add WhatsApp or a webhook to send them elsewhere."}>
          {channels?.map((c) => <tr key={c.id}><td className="font-medium">{c.name}</td><td>{d.plugins[c.type]?.label}{c.type === "webhook" && ` (${c.config.format})`}</td><td>{c.minSeverity}</td><td>{c.enabled ? <Badge tone="good">On</Badge> : <Badge>Off</Badge>}</td><td className="text-right"><Button onClick={() => change(send("PUT", "/api/channels", { id: c.id }))}>Test</Button> <Button onClick={() => setEdit(c)}>Edit</Button><IconButton label={`Remove ${c.name}`} onClick={() => { if (window.confirm(`Remove ${c.name}?`)) void change(send("DELETE", `/api/channels?id=${c.id}`), "Channel removed", "/api/channels"); }}><Trash2 size={15} /></IconButton></td></tr>)}
        </Table>
      </Card>
      <Card title="What goes where" flush>
        <Table head={["Event", "In the app", ...(channels ?? []).map((c) => c.name)]}>
          {Object.entries(d.events).map(([ev, label]) => <tr key={ev}><td>{label}</td><td className="text-muted">Always</td>{channels?.map((c) => <td key={c.id}><input type="checkbox" className="size-4 accent-[#006fff]" aria-label={`Send "${label}" to ${c.name}`} checked={(d.routing[ev] ?? []).includes(c.id)} onChange={(e) => void route(ev, c.id, e.target.checked)} /></td>)}</tr>)}
        </Table>
      </Card>
      <Card title="Mute windows" flush>
        <p className="px-4 pb-3 text-muted">Nothing is sent during these times. Alerts still appear in the app. Times you enter use this browser&apos;s clock.</p>
        <form className="grid items-end gap-3 px-4 pb-4 sm:grid-cols-[1fr_auto_auto_auto_auto]" onSubmit={async (e) => { const el = e.currentTarget, f = form(e); if (await change(send("POST", "/api/mutes", { name: f.name, startsAt: new Date(f.from).toISOString(), endsAt: new Date(f.to).toISOString(), repeat: f.repeat }), "Mute window added", "/api/mutes")) el.reset(); }}>
          <Field label="Name"><Input name="name" required maxLength={60} placeholder="Sunday patching" /></Field><Field label="From"><Input name="from" type="datetime-local" required /></Field><Field label="To"><Input name="to" type="datetime-local" required /></Field>
          <Field label="Repeat"><Select name="repeat"><option value="none">Once</option><option value="daily">Daily</option><option value="weekly">Weekly</option></Select></Field><Button type="submit" className="h-9">Add window</Button>
        </form>
        <Table head={["Name", "From", "To", "Repeat", ""]} empty={!!mutes && !mutes.length && "No mute windows."}>{mutes?.map((m) => <tr key={m.id}><td className="font-medium">{m.name}</td><td>{fmtTime(m.startsAt, timezone)}</td><td>{fmtTime(m.endsAt, timezone)}</td><td>{{ none: "Once", daily: "Daily", weekly: "Weekly" }[m.repeat]}</td><td className="text-right"><IconButton label={`Remove ${m.name}`} onClick={() => change(send("DELETE", `/api/mutes?id=${m.id}`), "Mute window removed", "/api/mutes")}><Trash2 size={15} /></IconButton></td></tr>)}</Table>
      </Card>
      {edit && <ChannelForm key={edit === "new" ? "new" : edit.id} c={edit === "new" ? null : edit} plugins={d.plugins} onClose={() => setEdit(null)} />}
    </div>
  );
}

function ChannelForm({ c, plugins, onClose }: { c: Channel | null; plugins: Record<string, Plugin>; onClose: () => void }) {
  const [type, setType] = useState(c?.type ?? "whatsapp"), [on, setOn] = useState(c?.enabled ?? true), p = plugins[type];
  return (
    <Drawer title={c ? `Edit ${c.name}` : "Add a channel"} onClose={onClose}>
      <form key={type} className="space-y-4 p-4" onSubmit={async (e) => { const f = form(e); if (await change(send("POST", "/api/channels", { id: c?.id, type, name: f.name, config: Object.fromEntries(p.fields.map((x) => [x.key, f[x.key] ?? ""])), secret: f.secret || undefined, minSeverity: f.minSeverity, enabled: on }), "Channel saved", "/api/channels")) onClose(); }}>
        <Field label="Type"><Select value={type} disabled={!!c} onChange={(e) => setType(e.target.value)}>{Object.entries(plugins).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select></Field>
        <Field label="Name"><Input name="name" required maxLength={60} defaultValue={c?.name ?? p.label} /></Field>
        {p.fields.map((x) => <Field key={x.key} label={x.label}>{x.options ? <Select name={x.key} defaultValue={c?.config[x.key]}>{x.options.map((o) => <option key={o}>{o}</option>)}</Select> : <Input name={x.key} required defaultValue={c?.config[x.key]} placeholder={x.placeholder} />}</Field>)}
        <Field label={p.secretLabel} hint={c?.hasSecret ? "Saved and encrypted. Leave empty to keep it." : "Stored encrypted."}><Input name="secret" type="password" autoComplete="off" placeholder={c?.hasSecret ? "••••••••" : ""} /></Field>
        <Field label="Send from severity"><Select name="minSeverity" defaultValue={c?.minSeverity ?? "warning"}><option value="info">Info and above</option><option value="warning">Warning and above</option><option value="critical">Critical only</option></Select></Field>
        <div className="flex items-center justify-between"><p>Enabled</p><Toggle label="Enabled" checked={on} onChange={setOn} /></div><Button type="submit" variant="primary">Save channel</Button>
      </form>
    </Drawer>
  );
}

// ------------------------------------------------------------------ users

interface UserRow { id: string; username: string; displayName: string; role: string; disabled: boolean; totpEnabled: boolean; lastLoginAt: string | null }
const ROLES = [["viewer", "Viewer: can look"], ["operator", "Operator: can also act"], ["super_admin", "Super Admin: full control"]];

function UsersTab() {
  const { data, error } = useApi<UserRow[]>("/api/users"), { username } = useSession(), [edit, setEdit] = useState<UserRow | "new" | null>(null);
  if (!data) return <Loading error={error} />;
  const put = (body: object, ok: string) => change(send("PUT", "/api/users", body), ok, "/api/users");
  return (
    <Card title="Users" flush action={<Button variant="primary" onClick={() => setEdit("new")}><Plus size={14} />Add user</Button>}>
      <Table head={["Username", "Role", "Two-factor", "Last sign-in", "Active", ""]}>
        {data.map((u) => <tr key={u.id}><td><p className="font-medium">{u.username}</p><p className="text-xs text-muted">{u.displayName}</p></td><td>{{ super_admin: "Super Admin", operator: "Operator", viewer: "Viewer" }[u.role]}</td><td>{u.totpEnabled ? <Badge tone="good">On</Badge> : <Badge>Off</Badge>}</td><td>{fmtAgo(u.lastLoginAt)}</td><td><Toggle label={`${u.username} active`} disabled={u.username === username} checked={!u.disabled} onChange={(v) => put({ id: u.id, disabled: !v }, v ? "User enabled" : "User disabled and signed out")} /></td>
          <td className="text-right"><Button onClick={() => setEdit(u)}>Edit</Button>{u.username !== username && <IconButton label={`Delete ${u.username}`} onClick={() => { if (window.confirm(`Delete ${u.username}? This can't be undone.`)) void change(send("DELETE", `/api/users?id=${u.id}`), "User deleted", "/api/users"); }}><Trash2 size={15} /></IconButton>}</td></tr>)}
      </Table>
      {edit && <Drawer title={edit === "new" ? "Add a user" : `Edit ${edit.username}`} onClose={() => setEdit(null)}>
        <form className="space-y-4 p-4" onSubmit={async (e) => { const f = form(e); const r = edit === "new" ? await change(send("POST", "/api/users", { username: f.username, displayName: f.displayName, password: f.password, role: f.role }), "User added", "/api/users") : await put({ id: edit.id, displayName: f.displayName, ...(f.role !== edit.role ? { role: f.role } : {}), ...(f.password ? { password: f.password } : {}) }, "User saved"); if (r) setEdit(null); }}>
          {edit === "new" && <Field label="Username"><Input name="username" required autoComplete="off" /></Field>}
          <Field label="Full name"><Input name="displayName" maxLength={60} defaultValue={edit === "new" ? "" : edit.displayName} /></Field>
          <Field label="Role"><Select name="role" defaultValue={edit === "new" ? "viewer" : edit.role}>{ROLES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</Select></Field>
          <Field label={edit === "new" ? "Password" : "New password"} hint={edit === "new" ? "At least 12 characters" : "Leave empty to keep the current one. A new one signs them out."}><Input name="password" type="password" minLength={12} required={edit === "new"} autoComplete="new-password" /></Field>
          <div className="flex gap-2"><Button type="submit" variant="primary">Save</Button>{edit !== "new" && edit.totpEnabled && <Button onClick={() => { if (window.confirm(`Turn off two-factor sign-in for ${edit.username}? They will be able to sign in with only a password.`)) void put({ id: edit.id, resetTotp: true }, "Two-factor sign-in reset").then(() => setEdit(null)); }}>Reset two-factor</Button>}</div>
        </form>
      </Drawer>}
    </Card>
  );
}

function AuditTab() {
  const [q, setQ] = useState(""), { timezone } = useSession(), url = `/api/audit?q=${encodeURIComponent(q)}`;
  const { data, error } = useApi<{ id: number; at: string; actor: string; source: string; action: string; target: string; detail: string; ok: boolean; ip: string }[]>(url, { keepPreviousData: true });
  return (
    <Card title="Audit log" flush action={<div className="flex gap-2"><Input className="w-56" placeholder="Search" aria-label="Search the audit log" value={q} onChange={(e) => setQ(e.target.value)} /><Button className="h-9" onClick={() => void mutate(url)}>Refresh</Button></div>}>
      {!data ? <Loading error={error} /> : (
        <Table head={["Time", "Who", "From", "Action", "Target", "Details", "Result"]} empty={!data.length && "Nothing matches."}>
          {data.map((a) => <tr key={a.id}><td className="tabular-nums">{fmtTime(a.at, timezone)}</td><td className="font-medium">{a.actor}</td><td>{a.source}{a.ip && <span className="text-muted"> {a.ip}</span>}</td><td>{a.action.replaceAll("_", " ")}</td><td className="max-w-56 truncate" title={a.target}>{a.target}</td><td className="!whitespace-normal break-words text-muted">{a.detail}</td><td>{a.ok ? <Badge tone="good">OK</Badge> : <Badge tone="bad">Failed</Badge>}</td></tr>)}
        </Table>
      )}
    </Card>
  );
}
