/** Which portal step a client is on. Derived from stored facts, never stored. Pure. */
export const PORTAL_STEPS = ["welcome", "payment", "details", "build", "review", "live"] as const;
export type PortalStep = (typeof PORTAL_STEPS)[number];
export const PORTAL_STEP_LABELS: Record<PortalStep, string> = { welcome: "Welcome", payment: "Payment", details: "Details", build: "Build", review: "Review", live: "Live" };

export function portalStep(i: { stage: string; billingStatus: string | null; needsOpen: boolean; seenWelcome: boolean }): PortalStep {
  if (i.stage === "live" || i.stage === "paused") return "live";
  if (i.stage === "review") return "review";
  if (i.stage === "building") return "build";
  if (!i.seenWelcome) return "welcome";
  if (i.billingStatus === "unpaid" || i.billingStatus === "past_due") return "payment";
  if (i.needsOpen) return "details";
  return "build";
}

export function stepStates(current: PortalStep): { key: PortalStep; label: string; state: "done" | "current" | "upcoming" }[] {
  const idx = PORTAL_STEPS.indexOf(current);
  return PORTAL_STEPS.map((key, i) => ({ key, label: PORTAL_STEP_LABELS[key], state: i < idx ? "done" : i === idx ? "current" : "upcoming" }));
}

/** Payment card above the Build / Review panel while a payment is due, or right after paying (confirmation). Payment and Live already show it. */
export function showBillingCard(i: { step: PortalStep; billingStatus: string | null; justPaid: boolean }): boolean {
  if (i.step === "payment" || i.step === "live") return false;
  return i.billingStatus === "unpaid" || i.billingStatus === "past_due" || i.justPaid;
}

/** Details waits only on what the client can do in the portal themselves: adding their website. Other checklist items are listed, not blocking. */
export function detailsOpen(i: { needsWebsite: boolean }): boolean {
  return i.needsWebsite;
}

/** Services the owner approved (full controls for the client) vs ones still being built. */
export function splitCrew(views: Record<string, { visible: boolean }>): { ready: string[]; building: string[] } {
  const keys = Object.keys(views);
  return { ready: keys.filter((k) => views[k].visible), building: keys.filter((k) => !views[k].visible) };
}
