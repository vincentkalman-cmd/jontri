"use client";

import type { IconType } from "react-icons";
import {
  LuPhoneCall, LuMessagesSquare, LuGlobe, LuCrosshair, LuSearch, LuStar, LuSparkles, LuRepeat,
  LuChartBar, LuWorkflow, LuCalculator, LuHandshake, LuSettings, LuWrench,
} from "react-icons/lu";
import { appCard, StatusPill, focusRing, type Tone } from "@/components/app/ui";
import type { PortalServiceView } from "@/lib/portal-view";
import { formatUsPhone } from "@/lib/lifecycle";
import type { VoiceSchedule } from "@/lib/voice-schedule";
import { ScheduleEditor } from "@/components/ScheduleEditor";
import { ForwardingHelp } from "../ForwardingHelp";
import { PhoneChoice } from "../PhoneChoice";
import { WebsiteReview } from "../WebsiteReview";
import { DomainCard } from "@/components/app/DomainCard";
import type { DomainView } from "@/lib/site-domain-actions";

const SCORE_LABELS: Record<string, string> = { seo: "Google SEO", ai: "AI search", speed: "Speed & mobile", trust: "Trust signals" };

const SERVICE_META: Record<string, { label: string; icon: IconType; description: string }> = {
  "voice-agent": { label: "AI Voice Agent", icon: LuPhoneCall, description: "24/7 AI-powered phone agent handling calls, booking appointments, and answering questions." },
  chatbot: { label: "AI Chatbot", icon: LuMessagesSquare, description: "Website chatbot that answers visitor questions, captures leads, and books meetings." },
  website: { label: "Website Design", icon: LuGlobe, description: "A modern website built for conversions, Google and AI search, and mobile." },
  prospector: { label: "Lead Generation", icon: LuCrosshair, description: "Automated lead prospecting, qualification, and personalized outreach." },
  "seo-audit": { label: "SEO Optimization", icon: LuSearch, description: "Ongoing SEO monitoring, keyword tracking, and optimization recommendations." },
  "review-mgmt": { label: "Review Management", icon: LuStar, description: "Automated review monitoring, responses, and reputation management." },
  "ai-seo": { label: "AI Platform SEO", icon: LuSparkles, description: "Optimized for AI search engines — ChatGPT, Perplexity, Google AI Overviews." },
  "follow-up": { label: "Automated Follow-Ups", icon: LuRepeat, description: "Intelligent follow-up sequences that nurture leads automatically." },
  reporting: { label: "Reporting Dashboard", icon: LuChartBar, description: "Monthly performance reports with AI-powered insights." },
  "n8n-workflows": { label: "Custom Workflows", icon: LuWorkflow, description: "Custom automation workflows tailored to your business processes." },
  "ai-estimating": { label: "AI Estimating", icon: LuCalculator, description: "AI-powered estimating and quoting for faster, more accurate proposals." },
  "strategy-calls": { label: "Strategy Calls", icon: LuHandshake, description: "Dedicated strategy sessions with your AI automation team." },
};

const STATUS_LABELS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: "Setting up", tone: "idle" },
  configured: { label: "Configured", tone: "ok" },
  active: { label: "Active", tone: "ok" },
  completed: { label: "Active", tone: "ok" },
  dry_run: { label: "Testing", tone: "idle" },
  needs_setup: { label: "Waiting on info", tone: "waiting" },
  manual: { label: "In progress", tone: "idle" },
  error: { label: "Being fixed", tone: "flagged" },
};

const inner = "mt-4 rounded-xl bg-bg-primary/60 p-4 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]";

type Props = {
  token: string;
  services: Record<string, PortalServiceView>;
  only?: string[];
  schedule: VoiceSchedule | null;
  scheduleFallback: string;
  businessPhone: string;
  mode: "status" | "full";
  domain?: DomainView | null;
};

