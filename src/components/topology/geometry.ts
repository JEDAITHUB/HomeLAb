// Pure layout maths: where each port sits on a device, and where devices sit on the map.
import type { Device } from "@/lib/types";

export interface Box { x: number; y: number; w: number; h: number }
export interface Geometry { w: number; h: number; bodyY: number; bodyH: number; ports: Record<string, Box> }
export type Point = { x: number; y: number };

export const RACK_W = 480;
const HEAD = 24; // name bar above the hardware

export const isRack = (d: Device) => d.rackU !== undefined;

/** Lays out RJ45 ports in one or two rows and SFP cages to their right, like a real faceplate. */
function faceplate(d: Device, h: number, startX: number): { ports: Record<string, Box>; end: number } {
  const ports: Record<string, Box> = {};
  const rj = d.ports.filter((p) => p.media === "rj45"), sfp = d.ports.filter((p) => p.media === "sfp"), top = HEAD;
  let end = startX;
  const place = (list: typeof rj, w: number, ph: number, pitch: number, two: boolean, group: number) => {
    const from = end;
    list.forEach((p, i) => {
      const col = two ? Math.floor(i / 2) : i;
      const x = from + col * pitch + Math.floor(col / group) * 6;
      const y = two ? top + h / 2 + (i % 2 ? 3 : -ph - 3) : top + (h - ph) / 2;
      ports[p.id] = { x, y, w, h: ph };
      end = Math.max(end, x + pitch);
    });
    if (list.length) end += 8;
  };
  place(rj, 20, 19, 22, rj.length > 8, 6);
  place(sfp, 25, 16, 28, sfp.length > 4 && rj.length > 0, 8);
  return { ports, end };
}

export function geometry(d: Device): Geometry {
  const make = (w: number, bodyH: number, ports: Record<string, Box>, head = HEAD): Geometry => ({ w, h: head + bodyH, bodyY: head, bodyH, ports });
  const dot = (x: number, y: number): Box => ({ x: x - 5, y: y - 5, w: 10, h: 10 });
  switch (d.kind) {
    case "gateway": case "switch": case "patch": case "modem": {
      const bodyH = 58, start = d.kind === "modem" ? 150 : d.kind === "patch" ? 100 : 104;
      const f = faceplate(d, bodyH, start);
      return make(Math.max(isRack(d) || d.kind === "patch" ? RACK_W : 200, f.end + 8), bodyH, f.ports);
    }
    case "proxmox": case "nas": {
      const bodyH = 78, ports: Record<string, Box> = {};
      d.ports.filter((p) => p.media !== "virtual").forEach((p, i) => { ports[p.id] = p.media === "sfp" ? { x: RACK_W - 44, y: HEAD + 12 + i * 28, w: 25, h: 16 } : { x: RACK_W - 42, y: HEAD + 10 + i * 28, w: 20, h: 19 }; });
      if (d.ports.some((p) => p.id === "br0")) ports.br0 = dot(RACK_W / 2, HEAD + bodyH);
      return make(RACK_W, bodyH, ports);
    }
    case "ap": return make(112, 104, { eth0: dot(56, HEAD), ...Object.fromEntries(d.ports.filter((p) => p.media === "rj45").map((p) => [p.id, dot(56, HEAD)])), wifi: dot(56, HEAD + 104) });
    case "docker": case "server": {
      const ports: Record<string, Box> = { br0: dot(88, HEAD + 62) };
      for (const p of d.ports) if (p.media !== "virtual") ports[p.id] = { x: 146, y: HEAD + 8, w: 20, h: 19 };
      return make(176, 62, ports);
    }
    case "internet": return make(170, 92, { wan: dot(85, 86) }, 0);
    default: {
      const ports: Record<string, Box> = {};
      for (const p of d.ports) ports[p.id] = p.id === "br0" ? dot(68, 50) : dot(68, 0);
      return make(136, 50, ports, 0);
    }
  }
}

const LEAF = new Set(["client", "container", "vm", "lxc"]);
const GAP_X = 34, GAP_Y = 84, LEAF_X = 14, LEAF_Y = 26;
interface Block { w: number; h: number; put: (x: number, y: number) => void }

/** Tidy tree: parents sit centred over their children, end devices are packed in small
 *  grids, and rows wider than maxW wrap onto the next line. */
