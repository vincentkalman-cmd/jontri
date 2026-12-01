# Dashboard + Client Portal Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the owner dashboard and client portal the dark green-glow "AI OS" look, split the dashboard into real routes behind a sidebar, add Home / Workforce / Billing owner pages, and turn the client portal into a derived step-by-step flow.

**Architecture:** A scoped `.app-shell` class re-points the Tailwind v4 colour variables (so every existing dashboard/portal component adopts the green-black palette without touching the marketing site) and adds a layered-glow + grain backdrop. `/dashboard` becomes a layout with a client `DashboardShell` (sidebar, top bar, modals, shared client list via context) and one route per page. New owner data comes from three read-only APIs under `/api/dashboard/*`, each backed by a pure, unit-tested module. The portal's current step is computed by a pure `portalStep()`; existing portal sections are extracted into components and arranged per step.

**Tech Stack:** Next.js 16 App Router, React 19, Tailwind v4 (CSS-variable theme), Supabase service role, Stripe Node SDK ^23, react-icons/lu, node:test.

**Spec:** `docs/superpowers/specs/2026-12-01-dashboard-portal-redesign-design.md`

## Global Constraints

- Public marketing pages (`/`, pricing, `/sign-in`, `/reset-password`, `/mockup/*`, `/site-preview/*`) must look exactly as before. Do not change values in `:root`/`@theme` of `globals.css` or the classes exported by `src/components/site/ui.tsx`.
- Accent stays `--color-accent` aqua `#35e0c2`. App base `#040907`, raised `#0a1411`, floating `#0f1c18`. Glow green `#3ee08f` only inside gradients. Amber `#f2b24c` = waiting, red `#ff7a6b` = flagged.
- Animate only `transform` and `opacity`; never `transition-all`; 150–300ms; spring easing `cubic-bezier(.34,1.56,.64,1)`; `motion-reduce:` disables.
- Every clickable element: hover, `focus-visible` aqua outline, active state, `cursor-pointer`; touch targets ≥ 44px.
- No default Tailwind blue/indigo/emerald/yellow palette classes in new code; use the tokens above.
- Pure modules in `src/lib/*.ts` use type-only imports of other lib modules (TS5097); tests import with `.ts` suffix.
- No API behaviour changes to existing routes; no change to review-gate / visibility rules (`portal-view.ts`, `review.ts`).
- Owner APIs live under `/api/dashboard/*` and must be added to the middleware `protectedPaths` and `matcher`.
- Dev server on port 3100 (`npx next dev -p 3100`); never run `next build` while dev is running.
- Commit after each task with trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; stage files by explicit path (never `git add -A`: prospector files must stay uncommitted).
- Invoke the `ui-ux-pro-max` skill once before the first frontend code (CLAUDE.md).

## Review Focus

1. Stripe objects from API version ≥ 2025 have `current_period_end` on subscription **items**, not the subscription, and `paid_at` under `status_transitions` — mappers must read both shapes (test in Task 3).
2. A client portal opened with storage blocked (Safari private mode) must not crash or loop on Welcome — `seenWelcome` falls back to "seen" (test in Task 6 via `portalStep` input, and try/catch in the component).
3. Legacy email link `/dashboard?view=review` must land on `/dashboard/review`; unknown views land on Home (test in Task 2).
4. Paused clients must not drag down Workforce health or appear in "needs setup" attention items (tests in Tasks 4 and 5).
5. Approving in the Review step (stage review → live) must switch the portal to the Live view without a reload (manual check in Task 6, step 9; `portalStep` test covers live).

---

### Task 1: App theme, backdrop, shared app UI and formatters

**Files:**
- Create: `src/lib/app-format.ts`, `src/lib/app-format.test.ts`
- Create: `src/components/app/ui.tsx`, `src/components/app/AppBackdrop.tsx`
- Modify: `src/app/globals.css` (append an `.app-shell` block at the end)

**Interfaces:**
- Produces: `greeting(hour: number): string`; `formatUsd(cents: number, opts?: { compact?: boolean }): string`; `shortDate(iso: string): string`; `relativeDays(iso: string, nowMs: number): string`.
- Produces (ui.tsx): `appCard`, `appCardRaised`, `appPrimaryBtn`, `appGhostBtn`, `appInput`, `focusRing` (class strings); components `Tile({ label, value, hint?, href?, tone? })`, `StatusPill({ tone, children })` with `tone: "ok" | "waiting" | "flagged" | "idle"`, `PageHeader({ title, subtitle?, actions? })`, `LoadError({ onRetry })`.
- Produces: `AppBackdrop()` component; CSS class `.app-shell`.

- [ ] **Step 1: Invoke the `ui-ux-pro-max` skill** (CLAUDE.md rule) with "dark green-black AI operations dashboard, glass cards, neon aqua accent, Next.js + Tailwind v4". Note any contrast/motion rules it returns; they override defaults below only if stricter.

- [ ] **Step 2: Write the failing test** `src/lib/app-format.test.ts`

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { greeting, formatUsd, shortDate, relativeDays } from "./app-format.ts";

test("greeting follows the hour", () => {
  assert.equal(greeting(5), "Good morning");
  assert.equal(greeting(11), "Good morning");
  assert.equal(greeting(12), "Good afternoon");
  assert.equal(greeting(17), "Good afternoon");
  assert.equal(greeting(18), "Good evening");
  assert.equal(greeting(0), "Good evening");
});

test("formatUsd shows whole dollars, cents only when present, compact thousands", () => {
  assert.equal(formatUsd(150000), "$1,500");
  assert.equal(formatUsd(145050), "$1,450.50");
  assert.equal(formatUsd(0), "$0");
  assert.equal(formatUsd(292420_00, { compact: true }), "$292.4k");
  assert.equal(formatUsd(950_00, { compact: true }), "$950");
  assert.equal(formatUsd(-2500), "-$25");
});

test("shortDate and relativeDays", () => {
  assert.equal(shortDate("2026-12-01T15:00:00Z"), "Dec 1");
  const now = Date.parse("2026-12-10T12:00:00Z");
  assert.equal(relativeDays("2026-12-10T08:00:00Z", now), "today");
  assert.equal(relativeDays("2026-12-09T08:00:00Z", now), "yesterday");
  assert.equal(relativeDays("2026-12-05T08:00:00Z", now), "5 days ago");
  assert.equal(relativeDays("not a date", now), "");
});
```

- [ ] **Step 3: Run it** — `node --test src/lib/app-format.test.ts` — Expected: FAIL (module not found).

- [ ] **Step 4: Implement** `src/lib/app-format.ts`

```ts
/** Small display formatters for the dashboard and portal. Pure. */

export function greeting(hour: number): string {
  if (hour >= 5 && hour < 12) return "Good morning";
  if (hour >= 12 && hour < 18) return "Good afternoon";
  return "Good evening";
}

export function formatUsd(cents: number, opts: { compact?: boolean } = {}): string {
  const sign = cents < 0 ? "-" : "";
  const dollars = Math.abs(cents) / 100;
  if (opts.compact && dollars >= 1000) {
    const k = dollars / 1000;
    return `${sign}$${(Math.round(k * 10) / 10).toLocaleString("en-US")}k`;
  }
  const whole = Number.isInteger(dollars);
  return `${sign}$${dollars.toLocaleString("en-US", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 })}`;
}

export function shortDate(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  return new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

export function relativeDays(iso: string, nowMs: number): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const day = (ms: number) => Math.floor(ms / 86_400_000);
  const d = day(nowMs) - day(t);
  if (d <= 0) return "today";
  if (d === 1) return "yesterday";
  return `${d} days ago`;
}
```

- [ ] **Step 5: Run it** — `node --test src/lib/app-format.test.ts` — Expected: PASS (3 tests).

- [ ] **Step 6: Append the scoped theme** to the end of `src/app/globals.css`

```css
/* ── App shell (owner dashboard + client portal). Marketing pages never get this class. ── */
.app-shell {
  --color-bg-primary: #040907;
  --color-bg-secondary: #07100d;
  --color-bg-card: #0a1411;
  --color-bg-card-hover: #0f1c18;
  --color-border: #15241f;
  --color-border-accent: rgba(53, 224, 194, 0.35);
  --color-text-secondary: #a9b5ae;
  --color-text-muted: #7f8c85;
  --app-raised: #0a1411;
  --app-floating: #0f1c18;
  --app-glow-green: #3ee08f;
  --app-amber: #f2b24c;
  --app-red: #ff7a6b;
  background-color: var(--color-bg-primary);
  color: var(--color-text-primary);
  min-height: 100dvh;
  font-variant-numeric: tabular-nums;
}
.app-shell .app-grain {
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='.5'/%3E%3C/svg%3E");
  opacity: 0.06;
  mix-blend-mode: overlay;
}
@keyframes app-orb { 0%,100% { transform: scale(1); opacity: .85 } 50% { transform: scale(1.06); opacity: 1 } }
.app-shell .app-orb { animation: app-orb 6s cubic-bezier(.45,0,.55,1) infinite; }
@media (prefers-reduced-motion: reduce) { .app-shell .app-orb { animation: none; } }
```

- [ ] **Step 7: Create** `src/components/app/AppBackdrop.tsx`

```tsx
/** Fixed layered glows + grain behind app pages. Decorative only. */
export function AppBackdrop() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <div className="absolute -left-40 -top-40 h-[620px] w-[620px] rounded-full bg-[radial-gradient(circle,rgba(53,224,194,0.16),transparent_65%)]" />
      <div className="absolute -bottom-56 -right-40 h-[720px] w-[720px] rounded-full bg-[radial-gradient(circle,rgba(62,224,143,0.12),transparent_65%)]" />
      <div className="absolute left-1/3 top-1/3 h-[480px] w-[480px] rounded-full bg-[radial-gradient(circle,rgba(53,224,194,0.05),transparent_70%)]" />
      <div className="app-grain absolute inset-0" />
    </div>
  );
}
```

- [ ] **Step 8: Create** `src/components/app/ui.tsx`

```tsx
import Link from "next/link";

export const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const spring = "duration-200 ease-[cubic-bezier(.34,1.56,.64,1)] motion-reduce:transition-none";

/** Base glass surface. */
export const appCard =
  "rounded-2xl bg-[linear-gradient(180deg,rgba(255,255,255,0.045),rgba(255,255,255,0.012))] " +
  "shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_0_0_1px_rgba(53,224,194,0.08),0_24px_60px_-30px_rgba(0,0,0,0.9),0_8px_30px_-18px_rgba(53,224,194,0.12)]";
/** Raised surface (hoverable tiles, the active panel). */
export const appCardRaised =
  "rounded-2xl bg-[var(--app-raised)] " +
  "shadow-[inset_0_1px_0_rgba(255,255,255,0.07),0_0_0_1px_rgba(53,224,194,0.14),0_30px_70px_-30px_rgba(0,0,0,0.95),0_12px_40px_-20px_rgba(53,224,194,0.22)]";

export const appPrimaryBtn =
  `inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-sm font-bold text-accent-ink cursor-pointer ` +
  `shadow-[0_10px_30px_-10px_rgba(53,224,194,0.6)] transition-[transform,opacity] ${spring} hover:-translate-y-0.5 active:translate-y-0 active:scale-[.98] disabled:opacity-60 ${focusRing}`;
export const appGhostBtn =
  `inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white/[.04] px-4 py-2.5 text-sm font-semibold text-text-primary cursor-pointer ` +
  `shadow-[inset_0_0_0_1px_rgba(255,255,255,0.12)] transition-[transform,opacity] ${spring} hover:-translate-y-0.5 hover:opacity-90 active:scale-[.98] disabled:opacity-60 ${focusRing}`;
export const appInput =
  "w-full rounded-xl bg-bg-primary px-4 py-3 text-text-primary placeholder:text-text-muted outline-none " +
  "shadow-[inset_0_0_0_1px_rgba(255,255,255,0.12)] focus:shadow-[inset_0_0_0_2px_var(--color-accent)]";

type Tone = "ok" | "waiting" | "flagged" | "idle";
const TONE: Record<Tone, string> = {
  ok: "bg-accent/12 text-accent",
  waiting: "bg-[var(--app-amber)]/12 text-[var(--app-amber)]",
  flagged: "bg-[var(--app-red)]/12 text-[var(--app-red)]",
  idle: "bg-white/[.06] text-text-muted",
};

