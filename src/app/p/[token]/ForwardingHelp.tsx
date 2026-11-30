import { LuChevronDown } from "react-icons/lu";
import { forwardingGuide } from "@/lib/forwarding";

/** "Use your existing business number" — carrier-by-carrier forwarding steps with the AI number filled in. */
export function ForwardingHelp({ aiNumber }: { aiNumber: string }) {
  const guide = forwardingGuide(aiNumber);
  if (!guide) return null;

  return (
    <details className="group mt-4 bg-bg-primary/50 border border-border rounded-lg">
      <summary className="flex items-center justify-between gap-3 cursor-pointer list-none p-4 rounded-lg text-sm font-semibold text-text-primary hover:text-accent-light active:opacity-80 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
        <span>
          Keep your existing number
          <span className="block font-normal text-text-secondary mt-0.5">
            Forward your business line to your AI receptionist. Customers keep calling the number they already know.
          </span>
        </span>
        <LuChevronDown size={18} aria-hidden className="flex-shrink-0 text-text-muted transition-transform group-open:rotate-180" />
      </summary>
      <div className="px-4 pb-4 space-y-4">
        <p className="text-sm text-text-secondary">
          Dial these codes <strong className="text-text-primary font-semibold">from your business phone</strong>. Most owners forward only the calls they miss, so you still answer when you can and the AI catches the rest.
        </p>
        {guide.map((c) => (
          <div key={c.carrier}>
            <h4 className="text-sm font-semibold text-text-primary mb-1.5">{c.carrier}</h4>
            <ul className="space-y-1.5">
              {c.steps.map((s) => (
                <li key={s.label} className="text-sm text-text-secondary">
                  {s.label}
                  {s.dial && (
                    <>
                      {" "}
                      <code className="font-mono text-accent bg-bg-card border border-border rounded px-1.5 py-0.5 whitespace-nowrap">{s.dial}</code>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
        <p className="text-xs text-text-muted">
          After setting it up, call your business number from another phone to check that the AI answers. Stuck? Reply to any Jontri email and we&apos;ll walk you through it.
        </p>
      </div>
    </details>
  );
}
