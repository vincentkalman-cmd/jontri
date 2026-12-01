"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { LuMenu, LuX, LuPlus, LuZap } from "react-icons/lu";
import { AppBackdrop } from "@/components/app/AppBackdrop";
import { appPrimaryBtn, appGhostBtn, focusRing } from "@/components/app/ui";
import { Sidebar } from "./Sidebar";
import NewClientModal from "./clients/NewClientModal";
import QuickDeployModal from "./deploy/QuickDeployModal";
import { NAV_ITEMS, activeNav } from "@/lib/dashboard-nav";
import type { DashboardClient } from "@/lib/dashboard-client";

type Ctx = {
  clients: DashboardClient[];
  loading: boolean;
  reloadClients: () => Promise<DashboardClient[]>;
  reviewCount: number;
  setReviewCount: (n: number) => void;
  openNewClient: () => void;
  openQuickDeploy: () => void;
};
const DashboardCtx = createContext<Ctx | null>(null);

export function useDashboard(): Ctx {
  const c = useContext(DashboardCtx);
  if (!c) throw new Error("useDashboard must be used inside DashboardShell");
  return c;
}

/** Owner app frame: sidebar, top bar with New client / Quick deploy, shared client list. */
export function DashboardShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname() || "/dashboard";
  const [clients, setClients] = useState<DashboardClient[]>([]);
  const [loading, setLoading] = useState(true);
  const [reviewCount, setReviewCount] = useState(0);
  const [newClient, setNewClient] = useState(false);
  const [quickDeploy, setQuickDeploy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const reloadClients = useCallback(async () => {
    try {
      const res = await fetch("/api/clients");
      const data = await res.json();
      const list: DashboardClient[] = data.clients || [];
      setClients(list);
      return list;
    } catch {
      return [];
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reloadClients();
  }, [reloadClients]);

  useEffect(() => {
    fetch("/api/review")
      .then((r) => (r.ok ? r.json() : { cards: [] }))
      .then((d) => setReviewCount((d.cards || []).filter((c: { kind: string }) => c.kind === "review").length + (d.alerts || []).length))
      .catch(() => {});
  }, []);

  // Mobile slide-over: focus moves into it, Escape closes it.
  useEffect(() => {
    if (!menuOpen) return;
    menuRef.current?.querySelector<HTMLElement>("a,button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  async function signOut() {
    await fetch("/api/auth", { method: "DELETE" });
    router.push("/sign-in?owner");
  }
  const afterChange = async () => {
    await reloadClients();
    router.refresh();
  };
  const title = NAV_ITEMS.find((n) => n.key === activeNav(pathname))?.label || "Home";

  return (
    <DashboardCtx.Provider
      value={{ clients, loading, reloadClients, reviewCount, setReviewCount, openNewClient: () => setNewClient(true), openQuickDeploy: () => setQuickDeploy(true) }}
    >
      <div className="app-shell relative isolate">
        <AppBackdrop />
        <aside className="fixed inset-y-0 left-0 z-20 hidden w-60 bg-[var(--app-raised)]/70 shadow-[1px_0_0_rgba(53,224,194,0.08)] backdrop-blur-xl lg:block">
          <Sidebar reviewCount={reviewCount} onSignOut={signOut} />
        </aside>
        {menuOpen && (
          <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
            <button type="button" aria-label="Close menu" className="absolute inset-0 cursor-pointer bg-black/60" onClick={() => setMenuOpen(false)} />
            <div ref={menuRef} className="absolute inset-y-0 left-0 w-72 bg-[var(--app-floating)] shadow-[0_0_60px_rgba(0,0,0,0.8)]">
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                aria-label="Close menu"
                className={`absolute right-3 top-3 flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl text-text-secondary hover:bg-white/[.06] active:scale-95 ${focusRing}`}
              >
                <LuX size={20} />
              </button>
              <Sidebar reviewCount={reviewCount} onSignOut={signOut} onNavigate={() => setMenuOpen(false)} />
            </div>
          </div>
        )}
        <div className="lg:pl-60">
          <header className="sticky top-0 z-30 flex items-center gap-3 bg-[var(--color-bg-primary)]/75 px-4 py-3 backdrop-blur-xl sm:px-8">
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              aria-label="Open menu"
              aria-expanded={menuOpen}
              className={`flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl text-text-secondary hover:bg-white/[.06] active:scale-95 lg:hidden ${focusRing}`}
            >
              <LuMenu size={20} />
            </button>
            <p className="truncate whitespace-nowrap font-mono text-xs uppercase tracking-[0.08em] text-text-muted">
              <span className="hidden sm:inline">Jontri OS / </span>
              <span className="text-text-secondary">{title}</span>
            </p>
            <div className="ml-auto flex gap-2">
              <button type="button" onClick={() => setQuickDeploy(true)} className={appGhostBtn} aria-label="Quick deploy">
                <LuZap size={16} aria-hidden />
                <span className="hidden sm:inline">Quick deploy</span>
              </button>
              <button type="button" onClick={() => setNewClient(true)} className={appPrimaryBtn} aria-label="New client">
                <LuPlus size={16} aria-hidden />
                <span className="hidden sm:inline">New client</span>
              </button>
            </div>
          </header>
          <main className="mx-auto max-w-[1280px] px-4 pb-16 pt-4 sm:px-8">{children}</main>
        </div>
        {newClient && <NewClientModal onClose={() => setNewClient(false)} onCreated={afterChange} />}
        {quickDeploy && <QuickDeployModal onClose={() => setQuickDeploy(false)} onDeployed={afterChange} />}
      </div>
    </DashboardCtx.Provider>
  );
}