export function StatusPill({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${TONE[tone]}`}>
    <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />{children}
  </span>;
}

export function Tile({ label, value, hint, href, tone }: { label: string; value: React.ReactNode; hint?: React.ReactNode; href?: string; tone?: Tone }) {
  const body = (
    <>
      <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted">{label}</p>
      <p className={`mt-3 font-display text-3xl font-extrabold leading-none tracking-[-0.03em] ${tone === "flagged" ? "text-[var(--app-red)]" : tone === "waiting" ? "text-[var(--app-amber)]" : "text-text-primary"}`}>{value}</p>
      {hint && <p className="mt-2 text-xs text-text-secondary">{hint}</p>}
    </>
  );
  if (!href) return <div className={`${appCard} p-5`}>{body}</div>;
  return <Link href={href} className={`${appCard} block p-5 cursor-pointer transition-[transform,opacity] ${spring} hover:-translate-y-0.5 active:scale-[.99] ${focusRing}`}>{body}</Link>;
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="font-display text-3xl font-extrabold tracking-[-0.035em] text-text-primary sm:text-4xl">{title}</h1>
        {subtitle && <p className="mt-1.5 text-sm text-text-secondary">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function LoadError({ onRetry, what = "this" }: { onRetry: () => void; what?: string }) {
  return (
    <div role="alert" className={`${appCard} flex flex-wrap items-center justify-between gap-3 p-5 text-sm text-text-secondary`}>
      <span>Couldn&apos;t load {what}.</span>
      <button type="button" onClick={onRetry} className={appGhostBtn}>Retry</button>
    </div>
  );
}
```

- [ ] **Step 9: Verify** — `npm test` → all pass (203 + 3); `npx tsc --noEmit` → 0 errors; `grep -rn "transition-all" src/components/app src/app/globals.css` → no output.

- [ ] **Step 10: Commit**

```bash
git add src/lib/app-format.ts src/lib/app-format.test.ts src/components/app/ui.tsx src/components/app/AppBackdrop.tsx src/app/globals.css
git commit -m "App theme: scoped green-black tokens, glow backdrop, shared app UI and formatters

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Dashboard shell, sidebar and routes

**Files:**
- Create: `src/lib/dashboard-nav.ts`, `src/lib/dashboard-nav.test.ts`
- Create: `src/app/dashboard/layout.tsx`, `src/app/dashboard/_components/DashboardShell.tsx`, `src/app/dashboard/_components/Sidebar.tsx`
- Create: `src/app/dashboard/clients/page.tsx`, `src/app/dashboard/review/page.tsx`, `src/app/dashboard/outreach/page.tsx`, `src/app/dashboard/leads/page.tsx`, `src/app/dashboard/packages/page.tsx`
- Replace: `src/app/dashboard/page.tsx` (temporary Home placeholder that only does the legacy redirect + "Home is coming" card; Task 4 fills it)
- Delete: `src/app/dashboard/_components/DashboardHeader.tsx`
- Modify: `src/middleware.ts` (add `/api/dashboard`)

**Interfaces:**
- Consumes: Task 1 `appCard`, `appPrimaryBtn`, `appGhostBtn`, `focusRing`, `PageHeader`, `AppBackdrop`.
- Produces: `NAV_ITEMS: { key: NavKey; href: string; label: string }[]`, `type NavKey = "home"|"review"|"clients"|"workforce"|"billing"|"outreach"|"leads"|"packages"`, `legacyViewPath(view: string | null): string | null`, `activeNav(pathname: string): NavKey`.
- Produces: `useDashboard(): { clients: DashboardClient[]; loading: boolean; reloadClients: () => Promise<DashboardClient[]>; reviewCount: number; setReviewCount: (n: number) => void; openNewClient: () => void; openQuickDeploy: () => void }` exported from `DashboardShell.tsx`.

- [ ] **Step 1: Write the failing test** `src/lib/dashboard-nav.test.ts`

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { NAV_ITEMS, legacyViewPath, activeNav } from "./dashboard-nav.ts";

test("legacy ?view= values map to the new routes", () => {
  assert.equal(legacyViewPath("review"), "/dashboard/review");
  assert.equal(legacyViewPath("clients"), "/dashboard/clients");
  assert.equal(legacyViewPath("leads"), "/dashboard/leads");
  assert.equal(legacyViewPath("outreach"), "/dashboard/outreach");
  assert.equal(legacyViewPath("packages"), "/dashboard/packages");
  assert.equal(legacyViewPath("automations"), "/dashboard/packages?tab=alacarte");
});

test("unknown or missing views stay on Home", () => {
  assert.equal(legacyViewPath(null), null);
  assert.equal(legacyViewPath(""), null);
  assert.equal(legacyViewPath("../../evil"), null);
  assert.equal(legacyViewPath("home"), null);
});

test("activeNav matches by route prefix; Home only on /dashboard exactly", () => {
  assert.equal(activeNav("/dashboard"), "home");
  assert.equal(activeNav("/dashboard/review"), "review");
  assert.equal(activeNav("/dashboard/clients/x"), "clients");
  assert.equal(activeNav("/dashboard/unknown"), "home");
});

test("nav order is the approved one", () => {
  assert.deepEqual(NAV_ITEMS.map((n) => n.key), ["home", "review", "clients", "workforce", "billing", "outreach", "leads", "packages"]);
});
```

- [ ] **Step 2: Run it** — `node --test src/lib/dashboard-nav.test.ts` — Expected: FAIL (module not found).

- [ ] **Step 3: Implement** `src/lib/dashboard-nav.ts`

```ts
/** Dashboard routes and the old ?view= links (the "drafts ready" email uses ?view=review). Pure. */
export type NavKey = "home" | "review" | "clients" | "workforce" | "billing" | "outreach" | "leads" | "packages";

export const NAV_ITEMS: { key: NavKey; href: string; label: string }[] = [
  { key: "home", href: "/dashboard", label: "Home" },
  { key: "review", href: "/dashboard/review", label: "Review" },
  { key: "clients", href: "/dashboard/clients", label: "Clients" },
  { key: "workforce", href: "/dashboard/workforce", label: "Workforce" },
  { key: "billing", href: "/dashboard/billing", label: "Billing" },
  { key: "outreach", href: "/dashboard/outreach", label: "Outreach" },
  { key: "leads", href: "/dashboard/leads", label: "Leads" },
  { key: "packages", href: "/dashboard/packages", label: "Packages" },
];

const LEGACY: Record<string, string> = {
  review: "/dashboard/review",
  clients: "/dashboard/clients",
  leads: "/dashboard/leads",
  outreach: "/dashboard/outreach",
  packages: "/dashboard/packages",
  automations: "/dashboard/packages?tab=alacarte",
};

export function legacyViewPath(view: string | null): string | null {
  return view && Object.prototype.hasOwnProperty.call(LEGACY, view) ? LEGACY[view] : null;
}

export function activeNav(pathname: string): NavKey {
  const hit = NAV_ITEMS.find((n) => n.key !== "home" && (pathname === n.href || pathname.startsWith(n.href + "/")));
  return hit ? hit.key : "home";
}
```

- [ ] **Step 4: Run it** — Expected: PASS (4 tests).

- [ ] **Step 5: Middleware** — in `src/middleware.ts` add `"/api/dashboard"` to `protectedPaths` and `"/api/dashboard/:path*"` to `config.matcher`.

- [ ] **Step 6: Create** `src/app/dashboard/_components/Sidebar.tsx`

```tsx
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
          <Link key={n.key} href={n.href} onClick={onNavigate} aria-current={on ? "page" : undefined}
            className={`group relative flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium cursor-pointer transition-[opacity,transform] duration-200 active:scale-[.98] ${focusRing} ${
              on ? "bg-accent/10 text-text-primary shadow-[inset_0_0_0_1px_rgba(53,224,194,0.25),0_0_24px_-10px_rgba(53,224,194,0.6)]" : "text-text-secondary hover:bg-white/[.04] hover:text-text-primary"}`}>
            <Icon size={18} aria-hidden className={on ? "text-accent" : ""} />
            {n.label}
            {n.key === "review" && reviewCount > 0 && (
              <span className="ml-auto rounded-full bg-accent px-2 py-0.5 text-[11px] font-bold text-accent-ink">{reviewCount}<span className="sr-only"> waiting</span></span>
            )}
          </Link>
        );
      })}
      <button type="button" onClick={onSignOut} className={`mt-auto flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm text-text-muted cursor-pointer hover:bg-white/[.04] hover:text-text-primary active:scale-[.98] ${focusRing}`}>
        <LuLogOut size={18} aria-hidden /> Sign out
      </button>
    </nav>
  );
}
```

- [ ] **Step 7: Create** `src/app/dashboard/_components/DashboardShell.tsx` — owns the client list, review count, the New client / Quick deploy modals, the mobile slide-over, and the context.

```tsx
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

  useEffect(() => { void reloadClients(); }, [reloadClients]);
  useEffect(() => {
    fetch("/api/review")
      .then((r) => (r.ok ? r.json() : { cards: [] }))
      .then((d) => setReviewCount((d.cards || []).filter((c: { kind: string }) => c.kind === "review").length + (d.alerts || []).length))
      .catch(() => {});
  }, []);
  // Mobile slide-over: Escape closes, focus moves into it.
  useEffect(() => {
    if (!menuOpen) return;
    menuRef.current?.querySelector<HTMLElement>("a,button")?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMenuOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  async function signOut() {
    await fetch("/api/auth", { method: "DELETE" });
    router.push("/sign-in?owner");
  }
  const afterChange = async () => { await reloadClients(); router.refresh(); };
  const title = NAV_ITEMS.find((n) => n.key === activeNav(pathname))?.label || "Home";

  return (
    <DashboardCtx.Provider value={{ clients, loading, reloadClients, reviewCount, setReviewCount, openNewClient: () => setNewClient(true), openQuickDeploy: () => setQuickDeploy(true) }}>
      <div className="app-shell relative isolate">
        <AppBackdrop />
        <aside className="fixed inset-y-0 left-0 hidden w-60 bg-[var(--app-raised)]/70 shadow-[1px_0_0_rgba(53,224,194,0.08)] backdrop-blur-xl lg:block">
          <Sidebar reviewCount={reviewCount} onSignOut={signOut} />
        </aside>
        {menuOpen && (
          <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
            <button type="button" aria-label="Close menu" className="absolute inset-0 bg-black/60 cursor-pointer" onClick={() => setMenuOpen(false)} />
            <div ref={menuRef} className="absolute inset-y-0 left-0 w-72 bg-[var(--app-floating)] shadow-[0_0_60px_rgba(0,0,0,0.8)]">
              <button type="button" onClick={() => setMenuOpen(false)} aria-label="Close menu" className={`absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-xl text-text-secondary cursor-pointer hover:bg-white/[.06] active:scale-95 ${focusRing}`}><LuX size={20} /></button>
              <Sidebar reviewCount={reviewCount} onSignOut={signOut} onNavigate={() => setMenuOpen(false)} />
            </div>
          </div>
        )}
        <div className="lg:pl-60">
          <header className="sticky top-0 z-30 flex items-center gap-3 bg-[var(--color-bg-primary)]/75 px-4 py-3 backdrop-blur-xl sm:px-8">
            <button type="button" onClick={() => setMenuOpen(true)} aria-label="Open menu" aria-expanded={menuOpen} className={`flex h-11 w-11 items-center justify-center rounded-xl text-text-secondary cursor-pointer hover:bg-white/[.06] active:scale-95 lg:hidden ${focusRing}`}><LuMenu size={20} /></button>
            <p className="font-mono text-xs uppercase tracking-[0.08em] text-text-muted">Jontri OS <span className="text-text-secondary">/ {title}</span></p>
            <div className="ml-auto flex gap-2">
              <button type="button" onClick={() => setQuickDeploy(true)} className={appGhostBtn}><LuZap size={16} aria-hidden /><span className="hidden sm:inline">Quick deploy</span></button>
              <button type="button" onClick={() => setNewClient(true)} className={appPrimaryBtn}><LuPlus size={16} aria-hidden /><span className="hidden sm:inline">New client</span></button>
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
```

If `NewClientModal`'s `onCreated` / `QuickDeployModal`'s `onDeployed` prop types are `() => void`, an async function is still assignable; keep as is.

- [ ] **Step 8: Create** `src/app/dashboard/layout.tsx`

```tsx
import type { Metadata } from "next";
import { DashboardShell } from "./_components/DashboardShell";

export const metadata: Metadata = { title: "Jontri OS", robots: { index: false, follow: false } };

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return <DashboardShell>{children}</DashboardShell>;
}
```

- [ ] **Step 9: Replace** `src/app/dashboard/page.tsx` (Home placeholder until Task 4)

```tsx
import { redirect } from "next/navigation";
import { legacyViewPath } from "@/lib/dashboard-nav";
import { PageHeader } from "@/components/app/ui";

export const dynamic = "force-dynamic";

export default async function DashboardHome({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const v = (await searchParams).view;
  const to = legacyViewPath(typeof v === "string" ? v : null);
  if (to) redirect(to);
  return <PageHeader title="Home" />;
}
```

- [ ] **Step 10: Create the moved pages.** Each is a client component using `useDashboard()`; behaviour is copied from the old `page.tsx` view blocks.

`src/app/dashboard/clients/page.tsx`:

```tsx
"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useDashboard } from "../_components/DashboardShell";
import { StatsBar } from "../_components/StatsBar";
import ClientList from "../_components/clients/ClientList";
import ClientDetail from "../_components/clients/ClientDetail";
import { PageHeader } from "@/components/app/ui";
import type { DashboardClient as Client } from "@/lib/dashboard-client";

function ClientsInner() {
  const { clients, loading, reloadClients, openNewClient } = useDashboard();
  const params = useSearchParams();
  const [selected, setSelected] = useState<Client | null>(null);
  // ?client=<slug> (links from Home, Workforce, Billing) opens that client.
  useEffect(() => {
    const slug = params.get("client");
    if (slug && !selected) setSelected(clients.find((c) => c.slug === slug) || null);
  }, [params, clients, selected]);

  async function removeClient(slug: string) {
    if (!confirm(`Remove client "${slug}"? This only removes from the database.`)) return;
    await fetch(`/api/clients/${slug}`, { method: "DELETE" });
    setSelected(null);
    await reloadClients();
  }
  const activeCount = clients.filter((c) => c.status === "active").length;
  const totalServices = clients.reduce((n, c) => n + Object.keys(c.services || {}).length, 0);
  const pendingServices = clients.reduce((n, c) => n + Object.values(c.services || {}).filter((s) => s.status === "pending").length, 0);

  return (
    <>
      <PageHeader title="Clients" subtitle="Everyone you're building for, and where each one is." />
      <StatsBar activeClients={activeCount} totalServices={totalServices} pendingServices={pendingServices} totalClients={clients.length} />
      <div className="flex flex-col gap-6 lg:flex-row">
        <div className={selected ? "lg:w-1/3 lg:flex-shrink-0" : "w-full"}>
          <ClientList clients={clients} selectedClient={selected} loading={loading} onSelectClient={setSelected} onNewClient={openNewClient} />
        </div>
        {selected && (
          <div className="min-w-0 flex-1">
            <ClientDetail
              client={selected}
              onClose={() => setSelected(null)}
              onRemove={removeClient}
              onUpdated={async (updated) => {
                if (updated) setSelected(updated);
                const list = await reloadClients();
                if (!updated) setSelected((cur) => (cur ? list.find((c) => c.slug === cur.slug) || null : null));
              }}
            />
          </div>
        )}
      </div>
    </>
  );
}

export default function ClientsPage() {
  return <Suspense><ClientsInner /></Suspense>;
}
```

`src/app/dashboard/review/page.tsx`:

```tsx
"use client";
import { useDashboard } from "../_components/DashboardShell";
import { ReviewPanel } from "../_components/review/ReviewPanel";
import { PageHeader } from "@/components/app/ui";

export default function ReviewPage() {
  const { setReviewCount } = useDashboard();
  return (<><PageHeader title="Review" subtitle="Drafts and audit alerts waiting on you. Nothing reaches a client until you approve it." /><ReviewPanel onCountChange={setReviewCount} /></>);
}
```

`src/app/dashboard/outreach/page.tsx`:

```tsx
"use client";
import { OutreachDashboard } from "../_components/outreach/OutreachDashboard";
import { PageHeader } from "@/components/app/ui";
export default function OutreachPage() { return (<><PageHeader title="Outreach" /><OutreachDashboard /></>); }
```

`src/app/dashboard/leads/page.tsx`:

```tsx
"use client";
import { LeadsPanel } from "../_components/leads/LeadsPanel";
import { PageHeader } from "@/components/app/ui";
export default function LeadsPage() { return (<><PageHeader title="Leads" /><LeadsPanel /></>); }
```

`src/app/dashboard/packages/page.tsx`:

```tsx
"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useDashboard } from "../_components/DashboardShell";
import { TierSelector } from "../_components/tiers/TierSelector";
import { TierDeployModal } from "../_components/tiers/TierDeployModal";
import { AlaCarteGrid, type AutomationService } from "../_components/tiers/AlaCarteGrid";
import DeployModal from "../_components/deploy/DeployModal";
import { PageHeader, focusRing } from "@/components/app/ui";
import type { Tier } from "@/lib/tiers";

function PackagesInner() {
  const { reloadClients } = useDashboard();
  const router = useRouter();
  const alaCarte = useSearchParams().get("tab") === "alacarte";
  const [deployTier, setDeployTier] = useState<Tier | null>(null);
  const [deployService, setDeployService] = useState<AutomationService | null>(null);
  const tab = (on: boolean) => `min-h-11 rounded-xl px-4 text-sm font-semibold cursor-pointer active:scale-[.98] ${focusRing} ${on ? "bg-accent/12 text-accent" : "text-text-secondary hover:bg-white/[.05] hover:text-text-primary"}`;
  return (
    <>
      <PageHeader title="Packages" actions={
        <div role="tablist" aria-label="Packages view" className="flex gap-1 rounded-2xl bg-white/[.03] p-1">
          <button role="tab" aria-selected={!alaCarte} className={tab(!alaCarte)} onClick={() => router.replace("/dashboard/packages")}>Packages</button>
          <button role="tab" aria-selected={alaCarte} className={tab(alaCarte)} onClick={() => router.replace("/dashboard/packages?tab=alacarte")}>À la carte</button>
        </div>} />
      {alaCarte ? <AlaCarteGrid onDeployService={setDeployService} /> : <TierSelector onDeployTier={setDeployTier} onSwitchToAlaCarte={() => router.replace("/dashboard/packages?tab=alacarte")} />}
      {deployService && <DeployModal service={deployService} onClose={() => setDeployService(null)} onDeployed={reloadClients} />}
      {deployTier && <TierDeployModal tier={deployTier} onClose={() => setDeployTier(null)} onDeployed={reloadClients} />}
    </>
  );
}

export default function PackagesPage() { return <Suspense><PackagesInner /></Suspense>; }
```

- [ ] **Step 11: Delete** `src/app/dashboard/_components/DashboardHeader.tsx` (`git rm`). Run `grep -rn "DashboardHeader\|SiteNav\|SiteFooter" src/app/dashboard` → Expected: no output.

- [ ] **Step 12: Verify** — `npm test` (all pass), `npx tsc --noEmit` (0), `npx eslint src/app/dashboard src/lib/dashboard-nav.ts src/components/app` (0 errors). Start dev (`npx next dev -p 3100`), sign in as owner, open each of the 8 nav links (Home/Workforce/Billing render a header or 404 for the two not yet built — acceptable until Tasks 4–5), and `/dashboard?view=review` → lands on `/dashboard/review`. Stop dev.

- [ ] **Step 13: Commit**

```bash
git add src/lib/dashboard-nav.ts src/lib/dashboard-nav.test.ts src/middleware.ts src/app/dashboard/layout.tsx src/app/dashboard/page.tsx src/app/dashboard/_components/DashboardShell.tsx src/app/dashboard/_components/Sidebar.tsx src/app/dashboard/clients/page.tsx src/app/dashboard/review/page.tsx src/app/dashboard/outreach/page.tsx src/app/dashboard/leads/page.tsx src/app/dashboard/packages/page.tsx
git rm src/app/dashboard/_components/DashboardHeader.tsx
git commit -m "Dashboard: sidebar shell with one route per page; old ?view= links redirect

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Billing page (Stripe, read-only)

**Files:**
- Create: `src/lib/billing-stats.ts`, `src/lib/billing-stats.test.ts`
- Create: `src/lib/billing-fetch.ts` (server-only Stripe reads + 5-minute cache)
- Create: `src/app/api/dashboard/billing/route.ts`
- Create: `src/app/dashboard/billing/page.tsx`, `src/app/dashboard/billing/RevenueChart.tsx`

**Interfaces:**
- Consumes: `getStripe()` from `src/lib/stripe.ts`; `formatUsd`, `shortDate` (Task 1); `appCard`, `Tile`, `PageHeader`, `LoadError`, `StatusPill` (Task 1).
- Produces (billing-stats.ts): types `Inv`, `Sub`, `BillingStats`; `toInv(raw: unknown): Inv | null`; `toSub(raw: unknown): Sub | null`; `monthlyAmount(sub: Sub): number`; `billingStats(invoices: Inv[], subs: Sub[], nowMs: number): BillingStats`.
- Produces (billing-fetch.ts): `loadBilling(opts?: { refresh?: boolean }): Promise<{ ok: true; testMode: boolean; stats: BillingStats } | { ok: false; reason: "no_key" | "error"; error?: string }>` — used by Task 4 for the Home revenue tile.
- API: `GET /api/dashboard/billing?refresh=1` → `{ ok: true, testMode, stats, clients: Record<customerId, { slug, name }> }` or `{ ok: false, reason }`.

`BillingStats` shape:

```ts
type BillingStats = {
  mrr: number;                       // cents per month
  collectedThisMonth: number;        // cents
  pastDue: { amount: number; clients: number };
  avgDaysToPay: number | null;       // one decimal
  months: { key: string; label: string; total: number }[]; // 12 UTC months, oldest first, key "2026-12"
  pastDueList: { invoiceId: string; customer: string | null; customerName: string; amount: number; daysLate: number; url: string | null }[];
  renewals: { subId: string; customer: string; customerName: string; at: number; amount: number }[]; // at = unix seconds
  recent: { invoiceId: string; customer: string | null; customerName: string; amount: number; paidAt: number }[];
};
```

- [ ] **Step 1: Write the failing test** `src/lib/billing-stats.test.ts`

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { toInv, toSub, monthlyAmount, billingStats, type Inv, type Sub } from "./billing-stats.ts";

const NOW = Date.parse("2026-12-15T12:00:00Z");
const sec = (iso: string) => Math.floor(Date.parse(iso) / 1000);

test("toInv reads paid_at from status_transitions and expanded customers", () => {
  const inv = toInv({ id: "in_1", customer: { id: "cus_1", name: "Acme HVAC", email: "a@x.com" }, status: "paid", amount_paid: 150000, amount_due: 150000, created: sec("2026-12-01T00:00:00Z"), due_date: null, status_transitions: { paid_at: sec("2026-12-03T00:00:00Z") }, hosted_invoice_url: "https://inv" });
  assert.deepEqual(inv, { id: "in_1", customer: "cus_1", customerName: "Acme HVAC", status: "paid", amountPaid: 150000, amountDue: 150000, created: sec("2026-12-01T00:00:00Z"), dueDate: null, paidAt: sec("2026-12-03T00:00:00Z"), url: "https://inv" });
  assert.equal(toInv({ id: 5 }), null);
  assert.equal(toInv(null), null);
});

test("toSub reads current_period_end from the subscription or, on new API versions, from its items", () => {
  const item = { price: { unit_amount: 150000, recurring: { interval: "month", interval_count: 1 } }, quantity: 1 };
  const oldShape = toSub({ id: "sub_1", customer: "cus_1", status: "active", current_period_end: 100, items: { data: [item] } });
  const newShape = toSub({ id: "sub_2", customer: { id: "cus_2", email: "b@x.com" }, status: "active", items: { data: [{ ...item, current_period_end: 200 }] } });
  assert.equal(oldShape?.periodEnd, 100);
  assert.equal(newShape?.periodEnd, 200);
  assert.equal(newShape?.customerName, "b@x.com");
  assert.equal(toSub({ id: "sub_3", status: "active" }), null);
});

test("monthlyAmount normalises yearly, weekly and multi-month prices", () => {
  const s = (interval: Sub["items"][number]["interval"], count: number, unit: number, qty = 1): Sub => ({ id: "s", customer: "c", customerName: "c", status: "active", periodEnd: 0, items: [{ unitAmount: unit, quantity: qty, interval, intervalCount: count }] });
  assert.equal(monthlyAmount(s("month", 1, 150000)), 150000);
  assert.equal(monthlyAmount(s("year", 1, 1200000)), 100000);
  assert.equal(monthlyAmount(s("month", 3, 300000)), 100000);
  assert.equal(monthlyAmount(s("week", 1, 1200)), 5200);
  assert.equal(monthlyAmount(s("month", 1, 50000, 2)), 100000);
});

const inv = (o: Partial<Inv>): Inv => ({ id: "in", customer: "cus_1", customerName: "Acme", status: "paid", amountPaid: 0, amountDue: 0, created: sec("2026-12-01T00:00:00Z"), dueDate: null, paidAt: null, url: null, ...o });
const sub = (o: Partial<Sub>): Sub => ({ id: "sub", customer: "cus_1", customerName: "Acme", status: "active", periodEnd: sec("2026-12-20T00:00:00Z"), items: [{ unitAmount: 150000, quantity: 1, interval: "month", intervalCount: 1 }], ...o });

test("billingStats: MRR counts active, trialing and past_due; not canceled", () => {
  const st = billingStats([], [sub({ id: "a" }), sub({ id: "b", status: "past_due" }), sub({ id: "c", status: "canceled" }), sub({ id: "d", status: "trialing" })], NOW);
  assert.equal(st.mrr, 450000);
});

test("billingStats: collected this month, 12 month buckets, recent payments", () => {
  const invoices = [
    inv({ id: "i1", amountPaid: 150000, paidAt: sec("2026-12-03T00:00:00Z"), created: sec("2026-12-01T00:00:00Z") }),
    inv({ id: "i2", amountPaid: 100000, paidAt: sec("2026-11-10T00:00:00Z"), created: sec("2026-11-08T00:00:00Z") }),
    inv({ id: "i3", amountPaid: 90000, paidAt: sec("2025-11-10T00:00:00Z") }), // 13 months ago: outside the chart
  ];
  const st = billingStats(invoices, [], NOW);
  assert.equal(st.collectedThisMonth, 150000);
  assert.equal(st.months.length, 12);
  assert.equal(st.months[0].key, "2026-01");
  assert.equal(st.months[11].key, "2026-12");
  assert.equal(st.months[11].label, "Dec");
  assert.equal(st.months[11].total, 150000);
  assert.equal(st.months[10].total, 100000);
  assert.deepEqual(st.recent.map((r) => r.invoiceId), ["i1", "i2", "i3"]);
  assert.equal(st.avgDaysToPay, 2); // (2 + 2) / 2; i3 is older than 90 days
});

test("billingStats: past due = open invoices past their due date", () => {
  const invoices = [
    inv({ id: "o1", status: "open", amountDue: 150000, dueDate: sec("2026-12-05T00:00:00Z") }),
    inv({ id: "o2", status: "open", amountDue: 50000, dueDate: sec("2026-12-20T00:00:00Z") }), // not due yet
    inv({ id: "o3", status: "open", amountDue: 20000, customer: "cus_2", dueDate: sec("2026-12-01T00:00:00Z") }),
  ];
  const st = billingStats(invoices, [], NOW);
  assert.deepEqual(st.pastDue, { amount: 170000, clients: 2 });
  assert.equal(st.pastDueList[0].invoiceId, "o3"); // most days late first
  assert.equal(st.pastDueList[0].daysLate, 14);
});

test("billingStats: renewals in the next 30 days, soonest first, period amount", () => {
  const st = billingStats([], [sub({ id: "late", periodEnd: sec("2027-02-01T00:00:00Z") }), sub({ id: "soon", periodEnd: sec("2026-12-18T00:00:00Z") }), sub({ id: "mid", periodEnd: sec("2027-01-05T00:00:00Z") }), sub({ id: "gone", status: "canceled", periodEnd: sec("2026-12-16T00:00:00Z") })], NOW);
  assert.deepEqual(st.renewals.map((r) => r.subId), ["soon", "mid"]);
  assert.equal(st.renewals[0].amount, 150000);
});

test("billingStats: empty inputs give zeros and null average", () => {
  const st = billingStats([], [], NOW);
  assert.equal(st.mrr, 0);
  assert.equal(st.avgDaysToPay, null);
  assert.equal(st.months.every((m) => m.total === 0), true);
});
```

- [ ] **Step 2: Run it** — `node --test src/lib/billing-stats.test.ts` — Expected: FAIL (module not found).

- [ ] **Step 3: Implement** `src/lib/billing-stats.ts`

```ts
/** Read-only billing numbers from plain Stripe invoice/subscription objects. Pure. Amounts in cents (USD). */

export type Inv = { id: string; customer: string | null; customerName: string; status: string; amountPaid: number; amountDue: number; created: number; dueDate: number | null; paidAt: number | null; url: string | null };
export type Sub = { id: string; customer: string; customerName: string; status: string; periodEnd: number; items: { unitAmount: number; quantity: number; interval: "day" | "week" | "month" | "year"; intervalCount: number }[] };
export type BillingStats = {
  mrr: number;
  collectedThisMonth: number;
  pastDue: { amount: number; clients: number };
  avgDaysToPay: number | null;
  months: { key: string; label: string; total: number }[];
  pastDueList: { invoiceId: string; customer: string | null; customerName: string; amount: number; daysLate: number; url: string | null }[];
  renewals: { subId: string; customer: string; customerName: string; at: number; amount: number }[];
  recent: { invoiceId: string; customer: string | null; customerName: string; amount: number; paidAt: number }[];
};

type O = Record<string, unknown>;
const obj = (v: unknown): O | null => (v && typeof v === "object" ? (v as O) : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

function customerOf(v: unknown): { id: string | null; name: string } {
  if (typeof v === "string") return { id: v, name: "" };
  const c = obj(v);
  if (!c) return { id: null, name: "" };
  return { id: str(c.id) || null, name: str(c.name) || str(c.email) };
}

export function toInv(raw: unknown): Inv | null {
  const r = obj(raw);
  if (!r || typeof r.id !== "string") return null;
  const cust = customerOf(r.customer);
  const paidAt = num(obj(r.status_transitions)?.paid_at) ?? num(r.paid_at);
  return {
    id: r.id, customer: cust.id, customerName: cust.name || str(r.customer_name) || str(r.customer_email),
    status: str(r.status), amountPaid: num(r.amount_paid) ?? 0, amountDue: num(r.amount_due) ?? 0,
    created: num(r.created) ?? 0, dueDate: num(r.due_date), paidAt, url: str(r.hosted_invoice_url) || null,
  };
}

const INTERVALS = ["day", "week", "month", "year"] as const;
export function toSub(raw: unknown): Sub | null {
  const r = obj(raw);
  const cust = customerOf(r?.customer);
  if (!r || typeof r.id !== "string" || !cust.id) return null;
  const data = (obj(r.items)?.data as unknown[]) || [];
  const items: Sub["items"] = [];
  let itemEnd: number | null = null;
  for (const it of data) {
    const o = obj(it);
    const price = obj(o?.price);
    const rec = obj(price?.recurring);
    const interval = str(rec?.interval) as Sub["items"][number]["interval"];
    if (!o || !price || !INTERVALS.includes(interval)) continue;
    items.push({ unitAmount: num(price.unit_amount) ?? 0, quantity: num(o.quantity) ?? 1, interval, intervalCount: num(rec?.interval_count) ?? 1 });
    itemEnd = itemEnd ?? num(o.current_period_end);
  }
  return { id: r.id, customer: cust.id, customerName: cust.name, status: str(r.status), periodEnd: num(r.current_period_end) ?? itemEnd ?? 0, items };
}

const PER_MONTH: Record<Sub["items"][number]["interval"], number> = { day: 365 / 12, week: 52 / 12, month: 1, year: 1 / 12 };
export function monthlyAmount(sub: Sub): number {
  return Math.round(sub.items.reduce((n, i) => n + (i.unitAmount * i.quantity * PER_MONTH[i.interval]) / Math.max(1, i.intervalCount), 0));
}
const periodAmount = (sub: Sub) => sub.items.reduce((n, i) => n + i.unitAmount * i.quantity, 0);

const BILLING_SUBS = ["active", "trialing", "past_due"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthKey = (ms: number) => { const d = new Date(ms); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`; };

export function billingStats(invoices: Inv[], subs: Sub[], nowMs: number): BillingStats {
  const nowSec = nowMs / 1000;
  const paid = invoices.filter((i) => i.status === "paid" && i.paidAt);
  const thisMonth = monthKey(nowMs);

  const now = new Date(nowMs);
  const months = Array.from({ length: 12 }, (_, k) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11 + k, 1));
    return { key: monthKey(d.getTime()), label: MONTHS[d.getUTCMonth()], total: 0 };
  });
  const byKey = new Map(months.map((m) => [m.key, m]));
  for (const i of paid) { const m = byKey.get(monthKey((i.paidAt as number) * 1000)); if (m) m.total += i.amountPaid; }

  const recentPaid = paid.filter((i) => nowSec - (i.paidAt as number) <= 90 * 86400 && i.created > 0);
  const avgDaysToPay = recentPaid.length
    ? Math.round((recentPaid.reduce((n, i) => n + ((i.paidAt as number) - i.created) / 86400, 0) / recentPaid.length) * 10) / 10
    : null;

  const overdue = invoices.filter((i) => i.status === "open" && i.dueDate !== null && i.dueDate < nowSec);
  const pastDueList = overdue
    .map((i) => ({ invoiceId: i.id, customer: i.customer, customerName: i.customerName, amount: i.amountDue, daysLate: Math.floor((nowSec - (i.dueDate as number)) / 86400), url: i.url }))
    .sort((a, b) => b.daysLate - a.daysLate);

  const renewals = subs
    .filter((s) => ["active", "trialing"].includes(s.status) && s.periodEnd >= nowSec && s.periodEnd - nowSec <= 30 * 86400)
    .sort((a, b) => a.periodEnd - b.periodEnd)
    .map((s) => ({ subId: s.id, customer: s.customer, customerName: s.customerName, at: s.periodEnd, amount: periodAmount(s) }));

  return {
    mrr: subs.filter((s) => BILLING_SUBS.includes(s.status)).reduce((n, s) => n + monthlyAmount(s), 0),
    collectedThisMonth: paid.filter((i) => monthKey((i.paidAt as number) * 1000) === thisMonth).reduce((n, i) => n + i.amountPaid, 0),
    pastDue: { amount: overdue.reduce((n, i) => n + i.amountDue, 0), clients: new Set(overdue.map((i) => i.customer || i.id)).size },
    avgDaysToPay,
    months,
    pastDueList,
    renewals,
    recent: [...paid].sort((a, b) => (b.paidAt as number) - (a.paidAt as number)).slice(0, 10)
      .map((i) => ({ invoiceId: i.id, customer: i.customer, customerName: i.customerName, amount: i.amountPaid, paidAt: i.paidAt as number })),
  };
}
```

- [ ] **Step 4: Run it** — Expected: PASS (8 tests). If `avgDaysToPay` is off, check `created` defaults in the `inv()` helper (2026-12-01 → paid 12-03 = 2 days; i2 11-08 → 11-10 = 2 days).

- [ ] **Step 5: Create** `src/lib/billing-fetch.ts`

```ts
import { getStripe } from "@/lib/stripe";
import { toInv, toSub, billingStats, type BillingStats, type Inv, type Sub } from "@/lib/billing-stats";

