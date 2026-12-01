"use client";

import { useState, type ReactNode } from "react";
import { focusRing } from "@/components/app/ui";

export type LiveTab = { key: string; label: string; content: ReactNode };

/** The client's home once live: Overview, Services, Website, Billing. */
export function LiveTabs({ tabs }: { tabs: LiveTab[] }) {
  const [active, setActive] = useState(tabs[0]?.key);
  return (
    <div>
      <div role="tablist" aria-label="Your portal" className="flex gap-1 overflow-x-auto rounded-2xl bg-white/[.03] p-1">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            id={`tab-${t.key}`}
            aria-controls={`panel-${t.key}`}
            aria-selected={active === t.key}
            onClick={() => setActive(t.key)}
            className={`min-h-11 cursor-pointer whitespace-nowrap rounded-xl px-4 text-sm font-semibold active:scale-[.98] ${focusRing} ${
              active === t.key ? "bg-accent/12 text-accent" : "text-text-secondary hover:bg-white/[.05] hover:text-text-primary"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tabs.map((t) => (
        <div key={t.key} role="tabpanel" id={`panel-${t.key}`} aria-labelledby={`tab-${t.key}`} hidden={active !== t.key} className="mt-6 space-y-6">
          {t.content}
        </div>
      ))}
    </div>
  );
}
