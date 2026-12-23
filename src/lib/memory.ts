import { db } from "./db";

export interface MemoryHit { id: string; content: string; tags: string; pinned: boolean; source: string }

/** Turns free text into a safe FTS5 query: quoted terms joined with OR. */
export function ftsQuery(text: string): string {
  const terms = text.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [];
  return [...new Set(terms)].slice(0, 20).map((t) => `"${t}"*`).join(" OR ");
}

/** Best matches first. An empty query returns pinned, then most recent. */
export async function searchMemory(query: string, limit = 10): Promise<MemoryHit[]> {
  const q = ftsQuery(query);
  if (!q) {
    return db.memory.findMany({
      orderBy: [{ pinned: "desc" }, { updatedAt: "desc" }], take: limit,
      select: { id: true, content: true, tags: true, pinned: true, source: true },
    });
  }
  const rows = await db.$queryRaw<{ id: string }[]>`SELECT id FROM memory_fts WHERE memory_fts MATCH ${q} ORDER BY bm25(memory_fts) LIMIT ${limit}`;
  const found = await db.memory.findMany({
    where: { id: { in: rows.map((r) => r.id) } }, select: { id: true, content: true, tags: true, pinned: true, source: true },
  });
  const order = new Map(rows.map((r, i) => [r.id, i]));
  return found.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
}

export async function saveMemory(content: string, tags: string[], source: "manual" | "ai" | "mcp", pinned = false) {
  const existing = await db.memory.findFirst({ where: { content } });
  if (existing) return existing;
  return db.memory.create({ data: { content, tags: tags.map((t) => t.trim().toLowerCase()).filter(Boolean).join(","), source, pinned } });
}

export async function seedDemoMemories() {
  if (await db.memory.count()) return;
  const rows: [string, string, boolean][] = [
    ["pve-01 is the main Proxmox host. It is patched through Patch Panel #4 to SFP+ 3 on the Aggregation switch.", "proxmox,cabling", true],
    ["The kids' tablets are on VLAN 30.", "vlan,clients", false],
    ["Ignore alerts from lab-test-vm. It is a scratch machine.", "alerts", false],
  ];
  for (const [content, tags, pinned] of rows) await db.memory.create({ data: { content, tags, pinned, demo: true } });
}