type Result = { ok: true; testMode: boolean; stats: BillingStats } | { ok: false; reason: "no_key" | "error"; error?: string };
let cache: { at: number; value: Result } | null = null;
const TTL = 5 * 60_000;

/** Read-only Stripe numbers for the owner dashboard, cached 5 minutes per server instance. */
export async function loadBilling(opts: { refresh?: boolean } = {}): Promise<Result> {
  const stripe = getStripe();
  if (!stripe) return { ok: false, reason: "no_key" };
  if (!opts.refresh && cache && Date.now() - cache.at < TTL) return cache.value;
  try {
    const since = Math.floor(Date.now() / 1000) - 400 * 86400;
    const rawInv = await stripe.invoices.list({ created: { gte: since }, limit: 100, expand: ["data.customer"] }).autoPagingToArray({ limit: 2000 });
    const rawSub = await stripe.subscriptions.list({ status: "all", limit: 100, expand: ["data.customer"] }).autoPagingToArray({ limit: 1000 });
    const invoices = rawInv.map(toInv).filter((x): x is Inv => x !== null);
    const subs = rawSub.map(toSub).filter((x): x is Sub => x !== null);
    const key = process.env.STRIPE_SECRET_KEY || "";
    const value: Result = { ok: true, testMode: /^(sk|rk)_test_/.test(key), stats: billingStats(invoices, subs, Date.now()) };
    cache = { at: Date.now(), value };
    return value;
  } catch (e) {
    console.error("loadBilling failed:", e instanceof Error ? e.message : e);
    return { ok: false, reason: "error", error: "Couldn't reach Stripe." };
  }
}
```

- [ ] **Step 6: Create** `src/app/api/dashboard/billing/route.ts`

```ts
import { NextRequest, NextResponse } from "next/server";
import { loadBilling } from "@/lib/billing-fetch";
import { getSupabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

// GET /api/dashboard/billing — read-only Stripe numbers (owner only, via middleware).
export async function GET(request: NextRequest) {
  const result = await loadBilling({ refresh: request.nextUrl.searchParams.get("refresh") === "1" });
  if (!result.ok) return NextResponse.json(result, { status: result.reason === "no_key" ? 200 : 502 });
  const { data } = await getSupabaseAdmin().from("clients").select("slug, name, stripe_customer_id").not("stripe_customer_id", "is", null);
  const clients = Object.fromEntries((data || []).map((c) => [c.stripe_customer_id as string, { slug: c.slug as string, name: c.name as string }]));
  return NextResponse.json({ ...result, clients });
}
```

- [ ] **Step 7: Create** `src/app/dashboard/billing/RevenueChart.tsx`

```tsx
"use client";

import { useState } from "react";
import { formatUsd } from "@/lib/app-format";
import { focusRing } from "@/components/app/ui";

/** 12 glowing bars; the current month is highlighted. A hidden table repeats the numbers for screen readers. */
export function RevenueChart({ months }: { months: { key: string; label: string; total: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...months.map((m) => m.total));
  const shown = hover ?? months.length - 1;
  return (
    <div>
      <p className="font-display text-2xl font-extrabold text-text-primary" aria-live="polite">
        {formatUsd(months[shown]?.total || 0)} <span className="text-sm font-medium text-text-muted">{months[shown]?.label}</span>
      </p>
      <div className="mt-4 flex h-48 items-end gap-1.5 sm:gap-2.5" aria-hidden>
        {months.map((m, i) => {
          const current = i === months.length - 1;
          return (
            <button key={m.key} type="button" tabIndex={-1} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onClick={() => setHover(i)}
              className="group flex h-full flex-1 cursor-pointer flex-col items-center justify-end gap-2">
              <span
                style={{ transform: `scaleY(${Math.max(0.02, m.total / max)})` }}
                className={`block h-full w-full origin-bottom rounded-t-md transition-[transform,opacity] duration-300 ease-[cubic-bezier(.34,1.56,.64,1)] motion-reduce:transition-none ${
                  current ? "bg-[linear-gradient(180deg,#f2b24c,rgba(242,178,76,0.35))] shadow-[0_0_24px_-4px_rgba(242,178,76,0.7)]"
                          : "bg-[linear-gradient(180deg,#35e0c2,rgba(53,224,194,0.18))] shadow-[0_0_20px_-6px_rgba(53,224,194,0.6)] group-hover:opacity-100 opacity-80"}`} />
              <span className="text-[10px] text-text-muted">{m.label}</span>
            </button>
          );
        })}
      </div>
      <table className="sr-only">
        <caption>Revenue collected per month</caption>
        <tbody>{months.map((m) => <tr key={m.key}><th scope="row">{m.key}</th><td>{formatUsd(m.total)}</td></tr>)}</tbody>
      </table>
      <span className={`sr-only ${focusRing}`} />
    </div>
  );
}
```

- [ ] **Step 8: Create** `src/app/dashboard/billing/page.tsx`

```tsx
"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { LuRefreshCw, LuExternalLink } from "react-icons/lu";
import { PageHeader, Tile, LoadError, StatusPill, appCard, appGhostBtn, focusRing } from "@/components/app/ui";
import { formatUsd, shortDate } from "@/lib/app-format";
import type { BillingStats } from "@/lib/billing-stats";
import { RevenueChart } from "./RevenueChart";

type Resp = { ok: true; testMode: boolean; stats: BillingStats; clients: Record<string, { slug: string; name: string }> } | { ok: false; reason: "no_key" | "error"; error?: string };

export default function BillingPage() {
  const [data, setData] = useState<Resp | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async (refresh = false) => {
    setFailed(false);
    try {
      const res = await fetch(`/api/dashboard/billing${refresh ? "?refresh=1" : ""}`);
      setData(await res.json());
    } catch { setFailed(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const who = (customer: string | null, fallback: string) => {
    const c = data && data.ok && customer ? data.clients[customer] : undefined;
    return c ? <Link href={`/dashboard/clients?client=${encodeURIComponent(c.slug)}`} className={`rounded text-text-primary underline-offset-4 hover:underline ${focusRing}`}>{c.name}</Link> : <span className="text-text-primary">{fallback || "Unknown customer"}</span>;
  };

  const header = <PageHeader title="Billing" subtitle="Read-only from Stripe. Refunds and changes happen in Stripe." actions={
    <>
      {data?.ok && data.testMode && <StatusPill tone="waiting">Test mode</StatusPill>}
      <button type="button" onClick={() => load(true)} className={appGhostBtn}><LuRefreshCw size={16} aria-hidden /> Refresh</button>
      <a href="https://dashboard.stripe.com" target="_blank" rel="noopener noreferrer" className={appGhostBtn}>Stripe <LuExternalLink size={14} aria-hidden /></a>
    </>} />;

  if (failed || (data && !data.ok && data.reason === "error")) return <>{header}<LoadError what="billing" onRetry={() => load(true)} /></>;
  if (data && !data.ok) return (<>{header}
    <div className={`${appCard} max-w-xl p-6`}>
      <h2 className="font-display text-xl font-bold text-text-primary">Connect Stripe to see billing</h2>
      <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-text-secondary">
        <li>In Stripe, open Developers → API keys and copy the secret key.</li>
        <li>In Vercel → jontri → Settings → Environment Variables, add <code className="font-mono text-accent-light">STRIPE_SECRET_KEY</code>.</li>
        <li>Redeploy, then come back here.</li>
      </ol>
    </div></>);
  if (!data) return <>{header}<div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className={`${appCard} h-28 animate-pulse motion-reduce:animate-none`} />)}</div></>;

  const s = data.stats;
  return (
    <>
      {header}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Tile label="Monthly revenue" value={formatUsd(s.mrr, { compact: true })} hint="Active subscriptions" />
        <Tile label="Collected this month" value={formatUsd(s.collectedThisMonth, { compact: true })} />
        <Tile label="Past due" value={formatUsd(s.pastDue.amount, { compact: true })} hint={`${s.pastDue.clients} client${s.pastDue.clients === 1 ? "" : "s"}`} tone={s.pastDue.amount > 0 ? "flagged" : undefined} />
        <Tile label="Avg. days to pay" value={s.avgDaysToPay ?? "—"} hint="Last 90 days" />
      </div>
      <section aria-labelledby="rev-h" className={`${appCard} mt-6 p-6`}>
        <h2 id="rev-h" className="font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted">Revenue, last 12 months</h2>
        <div className="mt-3"><RevenueChart months={s.months} /></div>
      </section>
      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <section aria-labelledby="pd-h" className={`${appCard} p-5`}>
          <h2 id="pd-h" className="font-semibold text-text-primary">Past due</h2>
          {s.pastDueList.length === 0 ? <p className="mt-3 text-sm text-text-muted">Nothing overdue.</p> : (
            <ul className="mt-3 space-y-3 text-sm">{s.pastDueList.map((p) => (
              <li key={p.invoiceId} className="flex items-center justify-between gap-2">
                <span>{who(p.customer, p.customerName)}<span className="block text-xs text-[var(--app-red)]">{p.daysLate} days late</span></span>
                <span className="text-right text-text-primary">{formatUsd(p.amount)}{p.url && <a href={p.url} target="_blank" rel="noopener noreferrer" className={`block rounded text-xs text-accent hover:underline ${focusRing}`}>Invoice</a>}</span>
              </li>))}</ul>)}
        </section>
        <section aria-labelledby="rn-h" className={`${appCard} p-5`}>
          <h2 id="rn-h" className="font-semibold text-text-primary">Renewals, next 30 days</h2>
          {s.renewals.length === 0 ? <p className="mt-3 text-sm text-text-muted">No renewals coming up.</p> : (
            <ul className="mt-3 space-y-3 text-sm">{s.renewals.map((r) => (
              <li key={r.subId} className="flex items-center justify-between gap-2"><span>{who(r.customer, r.customerName)}<span className="block text-xs text-text-muted">{shortDate(new Date(r.at * 1000).toISOString())}</span></span><span className="text-text-primary">{formatUsd(r.amount)}</span></li>))}</ul>)}
        </section>
        <section aria-labelledby="rp-h" className={`${appCard} p-5`}>
          <h2 id="rp-h" className="font-semibold text-text-primary">Recent payments</h2>
          {s.recent.length === 0 ? <p className="mt-3 text-sm text-text-muted">No payments yet.</p> : (
            <ul className="mt-3 space-y-3 text-sm">{s.recent.map((r) => (
              <li key={r.invoiceId} className="flex items-center justify-between gap-2"><span>{who(r.customer, r.customerName)}<span className="block text-xs text-text-muted">{shortDate(new Date(r.paidAt * 1000).toISOString())}</span></span><span className="text-accent">{formatUsd(r.amount)}</span></li>))}</ul>)}
        </section>
      </div>
    </>
  );
}
```

- [ ] **Step 9: Verify** — `npm test`, `npx tsc --noEmit`, eslint on the new files: all clean. Dev on 3100: `/dashboard/billing` with no `STRIPE_SECRET_KEY` in `.env.local` shows the Connect Stripe card; `curl -s -o /dev/null -w "%{http_code}" localhost:3100/api/dashboard/billing` without the owner cookie → `401`.

- [ ] **Step 10: Commit**

```bash
git add src/lib/billing-stats.ts src/lib/billing-stats.test.ts src/lib/billing-fetch.ts src/app/api/dashboard/billing/route.ts src/app/dashboard/billing/page.tsx src/app/dashboard/billing/RevenueChart.tsx
git commit -m "Dashboard Billing: read-only Stripe revenue, past due, renewals, 12-month chart

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Home page

**Files:**
- Create: `src/lib/dashboard-home.ts`, `src/lib/dashboard-home.test.ts`
- Create: `src/app/api/dashboard/home/route.ts`
- Create: `src/app/dashboard/HomeView.tsx`
- Modify: `src/app/dashboard/page.tsx` (render `<HomeView />` instead of the placeholder header)

**Interfaces:**
- Consumes: `loadBilling` (Task 3); `alertCards`, `type Check` from `weekly-audit.ts`; `greeting`, `formatUsd`, `relativeDays` (Task 1); `Tile`, `appCard`, `LoadError` (Task 1).
- Produces (dashboard-home.ts, also used by Tasks 5 and 6):
  - `type HomeClient = { slug: string; name: string; stage: string; billing_status: string | null; created_at: string; services: Record<string, { status?: string; review?: string; built_at?: string; reviewed_at?: string; detail?: string }> }`
  - `type AuditRow = { slug: string; week_start: string; checks: { service: string; name: string; ok: boolean | null; detail: string }[] }`
  - `activeClients(clients: HomeClient[]): { active: number; total: number }`
  - `needsAttention(clients: HomeClient[], alerts: { slug: string; business: string; problems: string[] }[]): AttentionItem[]` with `AttentionItem = { kind: "failed" | "alert" | "past_due" | "needs_setup"; slug: string; business: string; text: string; href: string }`
  - `recentActivity(clients: HomeClient[], siteApprovals: { slug: string; at: string }[]): { at: string; slug: string; business: string; text: string }[]`
  - `callsFromAudits(audits: AuditRow[]): Record<string, number>` (newest week per slug; parses "N calls this week")
  - `conversationsThisWeek(chats: number, audits: AuditRow[]): { chats: number; calls: number }`
- API: `GET /api/dashboard/home` → `{ clients: Block<{active,total}>, revenue: Block<{ mrr: number; testMode: boolean }> | { ok: false; reason: "no_key" }, waiting: Block<number>, conversations: Block<{chats,calls}>, attention: Block<AttentionItem[]>, activity: Block<Activity[]> }` where `Block<T> = { ok: true; data: T } | { ok: false; error: string }`.

- [ ] **Step 1: Write the failing test** `src/lib/dashboard-home.test.ts`

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { activeClients, needsAttention, recentActivity, callsFromAudits, conversationsThisWeek, type HomeClient } from "./dashboard-home.ts";

const c = (o: Partial<HomeClient>): HomeClient => ({ slug: "a", name: "Acme", stage: "live", billing_status: "paid", created_at: "2026-11-01T00:00:00Z", services: {}, ...o });

test("activeClients counts building, review and live", () => {
  const r = activeClients([c({ stage: "live" }), c({ stage: "building" }), c({ stage: "review" }), c({ stage: "paused" }), c({ stage: "signed_up" })]);
  assert.deepEqual(r, { active: 3, total: 5 });
});

test("needsAttention orders failed, alerts, past due, needs setup; skips paused; max 8", () => {
  const items = needsAttention([
    c({ slug: "n", name: "Needs", services: { chatbot: { status: "needs_setup", detail: "Add website" } } }),
    c({ slug: "p", name: "Pays", billing_status: "past_due" }),
    c({ slug: "f", name: "Fails", services: { website: { status: "error", review: "draft", detail: "Build timed out" } } }),
    c({ slug: "z", name: "Paused", stage: "paused", services: { chatbot: { status: "needs_setup" } } }),
  ], [{ slug: "al", business: "Alerted", problems: ["Chatbot: not on site"] }]);
  assert.deepEqual(items.map((i) => i.kind), ["failed", "alert", "past_due", "needs_setup"]);
  assert.equal(items[0].href, "/dashboard/review");
  assert.equal(items[2].href, "/dashboard/clients?client=p");
  assert.equal(items.some((i) => i.slug === "z"), false);
  const many = needsAttention(Array.from({ length: 12 }, (_, i) => c({ slug: `s${i}`, billing_status: "past_due" })), []);
  assert.equal(many.length, 8);
});

test("recentActivity merges sign-ups, builds, approvals and site approvals, newest first, max 10", () => {
  const acts = recentActivity([
    c({ slug: "a", name: "Acme", created_at: "2026-11-01T00:00:00Z", services: { chatbot: { built_at: "2026-11-03T00:00:00Z", reviewed_at: "2026-11-04T00:00:00Z" } } }),
  ], [{ slug: "a", at: "2026-11-05T00:00:00Z" }]);
  assert.deepEqual(acts.map((a) => a.text), ["Approved their website", "You approved AI Chatbot", "AI Chatbot built", "Signed up"]);
  assert.equal(acts[0].business, "Acme");
});

test("callsFromAudits uses each client's newest week only", () => {
  const calls = callsFromAudits([
    { slug: "a", week_start: "2026-11-23", checks: [{ service: "voice-agent", name: "Calls", ok: true, detail: "12 calls this week" }] },
    { slug: "a", week_start: "2026-11-30", checks: [{ service: "voice-agent", name: "Calls", ok: true, detail: "7 calls this week" }] },
    { slug: "b", week_start: "2026-11-30", checks: [{ service: "voice-agent", name: "Calls", ok: false, detail: "2 of 5 calls ended in errors" }] },
  ]);
  assert.deepEqual(calls, { a: 7, b: 0 });
  assert.deepEqual(conversationsThisWeek(4, [{ slug: "a", week_start: "2026-11-30", checks: [{ service: "voice-agent", name: "Calls", ok: true, detail: "7 calls this week" }] }]), { chats: 4, calls: 7 });
});
```

- [ ] **Step 2: Run it** — Expected: FAIL (module not found).

- [ ] **Step 3: Implement** `src/lib/dashboard-home.ts`

```ts
/** Owner Home numbers from stored rows. Pure — no imports. */

export type HomeClient = { slug: string; name: string; stage: string; billing_status: string | null; created_at: string; services: Record<string, { status?: string; review?: string; built_at?: string; reviewed_at?: string; detail?: string }> };
export type AuditRow = { slug: string; week_start: string; checks: { service: string; name: string; ok: boolean | null; detail: string }[] };
export type AttentionItem = { kind: "failed" | "alert" | "past_due" | "needs_setup"; slug: string; business: string; text: string; href: string };
export type Activity = { at: string; slug: string; business: string; text: string };

const LABELS: Record<string, string> = { chatbot: "AI Chatbot", "voice-agent": "AI receptionist", "seo-audit": "SEO audit", "ai-seo": "AI search report", website: "Website" };
const label = (k: string) => LABELS[k] || k.replace(/-/g, " ");
const clientHref = (slug: string) => `/dashboard/clients?client=${encodeURIComponent(slug)}`;

export function activeClients(clients: HomeClient[]): { active: number; total: number } {
  return { active: clients.filter((c) => ["building", "review", "live"].includes(c.stage)).length, total: clients.length };
}

export function needsAttention(clients: HomeClient[], alerts: { slug: string; business: string; problems: string[] }[]): AttentionItem[] {
  const failed: AttentionItem[] = [];
  const pastDue: AttentionItem[] = [];
  const setup: AttentionItem[] = [];
  for (const c of clients) {
    if (c.stage === "paused") continue;
    for (const [k, s] of Object.entries(c.services || {})) {
      if (s?.status === "error") failed.push({ kind: "failed", slug: c.slug, business: c.name, text: `${label(k)}: ${s.detail || "build failed"}`, href: "/dashboard/review" });
      else if (s?.status === "needs_setup") setup.push({ kind: "needs_setup", slug: c.slug, business: c.name, text: `${label(k)} needs setup${s.detail ? `: ${s.detail}` : ""}`, href: clientHref(c.slug) });
    }
    if (c.billing_status === "past_due") pastDue.push({ kind: "past_due", slug: c.slug, business: c.name, text: "Payment past due", href: clientHref(c.slug) });
  }
  const alertItems: AttentionItem[] = alerts.map((a) => ({ kind: "alert", slug: a.slug, business: a.business, text: a.problems[0] || "Weekly audit found a problem", href: "/dashboard/review" }));
  return [...failed, ...alertItems, ...pastDue, ...setup].slice(0, 8);
}

export function recentActivity(clients: HomeClient[], siteApprovals: { slug: string; at: string }[]): Activity[] {
  const names = new Map(clients.map((c) => [c.slug, c.name]));
  const out: Activity[] = [];
  for (const c of clients) {
    if (c.created_at) out.push({ at: c.created_at, slug: c.slug, business: c.name, text: "Signed up" });
    for (const [k, s] of Object.entries(c.services || {})) {
      if (s?.built_at) out.push({ at: s.built_at, slug: c.slug, business: c.name, text: `${label(k)} built` });
      if (s?.reviewed_at) out.push({ at: s.reviewed_at, slug: c.slug, business: c.name, text: `You approved ${label(k)}` });
    }
  }
  for (const a of siteApprovals) out.push({ at: a.at, slug: a.slug, business: names.get(a.slug) || a.slug, text: "Approved their website" });
  return out.filter((a) => !Number.isNaN(Date.parse(a.at))).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 10);
}

export function callsFromAudits(audits: AuditRow[]): Record<string, number> {
  const newest = new Map<string, AuditRow>();
  for (const r of audits) { const cur = newest.get(r.slug); if (!cur || r.week_start > cur.week_start) newest.set(r.slug, r); }
  const out: Record<string, number> = {};
  for (const [slug, r] of newest) {
    const check = (r.checks || []).find((c) => c.service === "voice-agent" && /calls/i.test(c.name));
    const m = check?.detail.match(/^(\d+) calls this week/);
    out[slug] = m ? Number(m[1]) : 0;
  }
  return out;
}

export function conversationsThisWeek(chats: number, audits: AuditRow[]): { chats: number; calls: number } {
  return { chats, calls: Object.values(callsFromAudits(audits)).reduce((n, v) => n + v, 0) };
}
```

Before running: confirm the weekly-audit voice check's `name` contains "calls" — `grep -n "const name" src/lib/weekly-audit.ts` near `callsCheck`. If the name differs (e.g. "Receptionist calls"), the `/calls/i` match still works; if it does not contain "calls", match on `service === "voice-agent"` and the detail regex only, and ledger a ruling.

- [ ] **Step 4: Run it** — Expected: PASS (5 tests).

- [ ] **Step 5: Create** `src/app/api/dashboard/home/route.ts`

```ts
import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { loadBilling } from "@/lib/billing-fetch";
import { alertCards, type Check } from "@/lib/weekly-audit";
import { draftCards, type Svc } from "@/lib/review";
import { activeClients, needsAttention, recentActivity, conversationsThisWeek, type HomeClient, type AuditRow } from "@/lib/dashboard-home";

export const dynamic = "force-dynamic";
type Block<T> = { ok: true; data: T } | { ok: false; error: string };
const fail = (e: unknown): { ok: false; error: string } => ({ ok: false, error: e instanceof Error ? e.message : "couldn't load" });

// GET /api/dashboard/home — owner Home tiles (owner only, via middleware). Each block fails on its own.
export async function GET() {
  const sb = getSupabaseAdmin();
  const since35 = new Date(Date.now() - 35 * 86_400_000).toISOString().slice(0, 10);
  const since7 = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const [clientsQ, auditsQ, chatsQ, sitesQ, billing] = await Promise.all([
    sb.from("clients").select("slug, name, stage, billing_status, created_at, services"),
    sb.from("weekly_audits").select("slug, week_start, status, resolved_at, checks").gte("week_start", since35),
    sb.from("chat_events").select("id", { count: "exact", head: true }).eq("kind", "conversation").gte("created_at", since7),
    sb.from("sites").select("slug, status, updated_at").eq("status", "client_approved"),
    loadBilling(),
  ]);
  const clients = (clientsQ.data || []) as HomeClient[];
  const audits = (auditsQ.data || []) as (AuditRow & { status: string; resolved_at: string | null })[];
  const names = Object.fromEntries(clients.map((c) => [c.slug, c.name]));
  const alerts = auditsQ.error ? [] : alertCards(audits as { slug: string; week_start: string; status: string; resolved_at: string | null; checks: Check[] }[], names);

  const body: Record<string, unknown> = {
    clients: clientsQ.error ? fail(clientsQ.error) : ({ ok: true, data: activeClients(clients) } as Block<unknown>),
    revenue: billing.ok ? { ok: true, data: { mrr: billing.stats.mrr, testMode: billing.testMode } } : billing.reason === "no_key" ? { ok: false, reason: "no_key" } : { ok: false, error: "couldn't load" },
    waiting: clientsQ.error || auditsQ.error ? fail(clientsQ.error || auditsQ.error)
      : { ok: true, data: draftCards(clients as unknown as { slug: string; name: string; services: Record<string, Svc> }[]).filter((c) => c.kind === "review").length + alerts.length },
    conversations: chatsQ.error || auditsQ.error ? fail(chatsQ.error || auditsQ.error) : { ok: true, data: conversationsThisWeek(chatsQ.count || 0, audits) },
    attention: clientsQ.error ? fail(clientsQ.error) : { ok: true, data: needsAttention(clients, alerts) },
    activity: clientsQ.error ? fail(clientsQ.error) : { ok: true, data: recentActivity(clients, (sitesQ.data || []).map((s) => ({ slug: s.slug as string, at: s.updated_at as string }))) },
  };
  return NextResponse.json(body);
}
```

- [ ] **Step 6: Create** `src/app/dashboard/HomeView.tsx`

```tsx
"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { LuTriangleAlert, LuCircleX, LuCreditCard, LuWrench, LuArrowRight } from "react-icons/lu";
import { Tile, LoadError, appCard, focusRing } from "@/components/app/ui";
import { greeting, formatUsd, relativeDays } from "@/lib/app-format";
import type { AttentionItem, Activity } from "@/lib/dashboard-home";

type Block<T> = { ok: true; data: T } | { ok: false; error?: string; reason?: string };
type Home = { clients: Block<{ active: number; total: number }>; revenue: Block<{ mrr: number; testMode: boolean }>; waiting: Block<number>; conversations: Block<{ chats: number; calls: number }>; attention: Block<AttentionItem[]>; activity: Block<Activity[]> };
const ICON = { failed: LuCircleX, alert: LuTriangleAlert, past_due: LuCreditCard, needs_setup: LuWrench };
const TONE = { failed: "text-[var(--app-red)]", alert: "text-[var(--app-red)]", past_due: "text-[var(--app-amber)]", needs_setup: "text-[var(--app-amber)]" };

export function HomeView() {
  const [home, setHome] = useState<Home | null>(null);
  const [failed, setFailed] = useState(false);
  const [hello, setHello] = useState({ greet: "Welcome back", date: "" });
  const load = useCallback(async () => {
    setFailed(false);
    try { const r = await fetch("/api/dashboard/home"); if (!r.ok) throw new Error(); setHome(await r.json()); } catch { setFailed(true); }
  }, []);
  useEffect(() => {
    void load();
    const now = new Date();
    setHello({ greet: greeting(now.getHours()), date: now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }) });
  }, [load]);

  const dash = <span className="text-text-muted">—</span>;
  const miss = <span className="text-[var(--app-red)]">couldn&apos;t load</span>;

  return (
    <>
      <section className={`${appCard} relative mb-6 overflow-hidden p-6 sm:p-8`}>
        <div aria-hidden className="app-orb pointer-events-none absolute -right-16 -top-24 h-72 w-72 rounded-full bg-[radial-gradient(circle_at_40%_40%,rgba(156,241,225,0.9),rgba(53,224,194,0.45)_30%,rgba(62,224,143,0.12)_60%,transparent_72%)] blur-[2px] sm:right-10" />
        <p className="font-mono text-xs uppercase tracking-[0.08em] text-accent">{hello.date}</p>
        <h1 className="relative mt-3 font-display text-4xl font-extrabold tracking-[-0.04em] text-text-primary sm:text-5xl">{hello.greet}, Vince.</h1>
        <p className="relative mt-2 text-text-secondary">Here&apos;s how your AI crew is doing.</p>
      </section>

      {failed && <div className="mb-6"><LoadError what="your home page" onRetry={load} /></div>}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Tile label="Active clients" value={!home ? dash : home.clients.ok ? `${home.clients.data.active}` : dash} hint={!home ? undefined : home.clients.ok ? `of ${home.clients.data.total} total` : miss} href="/dashboard/clients" />
        <Tile label="Monthly revenue" value={!home ? dash : home.revenue.ok ? formatUsd(home.revenue.data.mrr, { compact: true }) : dash}
          hint={!home ? undefined : home.revenue.ok ? (home.revenue.data.testMode ? "Stripe test mode" : "Active subscriptions") : home.revenue.reason === "no_key" ? "Connect Stripe" : miss} href="/dashboard/billing" />
        <Tile label="Waiting on you" value={!home ? dash : home.waiting.ok ? home.waiting.data : dash} hint={!home ? undefined : home.waiting.ok ? "Drafts + audit alerts" : miss} href="/dashboard/review" tone={home?.waiting.ok && home.waiting.data > 0 ? "waiting" : undefined} />
        <Tile label="Conversations this week" value={!home ? dash : home.conversations.ok ? home.conversations.data.chats + home.conversations.data.calls : dash}
          hint={!home ? undefined : home.conversations.ok ? `${home.conversations.data.chats} chats · ${home.conversations.data.calls} calls as of last audit` : miss} href="/dashboard/workforce" />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-5">
        <section aria-labelledby="att-h" className={`${appCard} p-5 lg:col-span-3`}>
          <h2 id="att-h" className="font-semibold text-text-primary">Needs attention</h2>
          {!home ? <p className="mt-3 text-sm text-text-muted">Loading…</p> : !home.attention.ok ? <p className="mt-3 text-sm">{miss}</p> : home.attention.data.length === 0 ? (
            <p className="mt-3 text-sm text-text-secondary">All clear. Nothing needs you right now.</p>
          ) : (
            <ul className="mt-3 divide-y divide-white/[.05]">{home.attention.data.map((a, i) => { const Icon = ICON[a.kind]; return (
              <li key={i}><Link href={a.href} className={`group flex min-h-11 items-center gap-3 rounded-lg py-2.5 text-sm cursor-pointer hover:bg-white/[.03] active:opacity-80 ${focusRing}`}>
                <Icon size={18} aria-hidden className={TONE[a.kind]} />
                <span className="min-w-0 flex-1"><span className="font-medium text-text-primary">{a.business}</span> <span className="text-text-secondary">· {a.text}</span></span>
                <LuArrowRight size={16} aria-hidden className="text-text-muted transition-transform duration-200 group-hover:translate-x-0.5" />
              </Link></li>); })}</ul>)}
        </section>
        <section aria-labelledby="act-h" className={`${appCard} p-5 lg:col-span-2`}>
          <h2 id="act-h" className="font-semibold text-text-primary">Recent activity</h2>
          {!home ? <p className="mt-3 text-sm text-text-muted">Loading…</p> : !home.activity.ok ? <p className="mt-3 text-sm">{miss}</p> : home.activity.data.length === 0 ? <p className="mt-3 text-sm text-text-muted">No activity yet.</p> : (
            <ol className="mt-3 space-y-3">{home.activity.data.map((a, i) => (
              <li key={i} className="flex gap-3 text-sm"><span className="mt-1.5 h-2 w-2 flex-shrink-0 rounded-full bg-accent shadow-[0_0_10px_rgba(53,224,194,0.8)]" aria-hidden />
                <span className="min-w-0"><span className="text-text-primary">{a.business}</span> <span className="text-text-secondary">{a.text}</span><span className="block text-xs text-text-muted">{relativeDays(a.at, Date.now())}</span></span></li>))}</ol>)}
        </section>
      </div>
    </>
  );
}
```

- [ ] **Step 7: Wire Home** — in `src/app/dashboard/page.tsx` replace `return <PageHeader title="Home" />;` with `return <HomeView />;`, import `{ HomeView } from "./HomeView"`, remove the unused `PageHeader` import.

- [ ] **Step 8: Verify** — `npm test`, `npx tsc --noEmit`, eslint on new files: clean. Dev on 3100, owner session: Home shows greeting, four tiles (revenue tile says "Connect Stripe" locally), needs-attention and activity lists with real rows. Unauthenticated `curl localhost:3100/api/dashboard/home` → 401.

- [ ] **Step 9: Commit**

```bash
git add src/lib/dashboard-home.ts src/lib/dashboard-home.test.ts src/app/api/dashboard/home/route.ts src/app/dashboard/HomeView.tsx src/app/dashboard/page.tsx
git commit -m "Dashboard Home: greeting, live tiles, needs attention and recent activity

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Workforce page

