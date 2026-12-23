"use client";
import { Check, SendHorizontal, ShieldQuestion, X } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { refresh, send, useSession } from "@/lib/client";
import { Badge, Button, Drawer, Input } from "./ui";

interface Card { id: string; summary: string; status?: string; message?: string }
interface Msg { role: "user" | "assistant"; text: string; actions?: Card[]; tools?: string[]; bad?: boolean }

const IDEAS = ["Which port is pve-01 plugged into?", "Did any new devices join?", "Which Docker containers have updates?", "Restart jellyfin"];

// Kept outside the component so closing the drawer doesn't lose the conversation.
const saved: { id: string | null; log: Msg[] } = { id: null, log: [] };

/** Renders the little Markdown we need as React elements, so model output can never inject HTML. */
function Rich({ text }: { text: string }) {
  const inline = (s: string): ReactNode[] => s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((p, i) =>
    p.startsWith("**") ? <strong key={i}>{p.slice(2, -2)}</strong> : p.startsWith("`") && p.length > 2 ? <code key={i} className="rounded bg-raised px-1 font-mono text-xs">{p.slice(1, -1)}</code> : <Fragment key={i}>{p}</Fragment>);
  return (
    <div className="space-y-1 break-words">
      {text.split("\n").map((l, i) => {
        const li = /^\s*(?:[-*]|\d+\.)\s+(.*)/.exec(l), h = /^#{1,4}\s+(.*)/.exec(l);
        return li ? <div key={i} className="flex gap-2 pl-1"><span aria-hidden>•</span><span className="min-w-0">{inline(li[1])}</span></div>
          : h ? <p key={i} className="font-semibold">{inline(h[1])}</p>
          : /^\s*\|/.test(l) ? <pre key={i} className="overflow-x-auto font-mono text-xs">{l}</pre>
          : l.trim() ? <p key={i}>{inline(l)}</p> : null;
      })}
    </div>
  );
}

export function ChatDrawer({ onClose }: { onClose: () => void }) {
  const { canOperate } = useSession();
  const [log, setLog] = useState<Msg[]>(saved.log), [draft, setDraft] = useState(""), [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { saved.log = log; end.current?.scrollIntoView({ block: "end" }); }, [log, busy]);

  async function ask(message: string) {
    if (!message.trim() || busy) return;
    setDraft("");
    setBusy(true);
    setLog((l) => [...l, { role: "user", text: message }]);
    try {
      const r = await send<{ conversationId: string; text: string; actions: Card[]; toolsUsed: string[] }>("POST", "/api/chat", { conversationId: saved.id, message });
      saved.id = r.conversationId;
      setLog((l) => [...l, { role: "assistant", text: r.text, actions: r.actions, tools: [...new Set(r.toolsUsed)] }]);
    } catch (e) {
      setLog((l) => [...l, { role: "assistant", text: (e as Error).message, bad: true }]);
    }
    setBusy(false);
  }

  async function decide(id: string, approve: boolean) {
    const patch = (c: Partial<Card>) => setLog((l) => l.map((m) => ({ ...m, actions: m.actions?.map((a) => (a.id === id ? { ...a, ...c } : a)) })));
    patch({ status: "running" });
    try { patch(await send<{ status: string; message: string }>("POST", "/api/chat/actions", { id, approve })); void refresh(); }
    catch (e) { patch({ status: "failed", message: (e as Error).message }); }
  }

  return (
    <Drawer title="Assistant" onClose={onClose}>
      <div className="flex h-full flex-col">
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4" aria-live="polite">
          {!log.length && (
            <div className="space-y-3">
              <p className="text-muted">Ask about your network, servers or updates. Anything that changes something waits for your approval.</p>
              <div className="flex flex-col items-start gap-2">{IDEAS.map((q) => <Button key={q} onClick={() => ask(q)}>{q}</Button>)}</div>
            </div>
          )}
          {log.map((m, i) => (
            <div key={i} className={m.role === "user" ? "flex justify-end" : ""}>
              <div className={m.role === "user" ? "max-w-[85%] rounded-lg bg-accent-soft px-3 py-2" : m.bad ? "rounded-md bg-bad-soft px-3 py-2 text-bad" : "space-y-2"}>
                <Rich text={m.text} />
                {!!m.tools?.length && <div className="flex flex-wrap gap-1">{m.tools.map((t) => <Badge key={t}>{t}</Badge>)}</div>}
                {m.actions?.map((a) => (
                  <div key={a.id} className="rounded-md border border-line bg-raised p-3">
                    <p className="flex items-start gap-2 font-medium"><ShieldQuestion size={16} className="mt-0.5 shrink-0 text-warn" />{a.summary}</p>
                    {!a.status && (canOperate
                      ? <div className="mt-3 flex gap-2"><Button variant="primary" onClick={() => decide(a.id, true)}><Check size={14} />Approve</Button><Button onClick={() => decide(a.id, false)}><X size={14} />Reject</Button></div>
                      : <p className="mt-2 text-muted">Your role can&apos;t approve this.</p>)}
                    {a.status && <p className="mt-2 text-muted">{a.status === "running" ? "Working…" : a.message}</p>}
                  </div>
                ))}
              </div>
            </div>
          ))}
          {busy && <p className="text-muted">Looking into it…</p>}
          <div ref={end} />
        </div>
        <form onSubmit={(e) => { e.preventDefault(); void ask(draft); }} className="flex gap-2 border-t border-line p-3">
          <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Ask a question" aria-label="Message" maxLength={4000} />
          <Button type="submit" variant="primary" aria-label="Send" disabled={busy || !draft.trim()}><SendHorizontal size={16} /></Button>
        </form>
      </div>
    </Drawer>
  );
}
