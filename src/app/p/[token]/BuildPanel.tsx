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