**Files:**
- Create: `src/lib/workforce.ts`, `src/lib/workforce.test.ts`
- Create: `src/app/api/dashboard/workforce/route.ts`
- Create: `src/app/dashboard/workforce/page.tsx`, `src/app/dashboard/workforce/WorkforceMap.tsx`

**Interfaces:**
- Consumes: `conversationsThisWeek`, `type AuditRow`, `type HomeClient` (Task 4); `Tile`, `StatusPill`, `appCard`, `PageHeader`, `LoadError`, `focusRing` (Task 1); `shortDate`.
- Produces (workforce.ts):
  - `WORKER_KINDS: { key: string; label: string }[]` (chatbot "Chatbots", voice-agent "AI receptionists", website "Websites", seo-audit "SEO audits", ai-seo "AI search reports")
  - `type WorkerStatus = "healthy" | "needs_setup" | "flagged" | "building" | "paused"`
  - `type WorkerRow = { slug: string; business: string; service: string; status: WorkerStatus; lastCheck: { ok: boolean | null; detail: string; weekStart: string } | null }`
  - `workerRows(clients: HomeClient[], audits: AuditRow[]): WorkerRow[]`
  - `workforceSummary(rows: WorkerRow[]): { running: number; healthy: number; health: number | null; nodes: { key: string; label: string; running: number; healthy: number; waiting: number; flagged: number; tone: "ok" | "waiting" | "flagged" | "idle" }[] }`
  - `nextAuditAt(nowMs: number): number` (next Monday 14:00 UTC strictly after now, ms)
