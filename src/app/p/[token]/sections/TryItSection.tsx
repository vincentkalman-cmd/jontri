"use client";

import { appCard, focusRing } from "@/components/app/ui";
import { formatUsPhone } from "@/lib/lifecycle";
import type { PortalServiceView } from "@/lib/portal-view";

/** "Try it yourself": the approved chatbot (bubble on this page) and the AI receptionist's number. */
export function TryItSection({ hasChatbot, voice }: { hasChatbot: boolean; voice?: PortalServiceView }) {
  if (!hasChatbot && !voice?.phoneNumber) return null;
  return (
    <section aria-labelledby="try-h" className={`${appCard} p-6`}>
      <h2 id="try-h" className="mb-2 font-display text-2xl font-bold text-text-primary">Try it yourself</h2>
      {hasChatbot && <p className="text-sm text-text-secondary">Your chatbot is in the bottom-right corner of this page. Ask it what a customer would.</p>}
      {voice?.phoneNumber && (
        <p className="mt-2 text-sm text-text-secondary">
          Call your AI receptionist:{" "}
          <a href={`tel:${voice.phoneNumber}`} className={`rounded font-semibold text-accent underline-offset-4 hover:underline active:opacity-80 ${focusRing}`}>
            {formatUsPhone(voice.phoneNumber)}
          </a>
          {voice.numberActivating && (
            <span className="mt-1 block text-text-muted">This number is brand new. It takes a few minutes to activate, so if a call doesn&apos;t connect yet, try again shortly.</span>
          )}
        </p>
      )}
    </section>
  );
}
