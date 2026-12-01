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

export type Tone = "ok" | "waiting" | "flagged" | "idle";
const TONE: Record<Tone, string> = {
  ok: "bg-accent/12 text-accent",
  waiting: "bg-[var(--app-amber)]/12 text-[var(--app-amber)]",
  flagged: "bg-[var(--app-red)]/12 text-[var(--app-red)]",
  idle: "bg-white/[.06] text-text-muted",
};

export function StatusPill({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${TONE[tone]}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />
      {children}
    </span>
  );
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
  return (
    <Link href={href} className={`${appCard} block p-5 cursor-pointer transition-[transform,opacity] ${spring} hover:-translate-y-0.5 active:scale-[.99] ${focusRing}`}>
      {body}
    </Link>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="font-display text-3xl font-extrabold tracking-[-0.035em] text-text-primary sm:text-4xl">{title}</h1>
        {subtitle && <p className="mt-1.5 text-sm text-text-secondary">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function LoadError({ onRetry, what = "this" }: { onRetry: () => void; what?: string }) {
  return (
    <div role="alert" className={`${appCard} flex flex-wrap items-center justify-between gap-3 p-5 text-sm text-text-secondary`}>
      <span>Couldn&apos;t load {what}.</span>
      <button type="button" onClick={onRetry} className={appGhostBtn}>
        Retry
      </button>
    </div>
  );
}
