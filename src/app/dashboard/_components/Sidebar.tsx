"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LuHouse, LuInbox, LuUsers, LuNetwork, LuCreditCard, LuSend, LuTarget, LuPackage, LuLogOut } from "react-icons/lu";
import type { IconType } from "react-icons";
import { NAV_ITEMS, activeNav, type NavKey } from "@/lib/dashboard-nav";
import { focusRing } from "@/components/app/ui";

const ICONS: Record<NavKey, IconType> = { home: LuHouse, review: LuInbox, clients: LuUsers, workforce: LuNetwork, billing: LuCreditCard, outreach: LuSend, leads: LuTarget, packages: LuPackage };

export function Sidebar({ reviewCount, onSignOut, onNavigate }: { reviewCount: number; onSignOut: () => void; onNavigate?: () => void }) {
  const active = activeNav(usePathname() || "/dashboard");
  return (
    <nav aria-label="Dashboard" className="flex h-full flex-col gap-1 p-4">
      <Link href="/dashboard" onClick={onNavigate} className={`mb-6 flex items-center gap-2.5 rounded-xl px-2 py-1.5 ${focusRing}`}>
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent/15 font-display text-lg font-extrabold text-accent shadow-[0_0_24px_-4px_rgba(53,224,194,0.6)]">J</span>
        <span className="font-display text-lg font-bold tracking-[-0.02em] text-text-primary">Jontri</span>
      </Link>
      {NAV_ITEMS.map((n) => {
        const Icon = ICONS[n.key];
        const on = n.key === active;
        return (
          <Link
            key={n.key}
            href={n.href}
            onClick={onNavigate}
            aria-current={on ? "page" : undefined}
            className={`group relative flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium cursor-pointer transition-[opacity,transform] duration-200 active:scale-[.98] ${focusRing} ${
              on
                ? "bg-accent/10 text-text-primary shadow-[inset_0_0_0_1px_rgba(53,224,194,0.25),0_0_24px_-10px_rgba(53,224,194,0.6)]"
                : "text-text-secondary hover:bg-white/[.04] hover:text-text-primary"
            }`}
          >
            <Icon size={18} aria-hidden className={on ? "text-accent" : ""} />
            {n.label}
            {n.key === "review" && reviewCount > 0 && (
              <span className="ml-auto rounded-full bg-accent px-2 py-0.5 text-[11px] font-bold text-accent-ink">
                {reviewCount}
                <span className="sr-only"> waiting</span>
              </span>
            )}
          </Link>
        );
      })}
      <button
        type="button"
        onClick={onSignOut}
        className={`mt-auto flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm text-text-muted cursor-pointer hover:bg-white/[.04] hover:text-text-primary active:scale-[.98] ${focusRing}`}
      >
        <LuLogOut size={18} aria-hidden /> Sign out
      </button>
    </nav>
  );
}
