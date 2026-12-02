"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { LuCalendar } from "react-icons/lu";
import { AppBackdrop } from "@/components/app/AppBackdrop";
import { appCard, appCardRaised, appGhostBtn } from "@/components/app/ui";
import { portalStep, stepStates, showBillingCard, detailsOpen, splitCrew, type PortalStep } from "@/lib/portal-step";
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
import type { DomainView } from "@/lib/site-domain-actions";
import type { PortalLead } from "./page";
import { relativeDays } from "@/lib/app-format";

interface Props {
  token: string;
  name: string;
  industry: string;
  slug: string;
  stage: Stage;
  steps: { key: Stage; label: string; state: "done" | "current" | "upcoming" }[];
  services: Record<string, PortalServiceView>;
  needs: { id: string; label: string; done: boolean }[];
  progress: { done: number; total: number };
  bookingUrl: string;
  chatColor: string;
  schedule: VoiceSchedule | null;
  scheduleFallback: string;
  businessPhone: string;
  billing: Omit<BillingCardProps, "token">;
  needsWebsite: boolean;
  signedIn: boolean;
  week: { chats: number; calls: number };
  site: { domain: DomainView | null; leads: PortalLead[]; leadsThisWeek: number; at: number };
}

const welcomeKey = (slug: string) => `jontri_portal_welcome_${slug}`;
const noSubscribe = () => () => {};

/** "1" once this browser has seen Welcome. Blocked storage counts as seen, so nobody gets stuck on Welcome. Null before hydration. */
function useSeenWelcome(slug: string): string | null {
  return useSyncExternalStore(
    noSubscribe,
    () => {
      try {
        return window.localStorage.getItem(welcomeKey(slug)) === "1" ? "1" : "0";
      } catch {
        return "1";
      }
    },
    () => null,
  );
}

