"use client";

import { LuCheck } from "react-icons/lu";
import { appCard } from "@/components/app/ui";
import { AddWebsite } from "../AddWebsite";

/** "What we need from you": the client's open checklist items, plus adding a website when a service needs one. */
export function NeedsSection({ token, needs, progress, needsWebsite }: { token: string; needs: { id: string; label: string; done: boolean }[]; progress: { done: number; total: number }; needsWebsite: boolean }) {
  if (needs.length === 0 && !needsWebsite) return null;
  return (
    <section aria-labelledby="needs-h">
      <h2 id="needs-h" className="mb-1 font-display text-2xl font-bold text-text-primary">What we need from you</h2>
      <p className="mb-3 text-sm text-text-muted">
        Setup progress: {progress.done} of {progress.total} steps done
      </p>
      <ul className="space-y-2">
        {needs.map((n) => (
          <li key={n.id} className={`${appCard} flex items-center gap-3 px-4 py-3 text-sm`}>
            <span
              className={`flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full ${n.done ? "bg-accent text-accent-ink" : "bg-white/[.06] text-text-muted"}`}
              aria-hidden
            >
              {n.done ? <LuCheck size={14} /> : null}
            </span>
            <span className={n.done ? "text-text-muted line-through" : "text-text-primary"}>
              {n.label}
              <span className="sr-only">{n.done ? " (done)" : " (to do)"}</span>
            </span>
          </li>
        ))}
      </ul>
      {needsWebsite && (
        <div className={`${appCard} mt-2 px-4 py-3`}>
          <p className="text-sm text-text-primary">Add your website so we can finish your setup</p>
          <AddWebsite token={token} />
        </div>
      )}
    </section>
  );
}