- API: `GET /api/dashboard/workforce` → `{ rows: WorkerRow[], summary, conversations: { chats, calls }, nextAudit: number }` or 500 `{ error }`.

- [ ] **Step 1: Write the failing test** `src/lib/workforce.test.ts`

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { workerRows, workforceSummary, nextAuditAt, WORKER_KINDS } from "./workforce.ts";
import type { HomeClient, AuditRow } from "./dashboard-home.ts";

const c = (o: Partial<HomeClient>): HomeClient => ({ slug: "a", name: "Acme", stage: "live", billing_status: "paid", created_at: "", services: {}, ...o });

test("status per service: approved active is healthy unless its latest check failed", () => {
  const audits: AuditRow[] = [
    { slug: "a", week_start: "2026-11-23", checks: [{ service: "chatbot", name: "Chatbot on site", ok: false, detail: "missing" }] },
    { slug: "a", week_start: "2026-11-30", checks: [{ service: "chatbot", name: "Chatbot on site", ok: true, detail: "found" }, { service: "voice-agent", name: "Calls", ok: false, detail: "2 of 5 calls ended in errors" }] },
  ];
  const rows = workerRows([c({ services: { chatbot: { status: "active" }, "voice-agent": { status: "active", review: "approved" }, prospector: { status: "active" } } })], audits);
  assert.deepEqual(rows.map((r) => [r.service, r.status]), [["chatbot", "healthy"], ["voice-agent", "flagged"]]);
  assert.equal(rows[1].lastCheck?.detail, "2 of 5 calls ended in errors");
  assert.equal(rows[0].lastCheck?.weekStart, "2026-11-30");
});

