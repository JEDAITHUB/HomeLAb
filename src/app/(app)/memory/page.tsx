"use client";
import { Pencil, Pin, PinOff, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { change, send, useApi, useSession } from "@/lib/client";
import { Badge, Button, Card, Drawer, Field, IconButton, Input, Loading, Page, Toggle } from "@/components/ui";

interface Memory { id: string; content: string; tags: string; pinned: boolean; source: string }
const tagsOf = (m: Memory) => m.tags.split(",").filter(Boolean);
const FROM: Record<string, string> = { manual: "Added by hand", ai: "Saved by the assistant", mcp: "Saved by an MCP client" };

export default function MemoryPage() {
  const { canOperate } = useSession();
  const [q, setQ] = useState(""), [edit, setEdit] = useState<Memory | "new" | null>(null), url = `/api/memory?q=${encodeURIComponent(q)}`;
  const { data, error } = useApi<Memory[]>(url, { keepPreviousData: true });
  const save = (m: Memory, d: Partial<{ pinned: boolean }>) => change(send("PUT", "/api/memory", { id: m.id, content: m.content, tags: tagsOf(m), pinned: m.pinned, ...d }), "Saved", url);
  return (
    <Page title="Memory" action={<div className="flex gap-2"><Input className="w-56" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search notes" aria-label="Search notes" />{canOperate && <Button variant="primary" className="h-9" onClick={() => setEdit("new")}><Plus size={14} />Add note</Button>}</div>}>
      <p className="max-w-2xl text-muted">Facts the assistant and MCP clients use to answer questions about your lab. Pinned notes are included in every chat.</p>
      {!data ? <Loading error={error} /> : (
        <Card flush>
          {!data.length && <p className="p-8 text-center text-muted">{q ? "No notes match." : "No notes yet. Add one, or tell the assistant to remember something."}</p>}
          <ul>{data.map((m) => (
            <li key={m.id} className="flex items-start gap-3 border-b border-line px-4 py-3 last:border-b-0">
              <div className="min-w-0 flex-1"><p className="break-words">{m.content}</p><div className="mt-1.5 flex flex-wrap items-center gap-1.5">{m.pinned && <Badge tone="accent">Pinned</Badge>}{tagsOf(m).map((t) => <Badge key={t}>{t}</Badge>)}<span className="text-xs text-muted">{FROM[m.source]}</span></div></div>
              {canOperate && <div className="flex shrink-0"><IconButton label={m.pinned ? "Unpin" : "Pin"} onClick={() => save(m, { pinned: !m.pinned })}>{m.pinned ? <PinOff size={15} /> : <Pin size={15} />}</IconButton><IconButton label="Edit" onClick={() => setEdit(m)}><Pencil size={15} /></IconButton><IconButton label="Delete" onClick={() => { if (window.confirm("Delete this note? This can't be undone.")) void change(send("DELETE", `/api/memory?id=${m.id}`), "Note deleted", url); }}><Trash2 size={15} /></IconButton></div>}
            </li>
          ))}</ul>
        </Card>
      )}
      {edit && <Editor key={edit === "new" ? "new" : edit.id} m={edit === "new" ? null : edit} url={url} onClose={() => setEdit(null)} />}
    </Page>
  );
}

function Editor({ m, url, onClose }: { m: Memory | null; url: string; onClose: () => void }) {
  const [pinned, setPinned] = useState(m?.pinned ?? false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget), body = { content: String(f.get("content")), tags: String(f.get("tags")).split(",").map((t) => t.trim()).filter(Boolean), pinned };
    if (await change(m ? send("PUT", "/api/memory", { id: m.id, ...body }) : send("POST", "/api/memory", body), "Note saved", url)) onClose();
  }
  return (
    <Drawer title={m ? "Edit note" : "Add a note"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4 p-4">
        <Field label="Note"><textarea name="content" required minLength={3} maxLength={1000} rows={5} defaultValue={m?.content} placeholder="Rack B Port 12 is my main Proxmox host" className="w-full rounded-md border border-line bg-surface px-3 py-2" /></Field>
        <Field label="Tags" hint="Separate with commas"><Input name="tags" defaultValue={m ? tagsOf(m).join(", ") : ""} placeholder="cabling, proxmox" /></Field>
        <div className="flex items-center justify-between"><span>Include in every chat</span><Toggle label="Pin this note" checked={pinned} onChange={setPinned} /></div>
        <Button type="submit" variant="primary">Save note</Button>
      </form>
    </Drawer>
  );
}
