"use client";

import { appPrimaryBtn } from "@/components/app/ui";

const STEPS: [string, string][] = [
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
      <ol className="mt-6 space-y-4">
        {STEPS.map(([t, d], i) => (
          <li key={t} className="flex gap-4">
            <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-accent/12 text-sm font-bold text-accent">{i + 1}</span>
            <span>
              <span className="block font-semibold text-text-primary">{t}</span>
              <span className="text-sm text-text-secondary">{d}</span>
            </span>
          </li>
        ))}
      </ol>
      <button type="button" onClick={onContinue} className={`${appPrimaryBtn} mt-8`}>
        Let&apos;s get started
      </button>
    </div>
  );
}