test("drafts and pending are building; needs_setup waits; error is flagged; paused client is paused", () => {
  const rows = workerRows([
    c({ slug: "b", services: { chatbot: { status: "active", review: "draft" }, website: { status: "pending" }, "seo-audit": { status: "needs_setup" }, "ai-seo": { status: "error", review: "draft" } } }),
    c({ slug: "p", stage: "paused", services: { chatbot: { status: "active" } } }),
  ], []);
  assert.deepEqual(rows.map((r) => r.status), ["building", "building", "needs_setup", "flagged", "paused"]);
  assert.equal(rows[0].lastCheck, null);
});

test("summary: health ignores paused and building; node tones", () => {
  const rows = workerRows([
    c({ slug: "a", services: { chatbot: { status: "active" }, website: { status: "needs_setup" } } }),
    c({ slug: "b", services: { chatbot: { status: "error" } } }),
    c({ slug: "p", stage: "paused", services: { chatbot: { status: "active" } } }),
  ], []);
  const s = workforceSummary(rows);
  assert.equal(s.running, 2);
  assert.equal(s.healthy, 1);
  assert.equal(s.health, 50);
  const node = (k: string) => s.nodes.find((n) => n.key === k);
  assert.equal(node("chatbot")?.tone, "flagged");
  assert.equal(node("website")?.tone, "waiting");
  assert.equal(node("ai-seo")?.tone, "idle");
  assert.equal(s.nodes.length, WORKER_KINDS.length);
});

test("summary with nothing running has null health", () => {
  assert.equal(workforceSummary([]).health, null);
});

test("nextAuditAt is the next Monday 14:00 UTC", () => {
  assert.equal(new Date(nextAuditAt(Date.parse("2026-12-01T10:00:00Z"))).toISOString(), "2026-12-07T14:00:00.000Z"); // Tue
  assert.equal(new Date(nextAuditAt(Date.parse("2026-12-07T13:59:00Z"))).toISOString(), "2026-12-07T14:00:00.000Z"); // Mon before
  assert.equal(new Date(nextAuditAt(Date.parse("2026-12-07T14:00:00Z"))).toISOString(), "2026-12-14T14:00:00.000Z"); // Mon at
});
```

- [ ] **Step 2: Run it** — Expected: FAIL (module not found).

- [ ] **Step 3: Implement** `src/lib/workforce.ts`

```ts
/** Every AI worker across clients and its health. Pure — type imports only. */
import type { HomeClient, AuditRow } from "./dashboard-home";

export const WORKER_KINDS = [
  { key: "chatbot", label: "Chatbots" },
  { key: "voice-agent", label: "AI receptionists" },
  { key: "website", label: "Websites" },
  { key: "seo-audit", label: "SEO audits" },
  { key: "ai-seo", label: "AI search reports" },
];
export type WorkerStatus = "healthy" | "needs_setup" | "flagged" | "building" | "paused";
export type WorkerRow = { slug: string; business: string; service: string; status: WorkerStatus; lastCheck: { ok: boolean | null; detail: string; weekStart: string } | null };

const KIND_KEYS = WORKER_KINDS.map((k) => k.key);
const approved = (review: string | undefined) => review === undefined || review === "approved";

export function workerRows(clients: HomeClient[], audits: AuditRow[]): WorkerRow[] {
  const newest = new Map<string, AuditRow>();
  for (const r of audits) { const cur = newest.get(r.slug); if (!cur || r.week_start > cur.week_start) newest.set(r.slug, r); }
  const rows: WorkerRow[] = [];
  for (const c of clients) {
    const audit = newest.get(c.slug);
    for (const key of KIND_KEYS) {
      const svc = c.services?.[key];
      if (!svc) continue;
      const checks = (audit?.checks || []).filter((x) => x.service === key);
      const pick = checks.find((x) => x.ok === false) || checks[0];
      const lastCheck = pick && audit ? { ok: pick.ok, detail: pick.detail, weekStart: audit.week_start } : null;
      let status: WorkerStatus;
      if (c.stage === "paused") status = "paused";
      else if (svc.status === "error") status = "flagged";
      else if (svc.status === "needs_setup") status = "needs_setup";
      else if (svc.status === "active" && approved(svc.review)) status = lastCheck?.ok === false ? "flagged" : "healthy";
      else status = "building";
      rows.push({ slug: c.slug, business: c.name, service: key, status, lastCheck });
    }
  }
  return rows;
}

export function workforceSummary(rows: WorkerRow[]) {
  const running = rows.filter((r) => r.status === "healthy" || r.status === "flagged");
  const healthy = running.filter((r) => r.status === "healthy").length;
  const nodes = WORKER_KINDS.map((k) => {
    const mine = rows.filter((r) => r.service === k.key);
    const n = {
      key: k.key, label: k.label,
      running: mine.filter((r) => r.status === "healthy" || r.status === "flagged").length,
      healthy: mine.filter((r) => r.status === "healthy").length,
      waiting: mine.filter((r) => r.status === "needs_setup").length,
      flagged: mine.filter((r) => r.status === "flagged").length,
    };
    const tone: "ok" | "waiting" | "flagged" | "idle" = n.flagged ? "flagged" : n.waiting ? "waiting" : n.running ? "ok" : "idle";
    return { ...n, tone };
  });
  return { running: running.length, healthy, health: running.length ? Math.round((healthy / running.length) * 100) : null, nodes };
}

export function nextAuditAt(nowMs: number): number {
  const d = new Date(nowMs);
  const daysToMon = (8 - d.getUTCDay()) % 7; // 0 when today is Monday
  let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + daysToMon, 14, 0, 0);
  if (t <= nowMs) t += 7 * 86_400_000;
  return t;
}
```

- [ ] **Step 4: Run it** — Expected: PASS (5 tests).

- [ ] **Step 5: Create** `src/app/api/dashboard/workforce/route.ts`

```ts
import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { workerRows, workforceSummary, nextAuditAt } from "@/lib/workforce";
import { conversationsThisWeek, type HomeClient, type AuditRow } from "@/lib/dashboard-home";

export const dynamic = "force-dynamic";

// GET /api/dashboard/workforce — every AI worker and its latest weekly check (owner only, via middleware).
export async function GET() {
  const sb = getSupabaseAdmin();
  const since35 = new Date(Date.now() - 35 * 86_400_000).toISOString().slice(0, 10);
  const since7 = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const [clientsQ, auditsQ, chatsQ] = await Promise.all([
    sb.from("clients").select("slug, name, stage, billing_status, created_at, services"),
    sb.from("weekly_audits").select("slug, week_start, checks").gte("week_start", since35),
    sb.from("chat_events").select("id", { count: "exact", head: true }).eq("kind", "conversation").gte("created_at", since7),
  ]);
  if (clientsQ.error) return NextResponse.json({ error: "Couldn't load clients" }, { status: 500 });
  const audits = (auditsQ.data || []) as AuditRow[];
  const rows = workerRows((clientsQ.data || []) as HomeClient[], audits);
  return NextResponse.json({ rows, summary: workforceSummary(rows), conversations: conversationsThisWeek(chatsQ.count || 0, audits), nextAudit: nextAuditAt(Date.now()) });
}
```

- [ ] **Step 6: Create** `src/app/dashboard/workforce/WorkforceMap.tsx` — centre ring + five nodes on a circle (desktop), stacked cards under 768px.

```tsx
"use client";

import { LuMessagesSquare, LuPhoneCall, LuGlobe, LuSearch, LuSparkles } from "react-icons/lu";
import type { IconType } from "react-icons";
import { focusRing } from "@/components/app/ui";

type Node = { key: string; label: string; running: number; healthy: number; waiting: number; flagged: number; tone: "ok" | "waiting" | "flagged" | "idle" };
const ICONS: Record<string, IconType> = { chatbot: LuMessagesSquare, "voice-agent": LuPhoneCall, website: LuGlobe, "seo-audit": LuSearch, "ai-seo": LuSparkles };
const STROKE = { ok: "#35e0c2", waiting: "#f2b24c", flagged: "#ff7a6b", idle: "rgba(255,255,255,0.12)" };

function NodeButton({ n, selected, onSelect, className = "" }: { n: Node; selected: boolean; onSelect: (k: string | null) => void; className?: string }) {
  const Icon = ICONS[n.key];
  return (
    <button type="button" aria-pressed={selected} onClick={() => onSelect(selected ? null : n.key)}
      className={`flex min-h-11 items-center gap-3 rounded-2xl bg-[var(--app-raised)] px-4 py-3 text-left cursor-pointer transition-[transform,opacity] duration-200 ease-[cubic-bezier(.34,1.56,.64,1)] hover:-translate-y-0.5 active:scale-[.98] motion-reduce:transition-none ${focusRing} ${className}`}
      style={{ boxShadow: `inset 0 0 0 1px ${selected ? STROKE.ok : "rgba(255,255,255,0.08)"}, 0 0 28px -10px ${STROKE[n.tone]}` }}>
      <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl" style={{ color: STROKE[n.tone] === STROKE.idle ? "#7f8c85" : STROKE[n.tone], background: "rgba(255,255,255,0.04)" }}><Icon size={18} aria-hidden /></span>
      <span>
        <span className="block text-sm font-semibold text-text-primary">{n.label}</span>
        <span className="block text-xs text-text-secondary">{n.running} running · {n.healthy} healthy{n.waiting ? ` · ${n.waiting} waiting` : ""}{n.flagged ? ` · ${n.flagged} flagged` : ""}</span>
      </span>
    </button>
  );
}