/** "Your AI crew": one compact status row per service, or the full cards with scores, setup and review. */
export function CrewSection(p: Props) {
  const entries = Object.entries(p.services).filter(([k]) => !p.only || p.only.includes(k));

  if (p.mode === "status") {
    return (
      <section aria-labelledby="crew-status-h">
        <h2 id="crew-status-h" className="mb-3 font-display text-xl font-bold text-text-primary">Your AI crew</h2>
        {entries.length === 0 ? (
          <p className="text-sm text-text-secondary">We&apos;ll list your services here after your kickoff call.</p>
        ) : (
          <ul className={`${appCard} divide-y divide-white/[.05] px-4`}>
            {entries.map(([key, svc]) => {
              const meta = SERVICE_META[key] || { label: key, icon: LuSettings, description: "" };
              const Icon = meta.icon;
              const s = STATUS_LABELS[svc.status] || { label: svc.status, tone: "idle" as Tone };
              return (
                <li key={key} className="flex items-center gap-3 py-3 text-sm">
                  <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-accent/12 text-accent">
                    <Icon size={18} aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1 font-medium text-text-primary">{meta.label}</span>
                  <StatusPill tone={s.tone}>{s.label}</StatusPill>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    );
  }

  return (
    <section aria-labelledby="crew-h">
      <h2 id="crew-h" className="mb-1 font-display text-2xl font-bold text-text-primary">Your AI crew</h2>
      <p className="mb-4 text-sm text-text-secondary">Everything Jontri is setting up for your business, and its current status.</p>
      {entries.length === 0 ? (
        <div className={`${appCard} py-16 text-center`}>
          <LuWrench size={30} className="mx-auto mb-3 text-accent" aria-hidden />
          <p className="text-sm text-text-secondary">We&apos;ll list your services here after your kickoff call.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {entries.map(([key, svc]) => {
            const meta = SERVICE_META[key] || { label: key, icon: LuSettings, description: "" };
            const Icon = meta.icon;
            const s = STATUS_LABELS[svc.status] || { label: svc.status, tone: "idle" as Tone };
            return (
              <div key={key} className={`${appCard} p-6`}>
                <div className="mb-3 flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl bg-accent/12 text-accent">
                      <Icon size={20} aria-hidden />
                    </span>
                    <div>
                      <h3 className="font-semibold text-text-primary">{meta.label}</h3>
                      <p className="text-xs text-text-muted">{meta.description}</p>
                    </div>
                  </div>
                  <span className="flex-shrink-0">
                    <StatusPill tone={s.tone}>{s.label}</StatusPill>
                  </span>
                </div>

                {svc.scores && (
                  <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {Object.entries(svc.scores).map(([k, v]) => (
                      <div key={k} className="rounded-xl bg-bg-primary/60 p-3 text-center shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
                        <p className="font-display text-2xl font-extrabold leading-none text-text-primary">{v}</p>
                        <p className="mt-1.5 text-[11px] text-text-muted">{SCORE_LABELS[k] || k}</p>
                      </div>
                    ))}
                  </div>
                )}

                {svc.fixes && svc.fixes.length > 0 && (
                  <ul className="mt-4 space-y-2">
                    {svc.fixes.map((f, i) => (
                      <li key={i} className="rounded-lg bg-bg-primary/50 px-3 py-2 text-sm text-text-secondary shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
                        <span className="font-medium text-text-primary">{f.label}:</span> {f.fix}
                      </li>
                    ))}
                  </ul>
                )}

                {typeof svc.aiScore === "number" && (
                  <p className="mt-4 text-sm text-text-secondary">
                    AI search visibility: <span className="font-semibold text-text-primary">{svc.aiScore}/10</span>
                  </p>
                )}

                {svc.recommendations && svc.recommendations.length > 0 && (
                  <ul className="mt-3 space-y-2">
                    {svc.recommendations.map((r, i) => (
                      <li key={i} className="rounded-lg bg-bg-primary/50 px-3 py-2 text-sm text-text-secondary shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
                        {r}
                      </li>
                    ))}
                  </ul>
                )}

                {key === "voice-agent" && (svc.businessPhone || svc.phoneNumber) && (
                  <div className={`${inner} grid grid-cols-1 gap-4 sm:grid-cols-3`}>
                    {svc.phoneNumber && (
                      <div>
                        <p className="mb-0.5 text-xs uppercase tracking-wide text-text-muted">AI phone number</p>
                        <p className="text-sm font-medium text-text-primary">{formatUsPhone(svc.phoneNumber)}</p>
                      </div>
                    )}
                    {svc.businessPhone && (
                      <div>
                        <p className="mb-0.5 text-xs uppercase tracking-wide text-text-muted">Business phone</p>
                        <p className="text-sm font-medium text-text-primary">{svc.businessPhone}</p>
                      </div>
                    )}
                    {svc.businessHours && (
                      <div>
                        <p className="mb-0.5 text-xs uppercase tracking-wide text-text-muted">Business hours</p>
                        <p className="text-sm text-text-primary">{svc.businessHours}</p>
                      </div>
                    )}
                  </div>
                )}
                {key === "voice-agent" && svc.visible && !svc.phoneNumber && <PhoneChoice token={p.token} initial={svc.phoneChoice} />}
                {key === "voice-agent" && svc.phoneNumber && svc.phoneChoice !== "new" && <ForwardingHelp aiNumber={svc.phoneNumber} />}
                {key === "voice-agent" && svc.visible && (
                  <div className={inner}>
                    <ScheduleEditor viewer="client" initial={p.schedule} fallbackNumber={p.scheduleFallback} businessPhone={p.businessPhone} saveUrl={`/api/portal/${p.token}/schedule`} />
                  </div>
                )}

                {key === "website" && svc.visible && svc.previewUrl && <WebsiteReview token={p.token} previewUrl={svc.previewUrl} siteStatus={svc.siteStatus || ""} />}
                {key === "website" && p.domain && (p.domain.siteStatus === "client_approved" || p.domain.liveUrl) && (
                  <DomainCard view={p.domain} base={`/api/portal/${p.token}/domain`} canChange={false} />
                )}
                {key === "website" && !svc.visible && svc.siteStatus === "changes" && (
                  <p className="mt-3 text-sm text-text-secondary" role="status">
                    We&apos;re making your changes. We&apos;ll email you when the new version is ready.
                  </p>
                )}
                {key === "chatbot" && svc.embedCode && (
                  <div className={inner}>
                    <p className="mb-2 text-xs font-medium text-text-muted">Embed code</p>
                    <p className="mb-2 text-xs text-text-muted">Add this to your website, right before the closing &lt;/body&gt; tag (or ask us to do it):</p>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 select-all break-all rounded-lg bg-black/80 p-3 font-mono text-xs text-accent-light">{svc.embedCode}</code>
                      <button
                        type="button"
                        onClick={() => navigator.clipboard.writeText(svc.embedCode || "")}
                        className={`min-h-11 flex-shrink-0 cursor-pointer rounded-lg bg-accent px-4 text-xs font-semibold text-accent-ink transition-[opacity] hover:opacity-90 active:opacity-80 ${focusRing}`}
                      >
                        Copy
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
