"use client";
import { Background, Controls, ConnectionMode, ReactFlow, ReactFlowProvider, useReactFlow, type Edge, type Node, type OnNodesChange } from "@xyflow/react";
import { Expand, Minimize, Plus, RotateCcw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { change, fmtBps, refresh, send, useApi, useSession, useSnapshot, type Live } from "@/lib/client";
import type { Cable, Device, Port } from "@/lib/types";
import { Button, cn, Loading, Segmented } from "../ui";
import { CableEdge, legend, type CableData, type ColorMode } from "./cable";
import { AddCable, DeviceDrawer, PortDrawer } from "./drawers";
import { geometry, hierarchy, isRack, rackLayout, type Point } from "./geometry";
import { handlesFor, HardwareNode, PortClick, RackFrame, type HwData } from "./hardware";
import { ProxmoxMap } from "./proxmox-map";

type View = "logical" | "rack" | "canvas";
type Source = "all" | "unifi" | "proxmox";
const SERVERS = new Set(["proxmox", "vm", "lxc", "docker", "container"]);
const savedSource = (): Source => { try { const v = localStorage.getItem("homelab-topology"); return v === "unifi" || v === "proxmox" ? v : "all"; } catch { return "all"; } };
type Pick = { device: string; port?: string } | null;
const nodeTypes = { hw: HardwareNode, rack: RackFrame } as never;
const edgeTypes = { cable: CableEdge } as never;
const PANEL = "patch-panel";

/** A device plus everything that hangs off it and the path up to its switch. */
function related(s: Live, id: string): Set<string> {
  const out = new Set([id]);
  const queue = [id];
  while (queue.length) { const cur = queue.pop()!; for (const d of s.devices) if (d.parentId === cur && !out.has(d.id)) { out.add(d.id); queue.push(d.id); } }
  for (const c of s.cables) { if (c.a.device === id) out.add(c.b.device); if (c.b.device === id) out.add(c.a.device); }
  return out;
}

function patchPanel(cables: Cable[]): Device | null {
  const used = new Map(cables.filter((c) => c.patchPort).map((c) => [c.patchPort!, c]));
  if (!used.size) return null;
  const n = Math.max(24, ...used.keys());
  const ports = Array.from({ length: n }, (_, i): Port => {
    const c = used.get(i + 1);
    return { id: `p${i + 1}`, name: `Patch ${i + 1}`, media: "rj45", up: !!c?.up, enabled: true, speed: c?.speed ?? 0, maxSpeed: 10_000, poeW: null, nativeVlan: null, taggedVlans: [], rxBps: c?.upBps ?? 0, txBps: c?.downBps ?? 0, rxErrors: 0, txErrors: 0, macLocked: false, label: c?.note ?? "" };
  });
  return { id: PANEL, kind: "patch", name: "Patch panel", model: `${n} ports`, ip: "", mac: "", online: true, parentId: null, ports, cpu: null, mem: null };
}

export function TopologyView({ kiosk }: { kiosk: boolean }) {
  return <ReactFlowProvider><Inner kiosk={kiosk} /></ReactFlowProvider>;
}

function Inner({ kiosk }: { kiosk: boolean }) {
  const { canOperate, siteName } = useSession(), router = useRouter(), flow = useReactFlow();
  const { data: s, error } = useSnapshot();
  const { data: stored, mutate: reloadPositions } = useApi<{ deviceId: string; x: number; y: number }[]>("/api/topology/positions");
  const [view, setView] = useState<View>("logical"), [mode, setMode] = useState<ColorMode>("speed"), [clients, setClients] = useState(true);
  const [source, setSource] = useState<Source>(() => (typeof window === "undefined" ? "all" : savedSource()));
  const [pick, setPick] = useState<Pick>(null), [adding, setAdding] = useState(false), [dragged, setDragged] = useState<Record<string, Point>>({});
  const [history, setHistory] = useState<{ at: string; byPort: Record<string, { rx: number; tx: number }[]> }>({ at: "", byPort: {} });

  // Keep the last 40 readings of every port for the sparkline (adjusting state while rendering, not in an effect).
  if (s && s.at !== history.at) {
    const byPort: typeof history.byPort = {};
    for (const d of s.devices) for (const p of d.ports) { const k = `${d.id}|${p.id}`; byPort[k] = [...(history.byPort[k] ?? []).slice(-39), { rx: p.rxBps, tx: p.txBps }]; }
    setHistory({ at: s.at, byPort });
  }

  const openPort = useCallback((device: string, port: string) => { if (device !== PANEL) setPick({ device, port }); }, []);

  const graph = useMemo(() => {
    if (!s) return null;
    const visible = s.devices.filter((d) => (source === "unifi" ? !SERVERS.has(d.kind) : !d.sameAs) && (clients || d.kind !== "client") && (view !== "rack" || isRack(d) || ["ap", "switch", "docker", "server"].includes(d.kind)));
    const ids = new Set(visible.map((d) => d.id)), vlans = s.vlans.map((v) => v.id), panel = view === "rack" ? patchPanel(s.cables) : null;
    const rack = view === "rack" ? rackLayout(visible, panel) : null, pos = rack?.pos ?? hierarchy(visible, view === "logical" && window.innerWidth < 768 ? 0.65 : 1.75);
    if (view === "canvas") { for (const p of stored ?? []) if (ids.has(p.deviceId)) pos.set(p.deviceId, p); for (const [k, p] of Object.entries(dragged)) if (ids.has(k)) pos.set(k, p); }
    // A picked port lights up its own cable; a picked device lights up everything attached to it.
    const atPort = (c: Cable) => [c.a, c.b].some((e) => e.device === pick?.device && e.port === pick.port);
    const lit = !pick ? null : pick.port ? new Set([pick.device, ...s.cables.filter(atPort).flatMap((c) => [c.a.device, c.b.device])]) : related(s, pick.device);
    const parent = new Map(s.devices.map((d) => [d.id, d.parentId]));
    const focus = (c: Cable) => !pick || (pick.port ? atPort(c) : lit!.has(c.a.device) && lit!.has(c.b.device) && (c.a.device === pick.device || c.b.device === pick.device || parent.get(c.b.device) === c.a.device && below(c.b.device)));
    const below = (id: string) => { for (let p = parent.get(id), n = 0; p && n < 20; p = parent.get(p), n++) if (p === pick?.device) return true; return false; };

    const nodes: Node[] = [...(panel ? [panel] : []), ...visible].map((d) => {
      const g = geometry(d);
      return {
        id: d.id, type: "hw", position: pos.get(d.id) ?? { x: 0, y: 0 }, width: g.w, height: g.h, measured: { width: g.w, height: g.h }, handles: handlesFor(d), draggable: view === "canvas" && canOperate, selectable: false, zIndex: 2,
        data: { device: d, dim: !!lit && !lit.has(d.id) && d.id !== PANEL, selected: pick?.device === d.id, activePort: pick?.device === d.id ? pick.port ?? null : null } satisfies HwData,
      };
    });
    if (rack) nodes.unshift({ id: "rack", type: "rack", position: { x: 0, y: 0 }, width: 568, height: rack.height, measured: { width: 568, height: rack.height }, data: { height: rack.height }, draggable: false, selectable: false, zIndex: 0, style: { pointerEvents: "none" } });

    const edges: Edge[] = [];
    for (const c of s.cables) {
      if (!ids.has(c.a.device) || !ids.has(c.b.device)) continue;
      const focused = focus(c);
      const add = (id: string, a: Cable["a"], b: Cable["b"], droop: boolean) => edges.push({
        id, type: "cable", source: a.device, sourceHandle: a.port, target: b.device, targetHandle: b.port, zIndex: view === "rack" ? 3 : 1, selectable: false,
        data: { cable: c, mode, dim: !focused, droop, vlans } satisfies CableData,
      });
      if (panel && c.patchPort) {
        const via = { device: PANEL, port: `p${c.patchPort}` };
        add(`${c.id}#1`, c.a, via, true);
        add(`${c.id}#2`, via, c.b, true);
      } else add(c.id, c.a, c.b, view === "rack");
    }
    return { nodes, edges };
  }, [s, stored, dragged, view, mode, clients, pick, canOperate, source]);

  const ready = !!graph;
  useEffect(() => { if (ready) { const t = setTimeout(() => void flow.fitView({ padding: "36px", duration: 300 }), 60); return () => clearTimeout(t); } }, [ready, view, clients, kiosk, source, flow]);
  // A wallboard refits when its screen changes size.
  useEffect(() => {
    if (!kiosk) return;
    const fit = () => void flow.fitView({ padding: "28px" });
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [kiosk, flow]);

  if (!s || !graph) return <Loading error={error} />;

  const onNodesChange: OnNodesChange = (changes) => {
    const before = new Map(graph.nodes.map((n) => [n.id, n.position]));
    const moves = changes.applyTo(graph.nodes).filter((n) => before.get(n.id)?.x !== n.position.x || before.get(n.id)?.y !== n.position.y).map((n) => [n.id, n.position] as const);
    if (moves.length) setDragged((d) => ({ ...d, ...Object.fromEntries(moves) }));
  };
  const device = pick && s.devices.find((d) => d.id === pick.device), port = device?.ports.find((p) => p.id === pick?.port);
  const setKiosk = async (on: boolean) => {
    if (on) await document.documentElement.requestFullscreen?.().catch(() => {}); else if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    router.push(on ? "/topology?kiosk=1" : "/topology");
  };

  return (
    <div className={cn("flex flex-col", kiosk ? "h-dvh" : "h-[calc(100dvh-48px-58px)] md:h-[calc(100dvh-48px)]")}>
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-4 py-2">
        <h1 className={kiosk ? "text-lg font-semibold" : "sr-only"}>{kiosk ? siteName : "Topology"}</h1>
        {kiosk && <span className="mr-auto text-sm text-muted">{fmtBps(s.internet.downBps)} down, {fmtBps(s.internet.upBps)} up. {s.clients.length} clients. {s.openAlerts.length} open alerts.</span>}
        <Segmented label="Show" value={source} onChange={(v) => { setSource(v); setPick(null); try { localStorage.setItem("homelab-topology", v); } catch { /* private window: just don't remember it */ } }} options={[["all", "Everything"], ["unifi", "UniFi"], ["proxmox", "Proxmox"]]} />
        {source !== "proxmox" && <><Segmented label="View" value={view} onChange={(v) => { setView(v); setPick(null); }} options={[["logical", "Hierarchy"], ["rack", "Rack"], ["canvas", "Free canvas"]]} />
        <Segmented label="Cable colours" value={mode} onChange={setMode} options={[["speed", "Speed"], ["poe", "PoE"], ["vlan", "VLAN"], ["health", "Health"]]} />
        {view !== "rack" && <Button aria-pressed={clients} onClick={() => setClients(!clients)}>{clients ? "Hide clients" : "Show clients"}</Button>}
        {canOperate && !kiosk && <Button onClick={() => { setPick(null); setAdding(true); }}><Plus size={14} />Add cable</Button>}
        {view === "canvas" && canOperate && <Button onClick={async () => { if (await change(send("DELETE", "/api/topology/positions"), "Layout reset")) { setDragged({}); await reloadPositions(); void refresh(); } }}><RotateCcw size={14} />Reset layout</Button>}</>}
        <Button className={kiosk ? "" : "md:ml-auto"} onClick={() => setKiosk(!kiosk)}>{kiosk ? <Minimize size={14} /> : <Expand size={14} />}{kiosk ? "Exit wallboard" : "Wallboard"}</Button>
      </div>
      {source === "proxmox" ? <div className="min-h-0 flex-1"><ProxmoxMap s={s} kiosk={kiosk} onOpen={(id) => setPick({ device: id })} /></div> : <div className="relative min-h-0 flex-1">
        <PortClick value={openPort}>
          <ReactFlow
            nodes={graph.nodes} edges={graph.edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} connectionMode={ConnectionMode.Loose} onNodesChange={onNodesChange}
            onNodeClick={(_, n) => { if (n.type === "hw" && n.id !== PANEL) setPick({ device: n.id }); }}
            onEdgeClick={(ev, e) => {
              // In the rack, cables hang over the ports they are plugged into. The port underneath wins.
              const jack = document.elementsFromPoint(ev.clientX, ev.clientY).map((x) => x.closest<SVGGElement>("[data-port]")).find(Boolean);
              if (jack) return openPort(jack.dataset.device!, jack.dataset.port!);
              const c = (e.data as CableData).cable; if (c.media !== "virtual" && c.media !== "wifi") setPick({ device: c.a.device, port: c.a.port });
            }}
            onPaneClick={() => setPick(null)}
            onNodeDragStop={(_, n) => { void send("PUT", "/api/topology/positions", { positions: [{ deviceId: n.id, x: n.position.x, y: n.position.y }] }).catch(() => {}); }}
            minZoom={0.1} maxZoom={3} nodesConnectable={false} deleteKeyCode={null} fitView
          >
            <Background gap={24} color="var(--line)" /><Controls showInteractive={false} />
          </ReactFlow>
        </PortClick>
        <ul aria-label="Cable colours" className="pointer-events-none absolute right-3 top-3 flex max-w-[70%] flex-wrap justify-end gap-x-3 gap-y-1 rounded-md border border-line bg-surface/90 px-3 py-1.5 text-xs">
          {legend(mode, s.vlans).map(([t, c]) => <li key={t} className="flex items-center gap-1.5"><span className="h-1 w-4 rounded" style={{ background: c }} />{t}</li>)}
        </ul>
      </div>}
      {adding && <AddCable s={s} onClose={() => setAdding(false)} />}
      {device && port && <PortDrawer key={`${device.id}|${port.id}`} s={s} device={device} port={port} history={history.byPort[`${device.id}|${port.id}`] ?? []} onClose={() => setPick(null)} onDevice={(id) => setPick({ device: id })} />}
      {device && !port && <DeviceDrawer key={device.id} s={s} device={device} onClose={() => setPick(null)} onPort={openPort} />}
    </div>
  );
}
