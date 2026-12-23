"use client";
import {
  ArrowUpCircle, Bell, Bot, Boxes, Brain, Globe, LayoutDashboard, LogOut, Moon, Network, Server, Settings, ShieldAlert, Sun, UserRound, Users,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { send, SessionContext, useSnapshot, type Session, type Toast } from "@/lib/client";
import { ChatDrawer } from "./chat";
import { Badge, cn, IconButton } from "./ui";

const NAV = [
  ["/", "Dashboard", LayoutDashboard], ["/topology", "Topology", Network], ["/clients", "Clients", Users], ["/security", "Security", ShieldAlert],
  ["/traffic", "Sites", Globe], ["/servers", "Servers", Server], ["/docker", "Docker", Boxes], ["/updates", "Updates", ArrowUpCircle], ["/memory", "Memory", Brain],
] as const;

export function Shell(p: { session: Omit<Session, "openChat">; children: ReactNode }) {
  return <Suspense><ShellInner {...p} /></Suspense>;
}

function ShellInner({ session, children }: { session: Omit<Session, "openChat">; children: ReactNode }) {
  const path = usePathname(), kiosk = useSearchParams().get("kiosk") === "1";
  const [chat, setChat] = useState(false);
  const { data } = useSnapshot();
  const openChat = useCallback(() => setChat(true), []);
  const ctx = useMemo(() => ({ ...session, openChat }), [session, openChat]);

  const pending = data?.updates.filter((u) => u.state === "pending").length ?? 0;
  const alerts = data?.openAlerts.length ?? 0;
  const count = (href: string) => (href === "/updates" ? pending : href === "/security" ? alerts : 0);

  if (kiosk) return <SessionContext value={ctx}><div className="h-dvh overflow-hidden">{children}</div></SessionContext>;

  return (
    <SessionContext value={ctx}>
      <div className="flex min-h-dvh flex-col md:pl-[76px]">
        <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 flex overflow-x-auto border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:inset-y-0 md:right-auto md:w-[76px] md:flex-col md:overflow-y-auto md:border-r md:border-t-0 md:py-2">
          {[...NAV, ...(session.role === "super_admin" ? [["/settings", "Settings", Settings] as const] : [])].map(([href, label, Icon]) => {
            const active = href === "/" ? path === "/" : path.startsWith(href), n = count(href);
            return (
              <Link key={href} href={href} aria-current={active ? "page" : undefined} className={cn("relative flex min-w-[68px] shrink-0 flex-col items-center gap-1 px-1 py-2 text-[11px] md:mx-1.5 md:min-w-0 md:rounded-md", active ? "bg-accent-soft font-medium text-accent" : "text-muted hover:bg-raised hover:text-ink", href === "/settings" && "md:mt-auto")}>
                <Icon size={19} strokeWidth={1.7} />{label}
                {n > 0 && <span className={cn("absolute right-2 top-1 min-w-4 rounded-full px-1 text-center text-[10px] font-semibold leading-4 text-white", href === "/security" ? "bg-[#cf2f35]" : "bg-[#006fff]")}>{n}</span>}
              </Link>
            );
          })}
        </nav>
        <header className="sticky top-0 z-30 flex h-12 items-center gap-2 border-b border-line bg-surface px-4">
          <Link href="/" className="truncate text-sm font-semibold">{session.siteName}</Link>
          {data?.source === "demo" && <Badge tone="accent">Demo data</Badge>}
          <div className="ml-auto flex items-center gap-0.5">
            <Link href="/security" aria-label={`${alerts} open alerts`} title="Alerts" className="relative inline-flex size-8 items-center justify-center rounded-md text-muted hover:bg-raised hover:text-ink">
              <Bell size={17} />{alerts > 0 && <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-bad" />}
            </Link>
            <ThemeButton />
            <Link href="/account" aria-label="Your account" title={session.username} className="inline-flex size-8 items-center justify-center rounded-md text-muted hover:bg-raised hover:text-ink"><UserRound size={17} /></Link>
            <IconButton label="Sign out" onClick={async () => { await send("POST", "/api/auth/logout").catch(() => {}); window.location.assign("/login"); }}><LogOut size={17} /></IconButton>
          </div>
        </header>
        <main className="min-w-0 flex-1 pb-20 md:pb-0">{children}</main>
      </div>
      {!chat && (
        <button type="button" onClick={openChat} aria-label="Open AI chat" title="Ask the assistant" className="fixed bottom-20 right-4 z-40 flex size-12 items-center justify-center rounded-full bg-[#006fff] text-white shadow-lg hover:bg-[#005ed9] md:bottom-5 md:right-5"><Bot size={22} /></button>
      )}
      {chat && <ChatDrawer onClose={() => setChat(false)} />}
      <Toasts />
    </SessionContext>
  );
}

function ThemeButton() {
  return (
    <IconButton label="Switch light or dark mode" onClick={() => {
      const dark = document.documentElement.dataset.theme !== "dark";
      if (dark) document.documentElement.dataset.theme = "dark"; else delete document.documentElement.dataset.theme;
      localStorage.theme = dark ? "dark" : "light";
    }}>
      <Moon size={17} className="dark:hidden" /><Sun size={17} className="hidden dark:block" />
    </IconButton>
  );
}

function Toasts() {
  const [list, setList] = useState<Toast[]>([]);
  useEffect(() => {
    const on = (e: Event) => {
      const t = (e as CustomEvent<Toast>).detail;
      setList((l) => [...l.slice(-3), t]);
      setTimeout(() => setList((l) => l.filter((x) => x.id !== t.id)), t.bad ? 8000 : 4500);
    };
    window.addEventListener("homelab-toast", on);
    return () => window.removeEventListener("homelab-toast", on);
  }, []);
  return (
    <div aria-live="polite" className="pointer-events-none fixed bottom-20 left-1/2 z-[60] flex w-[min(92vw,460px)] -translate-x-1/2 flex-col gap-2 md:bottom-6">
      {list.map((t) => <div key={t.id} className={cn("rounded-md px-4 py-2.5 text-[13px] font-medium shadow-lg", t.bad ? "bg-[#a3262b] text-white" : "bg-[#1d2025] text-white")}>{t.text}</div>)}
    </div>
  );
}