function tree(devices: Device[], maxW: number): { pos: Map<string, Point>; w: number; h: number } {
  const pos = new Map<string, Point>(), ids = new Set(devices.map((d) => d.id)), geo = new Map(devices.map((d) => [d.id, geometry(d)]));
  const kids = new Map<string, Device[]>(), seen = new Set<string>();
  for (const d of devices) if (d.parentId && ids.has(d.parentId)) kids.set(d.parentId, [...(kids.get(d.parentId) ?? []), d]);

  const rowsOf = (blocks: Block[]): Block => {
    const rows: { items: Block[]; w: number; h: number }[] = [];
    for (const b of blocks) {
      const r = rows.at(-1);
      if (r && r.w + GAP_X + b.w <= maxW) { r.items.push(b); r.w += GAP_X + b.w; r.h = Math.max(r.h, b.h); }
      else rows.push({ items: [b], w: b.w, h: b.h });
    }
    const w = Math.max(0, ...rows.map((r) => r.w)), h = rows.reduce((a, r) => a + r.h, 0) + GAP_Y * Math.max(0, rows.length - 1);
    return { w, h, put: (x, y) => { for (const r of rows) { let cx = x + (w - r.w) / 2; for (const b of r.items) { b.put(cx, y); cx += b.w + GAP_X; } y += r.h + GAP_Y; } } };
  };
  const block = (d: Device): Block => {
    seen.add(d.id);
    const g = geo.get(d.id)!, all = (kids.get(d.id) ?? []).filter((c) => !seen.has(c.id));
    const leaves = all.filter((c) => LEAF.has(c.kind) && !kids.get(c.id)?.length);
    leaves.forEach((l) => seen.add(l.id));
    const branches = all.filter((c) => !leaves.includes(c)).map(block);
    if (leaves.length) {
      const cols = Math.min(leaves.length, leaves.length <= 6 ? 2 : Math.ceil(Math.sqrt(leaves.length))), rows = Math.ceil(leaves.length / cols);
      branches.push({
        w: cols * 136 + (cols - 1) * LEAF_X, h: rows * 50 + (rows - 1) * LEAF_Y,
        put: (x, y) => leaves.forEach((l, i) => pos.set(l.id, { x: x + (i % cols) * (136 + LEAF_X), y: y + Math.floor(i / cols) * (50 + LEAF_Y) })),
      });
    }
    const inner = rowsOf(branches), w = Math.max(g.w, inner.w);
    return { w, h: g.h + (branches.length ? GAP_Y + inner.h : 0), put: (x, y) => { pos.set(d.id, { x: x + (w - g.w) / 2, y }); inner.put(x + (w - inner.w) / 2, y + g.h + GAP_Y); } };
  };
  const roots = devices.filter((d) => !d.parentId || !ids.has(d.parentId)).map(block), whole = rowsOf(roots);
  whole.put(0, 0);
  return { pos, w: whole.w, h: whole.h };
}

/** Tries several widths and keeps the one that shows largest on a screen of that shape. */
export function hierarchy(devices: Device[], aspect = 1.75): Map<string, Point> {
  let best: ReturnType<typeof tree> | null = null, score = 0;
  for (const maxW of [900, 1200, 1500, 1800, 2200, 2700, 3400, 5000, Infinity]) {
    const t = tree(devices, maxW), fit = Math.min(aspect / Math.max(1, t.w), 1 / Math.max(1, t.h));
    if (fit > score) { best = t; score = fit; }
  }
  return best?.pos ?? new Map();
}
export const RACK_PAD = 44;
/** Rack elevation: gear stacked in U order, everything else beside it. */
export function rackLayout(devices: Device[], patch: Device | null): { pos: Map<string, Point>; height: number } {
  const pos = new Map<string, Point>();
  const inRack = devices.filter(isRack).sort((a, b) => a.rackU! - b.rackU!);
  let y = RACK_PAD;
  const stack = patch ? [patch, ...inRack] : inRack;
  for (const d of stack) { pos.set(d.id, { x: RACK_PAD, y }); y += geometry(d).h + 18; }
  let oy = RACK_PAD, ox = RACK_W + RACK_PAD * 2 + 150, col = 0;
  for (const d of devices.filter((x) => !isRack(x))) {
    const g = geometry(d);
    if (oy > RACK_PAD && oy + g.h > Math.max(y, 700)) { oy = RACK_PAD; ox += col + 50; col = 0; }
    pos.set(d.id, { x: ox, y: oy });
    oy += g.h + 40;
    col = Math.max(col, g.w);
  }
  return { pos, height: y + RACK_PAD - 18 };
}