export function WorkforceMap({ nodes, health, selected, onSelect }: { nodes: Node[]; health: number | null; selected: string | null; onSelect: (k: string | null) => void }) {
  const R = 190; // node orbit radius in px (desktop canvas 560x480)
  const pos = nodes.map((_, i) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / nodes.length; return { x: 280 + R * Math.cos(a), y: 240 + R * Math.sin(a) }; });
  const ring = health ?? 0;
  return (
    <>
      <div className="relative mx-auto hidden h-[480px] w-[560px] md:block">
        <svg aria-hidden width="560" height="480" className="absolute inset-0">
          <defs><radialGradient id="core" cx="50%" cy="50%" r="50%"><stop offset="0%" stopColor="#35e0c2" stopOpacity=".35" /><stop offset="100%" stopColor="#35e0c2" stopOpacity="0" /></radialGradient></defs>
          {pos.map((p, i) => <line key={i} x1="280" y1="240" x2={p.x} y2={p.y} stroke={STROKE[nodes[i].tone]} strokeWidth="1.5" strokeDasharray="4 6" opacity=".8" />)}
          <circle cx="280" cy="240" r="110" fill="url(#core)" />
          <circle cx="280" cy="240" r="64" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="8" />
          <circle cx="280" cy="240" r="64" fill="none" stroke="#35e0c2" strokeWidth="8" strokeLinecap="round"
            strokeDasharray={`${(ring / 100) * 2 * Math.PI * 64} ${2 * Math.PI * 64}`} transform="rotate(-90 280 240)" style={{ filter: "drop-shadow(0 0 8px rgba(53,224,194,0.8))" }} />
        </svg>
        <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-center">
          <p className="font-display text-3xl font-extrabold text-text-primary">{health === null ? "—" : `${health}%`}</p>
          <p className="text-[11px] uppercase tracking-[0.08em] text-text-muted">healthy</p>
        </div>
        {nodes.map((n, i) => (
          <div key={n.key} className="absolute -translate-x-1/2 -translate-y-1/2" style={{ left: pos[i].x, top: pos[i].y }}>
            <NodeButton n={n} selected={selected === n.key} onSelect={onSelect} className="w-52" />
          </div>
        ))}
      </div>
      <div className="grid gap-3 md:hidden">
        <p className="text-center font-display text-3xl font-extrabold text-text-primary">{health === null ? "—" : `${health}%`} <span className="text-sm font-medium text-text-muted">healthy</span></p>
        {nodes.map((n) => <NodeButton key={n.key} n={n} selected={selected === n.key} onSelect={onSelect} />)}
      </div>
    </>
  );
}
```

- [ ] **Step 7: Create** `src/app/dashboard/workforce/page.tsx`

```tsx
"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { PageHeader, Tile, LoadError, StatusPill, appCard, appPrimaryBtn, focusRing } from "@/components/app/ui";
import { shortDate } from "@/lib/app-format";
import { WORKER_KINDS, type WorkerRow, type WorkerStatus } from "@/lib/workforce";
import { useDashboard } from "../_components/DashboardShell";
import { WorkforceMap } from "./WorkforceMap";

type Data = { rows: WorkerRow[]; summary: { running: number; healthy: number; health: number | null; nodes: Parameters<typeof WorkforceMap>[0]["nodes"] }; conversations: { chats: number; calls: number }; nextAudit: number };
const STATUS: Record<WorkerStatus, { tone: "ok" | "waiting" | "flagged" | "idle"; label: string }> = {
  healthy: { tone: "ok", label: "Healthy" }, needs_setup: { tone: "waiting", label: "Needs setup" }, flagged: { tone: "flagged", label: "Flagged" }, building: { tone: "idle", label: "Building" }, paused: { tone: "idle", label: "Paused" },
};
const kindLabel = (k: string) => WORKER_KINDS.find((x) => x.key === k)?.label.replace(/s$/, "") || k;

export default function WorkforcePage() {
  const { openNewClient } = useDashboard();
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<string | null>(null);
  const load = useCallback(async () => {
    setFailed(false);
    try { const r = await fetch("/api/dashboard/workforce"); if (!r.ok) throw new Error(); setData(await r.json()); } catch { setFailed(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const header = <PageHeader title="Workforce" subtitle="Every AI worker you run, and whether it passed its weekly check." />;
  if (failed) return <>{header}<LoadError what="your workforce" onRetry={load} /></>;
  if (!data) return <>{header}<div className={`${appCard} h-96 animate-pulse motion-reduce:animate-none`} /></>;
  if (data.rows.length === 0) return (<>{header}<div className={`${appCard} p-8 text-center`}><p className="text-text-secondary">No AI workers yet.</p><button type="button" onClick={openNewClient} className={`${appPrimaryBtn} mt-4`}>New client</button></div></>);

  const rows = filter ? data.rows.filter((r) => r.service === filter) : data.rows;
  return (
    <>
      {header}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Tile label="AI workers running" value={data.summary.running} />
        <Tile label="Health" value={data.summary.health === null ? "—" : `${data.summary.health}%`} hint={`${data.summary.healthy} of ${data.summary.running} passed`} tone={data.summary.health !== null && data.summary.health < 100 ? "waiting" : undefined} />
        <Tile label="Conversations this week" value={data.conversations.chats + data.conversations.calls} hint={`${data.conversations.chats} chats · ${data.conversations.calls} calls as of last audit`} />
        <Tile label="Next weekly audit" value={new Date(data.nextAudit).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })} hint={new Date(data.nextAudit).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })} />
      </div>
      <section aria-label="Workforce map" className={`${appCard} mt-6 p-6`}>
        <WorkforceMap nodes={data.summary.nodes} health={data.summary.health} selected={filter} onSelect={setFilter} />
      </section>
      <section aria-labelledby="wl-h" className={`${appCard} mt-6 p-5`}>
        <div className="flex items-center justify-between"><h2 id="wl-h" className="font-semibold text-text-primary">{filter ? WORKER_KINDS.find((k) => k.key === filter)?.label : "All workers"}</h2>
          {filter && <button type="button" onClick={() => setFilter(null)} className={`min-h-11 rounded-lg px-3 text-sm text-accent cursor-pointer hover:underline active:opacity-80 ${focusRing}`}>Show all</button>}</div>
        <ul className="mt-2 divide-y divide-white/[.05]">{rows.map((r) => (
          <li key={`${r.slug}-${r.service}`} className={`flex flex-wrap items-center gap-3 py-3 text-sm ${r.status === "paused" ? "opacity-50" : ""}`}>
            <Link href={`/dashboard/clients?client=${encodeURIComponent(r.slug)}`} className={`min-w-0 flex-1 rounded ${focusRing}`}><span className="font-medium text-text-primary hover:underline">{r.business}</span> <span className="text-text-secondary">· {kindLabel(r.service)}</span></Link>
            <span className="w-full text-xs text-text-muted sm:w-auto">{r.lastCheck ? `${r.lastCheck.detail} · ${shortDate(r.lastCheck.weekStart + "T00:00:00Z")}` : "Not checked yet"}</span>
            <StatusPill tone={STATUS[r.status].tone}>{STATUS[r.status].label}</StatusPill>
            {r.status === "flagged" && <Link href="/dashboard/review" className={`rounded text-xs text-accent hover:underline ${focusRing}`}>See alert</Link>}
          </li>))}</ul>
      </section>
    </>
  );
}
```

- [ ] **Step 8: Verify** — `npm test`, tsc, eslint: clean. Dev: `/dashboard/workforce` at 1280 shows the ring map; at 375 shows stacked cards; clicking a node filters the list; unauthenticated API → 401.

- [ ] **Step 9: Commit**

```bash
git add src/lib/workforce.ts src/lib/workforce.test.ts src/app/api/dashboard/workforce/route.ts src/app/dashboard/workforce/page.tsx src/app/dashboard/workforce/WorkforceMap.tsx
git commit -m "Dashboard Workforce: AI worker map with health ring, per-client list from weekly checks

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Client portal steps

**Files:**
- Create: `src/lib/portal-step.ts`, `src/lib/portal-step.test.ts`
- Create: `src/app/p/[token]/sections/NeedsSection.tsx`, `TryItSection.tsx`, `CrewSection.tsx`, `FeedbackSection.tsx`
- Create: `src/app/p/[token]/StepBar.tsx`, `src/app/p/[token]/WelcomePanel.tsx`, `src/app/p/[token]/BuildPanel.tsx`, `src/app/p/[token]/LiveTabs.tsx`
- Rewrite: `src/app/p/[token]/PortalView.tsx`
- Modify: `src/app/p/[token]/page.tsx` (add `week: { chats, calls }` prop)
- Modify: `src/app/portal/page.tsx` (wrap in `app-shell` + `AppBackdrop`, use `appCard`)

**Interfaces:**
- Consumes: `conversationsThisWeek`, `callsFromAudits`, `type AuditRow` (Task 4); `appCard`, `appCardRaised`, `appPrimaryBtn`, `appGhostBtn`, `appInput`, `StatusPill`, `focusRing` (Task 1); `AppBackdrop`.
- Produces: `PORTAL_STEPS`, `type PortalStep = "welcome" | "payment" | "details" | "build" | "review" | "live"`, `PORTAL_STEP_LABELS: Record<PortalStep, string>`, `portalStep(i: { stage: string; billingStatus: string | null; needsOpen: boolean; seenWelcome: boolean }): PortalStep`, `stepStates(current: PortalStep): { key: PortalStep; label: string; state: "done" | "current" | "upcoming" }[]`.

Ruling already taken for this plan: the Details step has no "Continue" button. The step is derived, so it advances by itself once the needs are done (spec says "Continue enabled when nothing required is missing" — with a derived step that state never renders). Ledger this as a ruling when executing.

- [ ] **Step 1: Write the failing test** `src/lib/portal-step.test.ts`

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { portalStep, stepStates, PORTAL_STEPS } from "./portal-step.ts";

const base = { stage: "signed_up", billingStatus: "unpaid", needsOpen: true, seenWelcome: true };

test("late stages map straight to their step", () => {
  assert.equal(portalStep({ ...base, stage: "live" }), "live");
  assert.equal(portalStep({ ...base, stage: "paused" }), "live");
  assert.equal(portalStep({ ...base, stage: "review" }), "review");
  assert.equal(portalStep({ ...base, stage: "building" }), "build");
});

test("early stages: welcome first visit, then payment, then details, then build", () => {
  assert.equal(portalStep({ ...base, seenWelcome: false }), "welcome");
  assert.equal(portalStep(base), "payment");
  assert.equal(portalStep({ ...base, billingStatus: "past_due" }), "payment");
  assert.equal(portalStep({ ...base, billingStatus: "paid" }), "details");
  assert.equal(portalStep({ ...base, billingStatus: null }), "details"); // invoiced manually: no online payment step
  assert.equal(portalStep({ ...base, billingStatus: "paid", needsOpen: false }), "build");
  assert.equal(portalStep({ ...base, stage: "kickoff", billingStatus: "paid", needsOpen: false }), "build");
  assert.equal(portalStep({ ...base, stage: "proposal", billingStatus: "paid" }), "details");
});

test("unknown stage is treated as signed_up", () => {
  assert.equal(portalStep({ ...base, stage: "???" }), "payment");
});

test("stepStates marks done / current / upcoming in order", () => {
  const s = stepStates("details");
  assert.deepEqual(s.map((x) => x.state), ["done", "done", "current", "upcoming", "upcoming", "upcoming"]);
  assert.deepEqual(s.map((x) => x.key), [...PORTAL_STEPS]);
  assert.equal(s[5].label, "Live");
});
```

- [ ] **Step 2: Run it** — Expected: FAIL.

- [ ] **Step 3: Implement** `src/lib/portal-step.ts`

```ts
/** Which portal step a client is on. Derived from stored facts, never stored. Pure. */
export const PORTAL_STEPS = ["welcome", "payment", "details", "build", "review", "live"] as const;
export type PortalStep = (typeof PORTAL_STEPS)[number];
export const PORTAL_STEP_LABELS: Record<PortalStep, string> = { welcome: "Welcome", payment: "Payment", details: "Details", build: "Build", review: "Review", live: "Live" };

export function portalStep(i: { stage: string; billingStatus: string | null; needsOpen: boolean; seenWelcome: boolean }): PortalStep {
  if (i.stage === "live" || i.stage === "paused") return "live";
  if (i.stage === "review") return "review";
  if (i.stage === "building") return "build";
  if (!i.seenWelcome) return "welcome";
  if (i.billingStatus === "unpaid" || i.billingStatus === "past_due") return "payment";
  if (i.needsOpen) return "details";
  return "build";
}

export function stepStates(current: PortalStep) {
  const idx = PORTAL_STEPS.indexOf(current);
  return PORTAL_STEPS.map((key, i) => ({ key, label: PORTAL_STEP_LABELS[key], state: (i < idx ? "done" : i === idx ? "current" : "upcoming") as "done" | "current" | "upcoming" }));
}
```

- [ ] **Step 4: Run it** — Expected: PASS (4 tests).

- [ ] **Step 5: Extract sections from the current `PortalView.tsx`** (move JSX verbatim, then swap `panelCls` → `appCard`, `primaryBtn` → `appPrimaryBtn`, `ghostBtn` → `appGhostBtn`, `inputCls` → `appInput`; replace default-palette status colours as noted). Read the current file first; line references are from commit 7835290.

  - `sections/NeedsSection.tsx` — props `{ token: string; needs: { id: string; label: string; done: boolean }[]; progress: { done: number; total: number }; needsWebsite: boolean }`. Body = the "What we need from you" `<section>` (old lines ~184–212, including `AddWebsite`). Heading text stays.
  - `sections/TryItSection.tsx` — props `{ hasChatbot: boolean; voice?: PortalServiceView }`. Body = the "Try it yourself" section (old ~215–231). Return `null` when neither exists.
  - `sections/CrewSection.tsx` — props `{ token: string; services: Record<string, PortalServiceView>; only?: string[]; schedule: VoiceSchedule | null; scheduleFallback: string; businessPhone: string; mode: "status" | "full" }`. Move `SERVICE_META`, `SCORE_LABELS`, `STATUS_LABELS` here. `mode: "full"` renders the old cards (old ~234–362) unchanged in behaviour; `mode: "status"` renders one compact row per service: icon, label, `StatusPill`. `only` filters keys (used by the Website tab). Replace `STATUS_LABELS` colour strings with tones for `StatusPill`: pending/manual/configured/dry_run → `idle` label as before; active/completed → `ok`; needs_setup → `waiting`; error → `flagged`.
  - `sections/FeedbackSection.tsx` — props `{ token: string; stage: Stage; onStage: (s: Stage) => void }`. Owns `note`, `sending`, `message` state and the `send()` function moved from `PortalView` (old ~74–121), and renders the old review/changes `<section>` (old ~365–390) when stage is review or live; otherwise renders only the status message if any.

- [ ] **Step 6: Create** `StepBar.tsx`

```tsx
"use client";

import { LuCheck } from "react-icons/lu";
import { focusRing } from "@/components/app/ui";
import type { PortalStep } from "@/lib/portal-step";

