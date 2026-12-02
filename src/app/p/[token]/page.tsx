import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cookies } from "next/headers";
import { currentSessionEmail, SESSION_COOKIE } from "@/lib/client-accounts";
import { getSupabaseAdmin } from "@/lib/supabase";
import { BOOKING_URL } from "@/lib/constants";
import { isPortalTokenFormat, isStage, timeline, clientNeeds, checklistProgress, type ChecklistItem } from "@/lib/lifecycle";
import { buildServiceViews } from "@/lib/portal-view";
import { readSchedule } from "@/lib/voice-schedule";
import { PortalView } from "./PortalView";
import { isBillingStatus } from "@/lib/billing";
import { missingWebsiteServices, type Svc } from "@/lib/review";
import { conversationsThisWeek, type AuditRow } from "@/lib/dashboard-home";
import { siteDomainView, type DomainView } from "@/lib/site-domain-actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your Jontri portal", robots: { index: false, follow: false }, referrer: "no-referrer" };

/** This week's chats and calls for the live Overview (calls as of the latest weekly audit). */
async function loadWeek(slug: string): Promise<{ chats: number; calls: number }> {
  const supabase = getSupabaseAdmin();
  const since7 = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const since35 = new Date(Date.now() - 35 * 86_400_000).toISOString().slice(0, 10);
  const [{ count: chats }, { data: auditRows }] = await Promise.all([
    supabase.from("chat_events").select("id", { count: "exact", head: true }).eq("slug", slug).eq("kind", "conversation").gte("created_at", since7),
    supabase.from("weekly_audits").select("slug, week_start, checks").eq("slug", slug).gte("week_start", since35),
  ]);
  return conversationsThisWeek(chats || 0, (auditRows || []) as AuditRow[]);
}

export type PortalLead = { id: number; name: string | null; email: string | null; phone: string | null; message: string | null; created_at: string };

/** The client's live-site domain card and their latest website messages. */
async function loadSite(slug: string): Promise<{ domain: DomainView | null; leads: PortalLead[]; leadsThisWeek: number; at: number }> {
  const supabase = getSupabaseAdmin();
  const now = Date.now();
  const since7 = new Date(now - 7 * 86_400_000).toISOString();
  const [domain, { data: leads }, { count }] = await Promise.all([
    siteDomainView(slug),
    supabase.from("site_leads").select("id, name, email, phone, message, created_at").eq("slug", slug).order("created_at", { ascending: false }).limit(10),
    supabase.from("site_leads").select("id", { count: "exact", head: true }).eq("slug", slug).gte("created_at", since7),
  ]);
  return { domain, leads: (leads || []) as PortalLead[], leadsThisWeek: count || 0, at: now };
}

export default async function PortalPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { token } = await params;
  const sp = await searchParams;
  if (!isPortalTokenFormat(token)) notFound();
  const supabase = getSupabaseAdmin();
  const { data: client } = await supabase
    .from("clients")
    .select("slug, name, industry, services, stage, checklist, billing_status, stripe_customer_id, monthly_rate, contact_email")
    .eq("portal_token", token)
    .maybeSingle();
  if (!client) notFound();
  const { data: cfgRow } = await supabase.from("client_configs").select("config").eq("slug", client.slug).maybeSingle();
  const config = (cfgRow?.config || {}) as Record<string, unknown>;
  // Website preview and review state come from the sites table.
  const { data: siteRow } = await supabase.from("sites").select("preview_token, status").eq("slug", client.slug).maybeSingle();
  if (siteRow) config.website = { ...((config.website as Record<string, unknown>) || {}), previewUrl: `/site-preview/${siteRow.preview_token}`, siteStatus: siteRow.status };
  const origin = process.env.NEXT_PUBLIC_SITE_URL || "https://jontri.com";
  // Show "Sign out" when the visitor is signed in as this business's contact.
  const sessionEmail = await currentSessionEmail((await cookies()).get(SESSION_COOKIE)?.value);
  const signedIn = Boolean(sessionEmail && client.contact_email && sessionEmail === String(client.contact_email).trim().toLowerCase());
  const voiceCfg = (config["voice-agent"] || {}) as Record<string, unknown>;
  const schedule = readSchedule(voiceCfg.schedule);
  const scheduleFallback = typeof voiceCfg.transferNumber === "string" ? voiceCfg.transferNumber : "";
  const businessPhone = typeof voiceCfg.businessPhone === "string" ? voiceCfg.businessPhone : "";
  const stage = isStage(client.stage) ? client.stage : "signed_up";
  const checklist: ChecklistItem[] = Array.isArray(client.checklist) ? client.checklist : [];
  const services = buildServiceViews(client.services || {}, config, client.slug, origin);
  const chatCfg = (config.chatbot || {}) as Record<string, unknown>;
  const chatColor = typeof chatCfg.primaryColor === "string" && /^#[0-9a-fA-F]{3,8}$/.test(chatCfg.primaryColor) ? chatCfg.primaryColor : "#35E0C2";

  const [week, site] = await Promise.all([loadWeek(client.slug), loadSite(client.slug)]);

  return (
    <PortalView
      week={week}
      site={site}
      token={token}
      name={client.name}
      industry={client.industry || ""}
      slug={client.slug}
      stage={stage}
      steps={timeline(stage)}
      services={services}
      needs={clientNeeds(checklist).map(({ id, label, done }) => ({ id, label, done }))}
      progress={checklistProgress(checklist)}
      bookingUrl={BOOKING_URL}
      chatColor={chatColor}
      schedule={schedule}
      scheduleFallback={scheduleFallback}
      businessPhone={businessPhone}
      signedIn={signedIn}
      needsWebsite={missingWebsiteServices((client.services || {}) as Record<string, Svc>).length > 0}
      billing={{
        status: isBillingStatus(client.billing_status) ? client.billing_status : null,
        hasCustomer: Boolean(client.stripe_customer_id),
        monthlyRate: typeof client.monthly_rate === "number" && client.monthly_rate > 0 ? client.monthly_rate : null,
        justPaid: sp.paid === "1",
        autoPay: sp.pay === "1",
      }}
    />
  );
}
