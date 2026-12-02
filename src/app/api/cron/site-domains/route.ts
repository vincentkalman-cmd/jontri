import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { cronAuthorized } from "@/lib/cron-auth";
import { sendMail } from "@/lib/mailer";
import { portalUrl } from "@/lib/lifecycle";
import { domainCronAction } from "@/lib/site-cron";
import { checkSiteDomain } from "@/lib/site-domain-actions";
import { goLive } from "@/lib/site-live";
import { clientDnsNudgeEmail, clientSiteLeadEmail } from "@/lib/lifecycle-emails";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type SiteRow = { slug: string; status: string; domain: string | null; domain_status: string | null; domain_added_at: string | null; nudged_at: string | null; approved_version: number | null; live_version: number | null };

// Hourly: re-check waiting domains, nudge after 3 days, expire after 14, retry unsent lead emails, sweep go-live.
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET isn't set." }, { status: 503 });
  if (!cronAuthorized(request, secret)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  const sb = getSupabaseAdmin();
  const now = Date.now();
  const out = { checked: 0, expired: 0, nudged: 0, leadsRetried: 0, wentLive: 0 };

  const { data: sites } = await sb.from("sites").select("slug, status, domain, domain_status, domain_added_at, nudged_at, approved_version, live_version");
  for (const s of (sites || []) as SiteRow[]) {
    const a = domainCronAction(s, now);
    if (a.expire) {
      await sb.from("sites").update({ domain_status: "error", domain_error: "DNS never pointed to us. Check the records, then press Check now." }).eq("slug", s.slug);
      out.expired++;
    }
    if (a.check) {
      await checkSiteDomain(s.slug, origin);
      out.checked++;
    }
    if (a.nudge) {
      const { data: c } = await sb.from("clients").select("name, contact_email, portal_token").eq("slug", s.slug).maybeSingle();
      const { data: fresh } = await sb.from("sites").select("domain_status").eq("slug", s.slug).maybeSingle();
      if (c?.contact_email && s.domain && fresh?.domain_status === "pending") {
        await sendMail({ to: c.contact_email as string, ...clientDnsNudgeEmail({ business: c.name as string, domain: s.domain, portalUrl: portalUrl(origin, c.portal_token as string) }) });
        await sb.from("sites").update({ nudged_at: new Date().toISOString() }).eq("slug", s.slug);
        out.nudged++;
      }
    }
    if (s.status === "client_approved" && s.approved_version !== null && s.live_version !== s.approved_version) {
      const r = await goLive(s.slug, origin);
      if (r.live) out.wentLive++;
    }
  }

  // Website messages whose email failed: retry for a day.
  const dayAgo = new Date(now - 86_400_000).toISOString();
  const fiveMin = new Date(now - 5 * 60_000).toISOString();
  const { data: leads } = await sb.from("site_leads").select("id, slug, name, email, phone, message, extra").is("emailed_at", null).gte("created_at", dayAgo).lte("created_at", fiveMin).limit(50);
  for (const l of leads || []) {
    const { data: c } = await sb.from("clients").select("name, contact_email").eq("slug", l.slug).maybeSingle();
    const { data: site } = await sb.from("sites").select("domain, domain_status, subdomain").eq("slug", l.slug).maybeSingle();
    if (!c?.contact_email) continue;
    const host = site?.domain_status === "verified" && site.domain ? (site.domain as string) : (site?.subdomain as string) || "your website";
    const ok = await sendMail({
      to: c.contact_email as string,
      replyTo: (l.email as string) || undefined,
      ...clientSiteLeadEmail({ business: c.name as string, host, lead: { name: l.name || "", email: l.email || "", phone: l.phone || "", message: l.message || "", extra: (l.extra || {}) as Record<string, string> } }),
    });
    if (ok) {
      await sb.from("site_leads").update({ emailed_at: new Date().toISOString() }).eq("id", l.id);
      out.leadsRetried++;
    }
  }
  return NextResponse.json(out);
}