export function StepBar({ steps, viewing, onView }: { steps: { key: PortalStep; label: string; state: "done" | "current" | "upcoming" }[]; viewing: PortalStep; onView: (s: PortalStep) => void }) {
  const idx = steps.findIndex((s) => s.state === "current");
  return (
    <nav aria-label="Your progress">
      <p className="mb-3 text-sm text-text-secondary sm:hidden">Step {idx + 1} of {steps.length} · <span className="font-semibold text-text-primary">{steps[idx]?.label}</span></p>
      <div className="h-1 overflow-hidden rounded-full bg-white/[.06] sm:hidden" aria-hidden>
        <div className="h-full origin-left rounded-full bg-accent shadow-[0_0_12px_rgba(53,224,194,0.8)]" style={{ transform: `scaleX(${(idx + 1) / steps.length})` }} />
      </div>
      <ol className="hidden grid-cols-6 gap-2 sm:grid">
        {steps.map((s) => {
          const open = s.state !== "upcoming";
          const inner = (
            <>
              <span className={`block h-1 rounded-full ${s.state === "upcoming" ? "bg-white/[.06]" : "bg-accent shadow-[0_0_12px_rgba(53,224,194,0.7)]"}`} aria-hidden />
              <span className={`mt-2 flex items-center gap-1.5 text-xs ${s.state === "current" ? "font-semibold text-text-primary" : s.state === "done" ? "text-text-secondary" : "text-text-muted"}`}>
                {s.state === "done" && <LuCheck size={12} aria-hidden className="text-accent" />}{s.label}
                {viewing === s.key && s.state === "done" && <span className="sr-only"> (viewing)</span>}
              </span>
            </>
          );
          return (
            <li key={s.key} aria-current={s.state === "current" ? "step" : undefined}>
              {open ? <button type="button" onClick={() => onView(s.key)} className={`block min-h-11 w-full rounded-lg text-left cursor-pointer active:opacity-80 ${focusRing}`}>{inner}</button> : <div className="min-h-11">{inner}</div>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
```

- [ ] **Step 7: Create** `WelcomePanel.tsx`, `BuildPanel.tsx`, `LiveTabs.tsx`

`WelcomePanel.tsx`:

```tsx
"use client";
import { appPrimaryBtn } from "@/components/app/ui";

const STEPS = [
  ["Payment", "Start your plan. Future months are charged automatically, with a receipt each time."],
  ["Details", "Tell us the few things we need, like your website and phone setup."],
  ["Build", "We build your AI crew. A person on our team checks everything before you see it."],
  ["Review", "Try your chatbot, call your AI receptionist, and approve your website."],
  ["Live", "You approve, it goes live, and this portal becomes your home base."],
];

export function WelcomePanel({ name, onContinue }: { name: string; onContinue: () => void }) {
  return (
    <div>
      <p className="font-mono text-xs uppercase tracking-[0.08em] text-accent">Welcome</p>
      <h2 className="mt-3 font-display text-3xl font-extrabold tracking-[-0.035em] text-text-primary sm:text-4xl">Hi {name}, here&apos;s how this works.</h2>
      <ol className="mt-6 space-y-4">{STEPS.map(([t, d], i) => (
        <li key={t} className="flex gap-4"><span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-accent/12 text-sm font-bold text-accent">{i + 1}</span>
          <span><span className="block font-semibold text-text-primary">{t}</span><span className="text-sm text-text-secondary">{d}</span></span></li>))}</ol>
      <button type="button" onClick={onContinue} className={`${appPrimaryBtn} mt-8`}>Let&apos;s get started</button>
    </div>
  );
}
```

`BuildPanel.tsx`:

```tsx
"use client";
import type { ReactNode } from "react";

export function BuildPanel({ children }: { children: ReactNode }) {
  return (
    <div>
      <p className="font-mono text-xs uppercase tracking-[0.08em] text-accent">Build</p>
      <h2 className="mt-3 font-display text-3xl font-extrabold tracking-[-0.035em] text-text-primary">We&apos;re building your AI crew.</h2>
      <p className="mt-2 max-w-xl text-text-secondary">A person on our team checks every piece before you see it. We&apos;ll email you the moment it&apos;s ready for your review.</p>
      <div className="mt-6 space-y-6">{children}</div>
    </div>
  );
}
```

`LiveTabs.tsx`:

```tsx
"use client";

import { useState, type ReactNode } from "react";
import { focusRing } from "@/components/app/ui";

export type LiveTab = { key: string; label: string; content: ReactNode };

export function LiveTabs({ tabs }: { tabs: LiveTab[] }) {
  const [active, setActive] = useState(tabs[0]?.key);
  return (
    <div>
      <div role="tablist" aria-label="Your portal" className="flex gap-1 overflow-x-auto rounded-2xl bg-white/[.03] p-1">
        {tabs.map((t) => (
          <button key={t.key} role="tab" id={`tab-${t.key}`} aria-controls={`panel-${t.key}`} aria-selected={active === t.key} onClick={() => setActive(t.key)}
            className={`min-h-11 whitespace-nowrap rounded-xl px-4 text-sm font-semibold cursor-pointer active:scale-[.98] ${focusRing} ${active === t.key ? "bg-accent/12 text-accent" : "text-text-secondary hover:bg-white/[.05] hover:text-text-primary"}`}>{t.label}</button>
        ))}
      </div>
      {tabs.map((t) => <div key={t.key} role="tabpanel" id={`panel-${t.key}`} aria-labelledby={`tab-${t.key}`} hidden={active !== t.key} className="mt-6 space-y-6">{t.content}</div>)}
    </div>
  );
}
```

- [ ] **Step 8: Rewrite** `PortalView.tsx` — keep the `Props` interface, add `week: { chats: number; calls: number }`; remove `SiteNav`/`SiteFooter`/`PageGlow`/`Kicker`; keep the chatbot-script `useEffect`. Structure:

```tsx
"use client";

import { useEffect, useMemo, useState } from "react";
import { LuCalendar } from "react-icons/lu";
import { AppBackdrop } from "@/components/app/AppBackdrop";
import { appCard, appCardRaised, appGhostBtn } from "@/components/app/ui";
import { portalStep, stepStates, type PortalStep } from "@/lib/portal-step";
import type { PortalServiceView } from "@/lib/portal-view";
import type { Stage } from "@/lib/lifecycle";
import type { VoiceSchedule } from "@/lib/voice-schedule";
import { BillingCard, type BillingCardProps } from "./BillingCard";
import { SignOutButton } from "@/app/portal/SignOutButton";
import { StepBar } from "./StepBar";
import { WelcomePanel } from "./WelcomePanel";
import { BuildPanel } from "./BuildPanel";
import { LiveTabs, type LiveTab } from "./LiveTabs";
import { NeedsSection } from "./sections/NeedsSection";
import { TryItSection } from "./sections/TryItSection";
import { CrewSection } from "./sections/CrewSection";
import { FeedbackSection } from "./sections/FeedbackSection";

// interface Props { ...existing fields...; week: { chats: number; calls: number } }

const welcomeKey = (slug: string) => `jontri_portal_welcome_${slug}`;

export function PortalView(p: Props) {
  const [stage, setStage] = useState<Stage>(p.stage);
  const [seenWelcome, setSeenWelcome] = useState<boolean | null>(null);
  const [viewing, setViewing] = useState<PortalStep | null>(null);
  const hasChatbot = Boolean(p.services.chatbot?.embedCode);
  const voice = p.services["voice-agent"];

  useEffect(() => { /* chatbot script effect moved here unchanged */ }, [hasChatbot, p.slug, p.chatColor]);
  // Welcome shows once per browser. Blocked storage counts as seen (never trap a client on Welcome).
  useEffect(() => {
    try { setSeenWelcome(window.localStorage.getItem(welcomeKey(p.slug)) === "1"); } catch { setSeenWelcome(true); }
  }, [p.slug]);
  function finishWelcome() {
    try { window.localStorage.setItem(welcomeKey(p.slug), "1"); } catch { /* storage blocked */ }
    setSeenWelcome(true);
    setViewing(null);
  }

  const needsOpen = p.needs.some((n) => !n.done) || p.needsWebsite;
  const current = portalStep({ stage, billingStatus: p.billing.status, needsOpen, seenWelcome: seenWelcome ?? true });
  const steps = useMemo(() => stepStates(current), [current]);
  const shown = viewing ?? current;
  const crewProps = { token: p.token, services: p.services, schedule: p.schedule, scheduleFallback: p.scheduleFallback, businessPhone: p.businessPhone };
  const kickoff = (stage === "signed_up" || stage === "kickoff" || stage === "proposal") && (
    <a href={p.bookingUrl} target="_blank" rel="noopener noreferrer" className={appGhostBtn}><LuCalendar size={16} aria-hidden /> Book your kickoff call</a>
  );

  let panel: React.ReactNode;
  if (shown === "welcome") panel = <WelcomePanel name={p.name} onContinue={finishWelcome} />;
  else if (shown === "payment") panel = <div className="space-y-6"><BillingCard token={p.token} {...p.billing} />{kickoff}</div>;
  else if (shown === "details") panel = <div className="space-y-6"><NeedsSection token={p.token} needs={p.needs} progress={p.progress} needsWebsite={p.needsWebsite} />
    {!needsOpen && <p className="text-sm text-text-secondary">All done here. We&apos;ve got what we need.</p>}{kickoff}</div>;
  else if (shown === "build") panel = <BuildPanel>{needsOpen && <NeedsSection token={p.token} needs={p.needs} progress={p.progress} needsWebsite={p.needsWebsite} />}<CrewSection {...crewProps} mode="status" />{kickoff}</BuildPanel>;
  else if (shown === "review") panel = <div className="space-y-6"><TryItSection hasChatbot={hasChatbot} voice={voice} /><CrewSection {...crewProps} mode="full" /><FeedbackSection token={p.token} stage={stage} onStage={setStage} /></div>;
  else {
    const tabs: LiveTab[] = [
      { key: "overview", label: "Overview", content: (<>
        {stage === "paused" && <p role="status" className={`${appCard} p-4 text-sm text-text-secondary`}>Your services are paused. Reply to any Jontri email to restart.</p>}
        <div className="grid grid-cols-2 gap-4">
          <div className={`${appCard} p-5`}><p className="font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted">Chats this week</p><p className="mt-2 font-display text-3xl font-extrabold text-text-primary">{p.week.chats}</p></div>
          <div className={`${appCard} p-5`}><p className="font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted">Calls this week</p><p className="mt-2 font-display text-3xl font-extrabold text-text-primary">{p.week.calls}</p></div>
        </div>
        <CrewSection {...crewProps} mode="status" />
        <FeedbackSection token={p.token} stage={stage} onStage={setStage} />
      </>) },
      { key: "services", label: "Services", content: (<><TryItSection hasChatbot={hasChatbot} voice={voice} /><CrewSection {...crewProps} mode="full" /></>) },
      ...(p.services.website ? [{ key: "website", label: "Website", content: <CrewSection {...crewProps} only={["website"]} mode="full" /> }] : []),
      { key: "billing", label: "Billing", content: <BillingCard token={p.token} {...p.billing} /> },
    ];
    panel = <LiveTabs tabs={tabs} />;
  }

  return (
    <div className="app-shell relative isolate">
      <AppBackdrop />
      <header className="mx-auto flex max-w-4xl items-center gap-3 px-4 pt-8 sm:px-6">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent/15 font-display font-extrabold text-accent">J</span>
        <span className="text-sm text-text-secondary"><span className="font-semibold text-text-primary">{p.name}</span> · Client portal</span>
        {p.signedIn && <span className="ml-auto"><SignOutButton /></span>}
      </header>
      <main className="mx-auto max-w-4xl space-y-6 px-4 pb-16 pt-8 sm:px-6">
        {current !== "live" && <StepBar steps={steps} viewing={shown} onView={(s) => setViewing(s === current ? null : s)} />}
        {seenWelcome === null ? <div className={`${appCardRaised} h-72 animate-pulse motion-reduce:animate-none`} /> : <section className={`${appCardRaised} p-6 sm:p-8`}>{panel}</section>}
        {viewing && viewing !== current && <button type="button" onClick={() => setViewing(null)} className={appGhostBtn}>Back to your current step</button>}
      </main>
    </div>
  );
}
```

Notes for the implementer: `FeedbackSection` renders the review box only for `review`/`live` (same rule as before). When approval flips `stage` to `live`, `current` becomes `live` and the Live tabs render with no reload. Check that `SignOutButton` accepts no props (it accepted `className` before; pass none or keep `className=""`).

- [ ] **Step 9: Portal page data** — in `src/app/p/[token]/page.tsx`, before the `return`, add:

```ts
  const since7 = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const since35 = new Date(Date.now() - 35 * 86_400_000).toISOString().slice(0, 10);
  const [{ count: chats }, { data: auditRows }] = await Promise.all([
    supabase.from("chat_events").select("id", { count: "exact", head: true }).eq("slug", client.slug).eq("kind", "conversation").gte("created_at", since7),
    supabase.from("weekly_audits").select("slug, week_start, checks").eq("slug", client.slug).gte("week_start", since35),
  ]);
  const week = conversationsThisWeek(chats || 0, (auditRows || []) as AuditRow[]);
```

import `{ conversationsThisWeek, type AuditRow } from "@/lib/dashboard-home"` and pass `week={week}` to `PortalView`.

- [ ] **Step 10: `/portal` picker** — in `src/app/portal/page.tsx`, replace the outer wrapper and any `SiteNav`/`SiteFooter`/`PageGlow` with `<div className="app-shell relative isolate"><AppBackdrop />…</div>`, and swap `panelCls` for `appCard` on the business list items (keep links, hover, focus states). Do not touch `/sign-in`.

- [ ] **Step 11: Verify**
  - `npm test` (all pass), `npx tsc --noEmit`, `npx eslint src/app/p src/app/portal src/lib/portal-step.ts` (0 errors).
  - `grep -rn "yellow-\|emerald-\|purple-\|red-500\|transition-all" src/app/p src/app/portal src/app/dashboard src/components/app` → no output.
  - Dev on 3100 with the test client `jontri-voice-test` (stage `building`): portal shows the step bar with Build current; clicking Welcome/Payment/Details (done) opens them and "Back to your current step" returns. In the browser devtools, temporarily change nothing in the DB; instead check `review` and `live` rendering by reading the code paths (do not edit the live client's stage). Confirm no horizontal scroll at 375 width.
  - Manual review→live check (Review Focus 5): only if a disposable test client in `review` exists; otherwise ledger "not exercised live; covered by portalStep test".

- [ ] **Step 12: Commit**

```bash
git add src/lib/portal-step.ts src/lib/portal-step.test.ts "src/app/p/[token]/PortalView.tsx" "src/app/p/[token]/page.tsx" "src/app/p/[token]/StepBar.tsx" "src/app/p/[token]/WelcomePanel.tsx" "src/app/p/[token]/BuildPanel.tsx" "src/app/p/[token]/LiveTabs.tsx" "src/app/p/[token]/sections/NeedsSection.tsx" "src/app/p/[token]/sections/TryItSection.tsx" "src/app/p/[token]/sections/CrewSection.tsx" "src/app/p/[token]/sections/FeedbackSection.tsx" src/app/portal/page.tsx
git commit -m "Client portal: step bar (Welcome, Payment, Details, Build, Review, Live), live tabs, app look

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Visual pass against the reference (two rounds) and final checks

**Files:**
- Create (scratchpad, not committed): a Playwright script that signs in as owner and screenshots pages.
- Modify: any of the files from Tasks 1–6 to fix what the screenshots show.

**Interfaces:**
- Consumes: everything above. Produces nothing new.

- [ ] **Step 1: Screenshot script** in the session scratchpad (`shot-app.mjs`): launch Chromium via the project's Playwright (`createRequire` on the project's `package.json`, as in the 3a `shot-site.mjs`); POST `/api/auth` with `ADMIN_PASSWORD` from `.env.local` to get the owner cookie; for widths 1280 and 375 screenshot full-page: `/dashboard`, `/dashboard/review`, `/dashboard/clients`, `/dashboard/workforce`, `/dashboard/billing`, `/dashboard/packages`, and the test client's portal `/p/<portal_token>` (read the token with a Supabase select; do not print secrets). Log `document.documentElement.scrollWidth > innerWidth` per page.

- [ ] **Step 2: Round 1** — start dev on 3100, run the script, Read every PNG. Compare against the seven reference screenshots for: background depth and glow placement, card glass/edge highlights, tile number size, sidebar active glow, workforce ring and connector glow, chart bar glow, step bar clarity, spacing rhythm. List concrete mismatches.

- [ ] **Step 3: Fix** the mismatches (tokens/classes only; no new features). Expected: `grep -rn "transition-all" src` → no output.

- [ ] **Step 4: Round 2** — re-run the script, Read the PNGs, confirm each round-1 item is fixed; fix anything new and re-shoot until clean. Also confirm the public homepage `/` and `/sign-in` are pixel-identical in look to before (screenshot both at 1280 and compare with a pre-change screenshot taken from `git stash`-free main build if needed — simplest: open them and confirm aqua-on-#0b0c0e marketing palette, no green-black).

- [ ] **Step 5: Final checks** — stop dev; `npm test` → all pass; `npx eslint` → 0 errors; `npx next build` → succeeds.

- [ ] **Step 6: Commit**

```bash
git add <each file changed in steps 3–4, by explicit path>
git commit -m "Redesign visual pass: match reference depth, glow and spacing

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
