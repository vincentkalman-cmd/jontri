"use client";

import { useState } from "react";
import { formatUsd } from "@/lib/app-format";
import { focusRing } from "@/components/app/ui";

/** 12 glowing bars; the current month is highlighted. Hover, tap or focus a bar to read its amount. */
export function RevenueChart({ months }: { months: { key: string; label: string; total: number }[] }) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(1, ...months.map((m) => m.total));
  const shown = active ?? months.length - 1;
  return (
    <div>
      <p className="font-display text-2xl font-extrabold text-text-primary" aria-live="polite">
        {formatUsd(months[shown]?.total || 0)} <span className="text-sm font-medium text-text-muted">{months[shown]?.label}</span>
      </p>
      <div className="mt-4 flex h-48 items-end gap-1.5 sm:gap-2.5" role="group" aria-label="Revenue collected per month">
        {months.map((m, i) => {
          const current = i === months.length - 1;
          return (
            <button
              key={m.key}
              type="button"
              aria-label={`${m.label} ${m.key.slice(0, 4)}: ${formatUsd(m.total)}`}
              onMouseEnter={() => setActive(i)}
              onMouseLeave={() => setActive(null)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
              onClick={() => setActive(i)}
              className={`group flex h-full flex-1 cursor-pointer flex-col items-center justify-end gap-2 rounded-md ${focusRing}`}
            >
              <span
                style={{ transform: `scaleY(${Math.max(0.02, m.total / max)})` }}
                className={`block h-full w-full origin-bottom rounded-t-md transition-[transform,opacity] duration-300 ease-[cubic-bezier(.34,1.56,.64,1)] motion-reduce:transition-none ${
                  current
                    ? "bg-[linear-gradient(180deg,#f2b24c,rgba(242,178,76,0.35))] shadow-[0_0_24px_-4px_rgba(242,178,76,0.7)]"
                    : `bg-[linear-gradient(180deg,#35e0c2,rgba(53,224,194,0.18))] shadow-[0_0_20px_-6px_rgba(53,224,194,0.6)] ${active === i ? "opacity-100" : "opacity-75 group-hover:opacity-100"}`
                }`}
              />
              <span className="text-[10px] text-text-muted" aria-hidden>
                {m.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