export function PortalView(p: Props) {
  const [stage, setStage] = useState<Stage>(p.stage);
  const [dismissedWelcome, setDismissedWelcome] = useState(false);
  const [viewing, setViewing] = useState<PortalStep | null>(null);
  const stored = useSeenWelcome(p.slug);
  // Only once approved: drafts never load the bubble or show the code.
  const hasChatbot = Boolean(p.services.chatbot?.embedCode);
  const voice = p.services["voice-agent"];

  // Load the client's own chatbot so they can try it (bottom-right bubble).
  useEffect(() => {
    if (!hasChatbot) return;
    const s = document.createElement("script");
    s.src = `/api/chatbot?client=${encodeURIComponent(p.slug)}&color=${encodeURIComponent(p.chatColor)}`;
    s.async = true;
    document.body.appendChild(s);
    return () => {
      s.remove();
    };
  }, [hasChatbot, p.slug, p.chatColor]);

  function finishWelcome() {
    try {
      window.localStorage.setItem(welcomeKey(p.slug), "1");
    } catch {
      /* storage blocked: Welcome is dismissed for this visit */
    }
    setDismissedWelcome(true);
    setViewing(null);
  }

  const needsOpen = detailsOpen({ needsWebsite: p.needsWebsite });
  const crew = splitCrew(p.services);
  const seenWelcome = dismissedWelcome || stored !== "0";
  const current = portalStep({ stage, billingStatus: p.billing.status, needsOpen, seenWelcome });
  const steps = stepStates(current);
  const shown = viewing && steps.find((s) => s.key === viewing)?.state === "done" ? viewing : current;
  const crewProps = { token: p.token, services: p.services, schedule: p.schedule, scheduleFallback: p.scheduleFallback, businessPhone: p.businessPhone, domain: p.site.domain };
  const kickoff = (stage === "signed_up" || stage === "kickoff" || stage === "proposal") && (
    <a href={p.bookingUrl} target="_blank" rel="noopener noreferrer" className={appGhostBtn}>
      <LuCalendar size={16} aria-hidden /> Book your kickoff call
    </a>
  );
  const needsSection = <NeedsSection token={p.token} needs={p.needs} progress={p.progress} needsWebsite={p.needsWebsite} />;

  let panel: React.ReactNode;
  if (shown === "welcome") {
    panel = <WelcomePanel name={p.name} onContinue={finishWelcome} />;
  } else if (shown === "payment") {
    panel = (
      <div className="space-y-6">
        <StepHeading kicker="Payment" title="Your first month" text="Future months are charged automatically. You'll get a receipt each time." />
        <BillingCard token={p.token} {...p.billing} />
        {kickoff}
      </div>
    );
  } else if (shown === "details") {
    panel = (
      <div className="space-y-6">
        <StepHeading kicker="Details" title="A few things we need from you" text="Add your website below and we'll take it from there. Anything else on the list can wait." />
        {needsSection}
        {!needsOpen && <p className="text-sm text-text-secondary">All done here. We&apos;ve got what we need.</p>}
        {kickoff}
      </div>
    );
  } else if (shown === "build") {
    panel = (
      <BuildPanel>
        {needsSection}
        {crew.building.length > 0 && <CrewSection {...crewProps} only={crew.building} mode="status" />}
        {crew.ready.length > 0 && (
          <>
            <TryItSection hasChatbot={hasChatbot} voice={voice} />
            <CrewSection {...crewProps} only={crew.ready} mode="full" />
          </>
        )}
        {kickoff}
      </BuildPanel>
    );
  } else if (shown === "review") {
    panel = (
      <div className="space-y-6">
        <StepHeading kicker="Review" title="Your AI crew is ready to try" text="Try everything, then approve it to go live or tell us what to change." />
        <TryItSection hasChatbot={hasChatbot} voice={voice} />
        <CrewSection {...crewProps} mode="full" />
        <FeedbackSection token={p.token} stage={stage} onStage={setStage} />
      </div>
    );
  } else {
    const tabs: LiveTab[] = [
      {
        key: "overview",
        label: "Overview",
        content: (
          <>
            {stage === "paused" && (
              <p role="status" className={`${appCard} p-4 text-sm text-text-secondary`}>
                Your services are paused. Reply to any Jontri email to restart.
              </p>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Stat label="Chats this week" value={p.week.chats} />
              <Stat label="Calls this week" value={p.week.calls} />
              <Stat label="Messages this week" value={p.site.leadsThisWeek} />
            </div>
            {p.site.leads.length > 0 && (
              <section aria-labelledby="leads-h" className={`${appCard} p-5`}>
                <h2 id="leads-h" className="font-display text-xl font-bold text-text-primary">Messages from your website</h2>
                <ul className="mt-2 divide-y divide-white/[.05]">
                  {p.site.leads.map((l) => (
                    <li key={l.id} className="py-3 text-sm">
                      <p className="text-text-primary">
                        {l.name || "Someone"} <span className="text-text-muted">· {relativeDays(l.created_at, p.site.at)}</span>
                      </p>
                      {(l.email || l.phone) && <p className="text-text-secondary">{[l.email, l.phone].filter(Boolean).join(" · ")}</p>}
                      {l.message && <p className="mt-1 line-clamp-2 text-text-secondary">{l.message}</p>}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <CrewSection {...crewProps} mode="status" />
            <FeedbackSection token={p.token} stage={stage} onStage={setStage} />
          </>
        ),
      },
      {
        key: "services",
        label: "Services",
        content: (
          <>
            <TryItSection hasChatbot={hasChatbot} voice={voice} />
            <CrewSection {...crewProps} only={Object.keys(p.services).filter((k) => k !== "website")} mode="full" />
          </>
        ),
      },
      ...(p.services.website ? [{ key: "website", label: "Website", content: <CrewSection {...crewProps} only={["website"]} mode="full" /> }] : []),
      { key: "billing", label: "Billing", content: <BillingCard token={p.token} {...p.billing} /> },
    ];
    panel = <LiveTabs tabs={tabs} />;
  }

  return (
    <div className="app-shell relative isolate">
      <AppBackdrop />
      <header className="mx-auto flex max-w-4xl flex-wrap items-center gap-3 px-4 pt-8 sm:px-6">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent/15 font-display font-extrabold text-accent shadow-[0_0_24px_-4px_rgba(53,224,194,0.6)]" aria-hidden>
          J
        </span>
        <p className="min-w-0 text-sm text-text-secondary">
          <span className="font-semibold text-text-primary">{p.name}</span> · Client portal
        </p>
        {p.signedIn && (
          <span className="ml-auto">
            <SignOutButton />
          </span>
        )}
      </header>
      <main className="mx-auto max-w-4xl space-y-6 px-4 pb-16 pt-8 sm:px-6">
        {current !== "live" && stored !== null && <StepBar steps={steps} viewing={shown} onView={(s) => setViewing(s === current ? null : s)} />}
        {stored !== null && showBillingCard({ step: current, billingStatus: p.billing.status, justPaid: p.billing.justPaid }) && <BillingCard token={p.token} {...p.billing} />}
        {stored === null ? (
          <div className={`${appCardRaised} h-72 animate-pulse motion-reduce:animate-none`} />
        ) : current === "live" ? (
          panel
        ) : (
          <section className={`${appCardRaised} p-6 sm:p-8`}>{panel}</section>
        )}
        {shown !== current && (
          <button type="button" onClick={() => setViewing(null)} className={appGhostBtn}>
            Back to your current step
          </button>
        )}
      </main>
    </div>
  );
}

function StepHeading({ kicker, title, text }: { kicker: string; title: string; text: string }) {
  return (
    <div>
      <p className="font-mono text-xs uppercase tracking-[0.08em] text-accent">{kicker}</p>
      <h2 className="mt-3 font-display text-3xl font-extrabold tracking-[-0.035em] text-text-primary">{title}</h2>
      <p className="mt-2 max-w-xl text-text-secondary">{text}</p>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className={`${appCard} p-5`}>
      <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-text-muted">{label}</p>
      <p className="mt-2 font-display text-3xl font-extrabold text-text-primary">{value}</p>
    </div>
  );
}
