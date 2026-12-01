"use client";

import { LuCheck } from "react-icons/lu";
import { focusRing } from "@/components/app/ui";
import type { PortalStep } from "@/lib/portal-step";

/** Welcome → … → Live. Done steps can be reopened to look back; later steps are locked. */
export function StepBar({ steps, viewing, onView }: { steps: { key: PortalStep; label: string; state: "done" | "current" | "upcoming" }[]; viewing: PortalStep; onView: (s: PortalStep) => void }) {
  const idx = steps.findIndex((s) => s.state === "current");
  return (
    <nav aria-label="Your progress">
      <p className="mb-3 text-sm text-text-secondary sm:hidden">
        Step {idx + 1} of {steps.length} · <span className="font-semibold text-text-primary">{steps[idx]?.label}</span>
      </p>
      <div className="h-1 overflow-hidden rounded-full bg-white/[.06] sm:hidden" aria-hidden>
        <div className="h-full origin-left rounded-full bg-accent shadow-[0_0_12px_rgba(53,224,194,0.8)]" style={{ transform: `scaleX(${(idx + 1) / steps.length})` }} />
      </div>
      <ol className="hidden grid-cols-6 gap-2 sm:grid">
        {steps.map((s) => {
          const open = s.state !== "upcoming";
          const isViewing = viewing === s.key;
          const content = (
            <>
              <span
                className={`block h-1 rounded-full ${s.state === "upcoming" ? "bg-white/[.06]" : "bg-accent shadow-[0_0_12px_rgba(53,224,194,0.7)]"} ${isViewing && s.state === "done" ? "opacity-100" : s.state === "done" ? "opacity-70" : ""}`}
                aria-hidden
              />
              <span
                className={`mt-2 flex items-center gap-1.5 text-xs ${s.state === "current" || isViewing ? "font-semibold text-text-primary" : s.state === "done" ? "text-text-secondary" : "text-text-muted"}`}
              >
                {s.state === "done" && <LuCheck size={12} aria-hidden className="text-accent" />}
                {s.label}
                {s.state === "done" && <span className="sr-only"> (done)</span>}
              </span>
            </>
          );
          return (
            <li key={s.key} aria-current={s.state === "current" ? "step" : undefined}>
              {open ? (
                <button type="button" onClick={() => onView(s.key)} aria-pressed={isViewing} className={`block min-h-11 w-full cursor-pointer rounded-lg pt-2 text-left hover:opacity-90 active:opacity-80 ${focusRing}`}>
                  {content}
                </button>
              ) : (
                <div className="min-h-11 pt-2">{content}</div>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
