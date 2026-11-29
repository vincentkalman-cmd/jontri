import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { newLeads, markReminded } from "@/lib/lead-store";
import { leadsToRemind } from "@/lib/lead-model";
import { ownerLeadReminderEmail } from "@/lib/lifecycle-emails";
import { sendMail } from "@/lib/mailer";
import { failStaleMockups } from "@/lib/mockup-store";
import { resumeStuckSetups } from "@/lib/client-setup";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function authorized(request: NextRequest, secret: string): boolean {
  const given = Buffer.from(request.headers.get("authorization") || "");
  const want = Buffer.from(`Bearer ${secret}`);
  return given.length === want.length && timingSafeEqual(given, want);
}

// Vercel Cron calls this daily with "Authorization: Bearer $CRON_SECRET".
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET isn't set." }, { status: 503 });
  if (!authorized(request, secret)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  const stale = await failStaleMockups(origin);
  if (stale) console.warn(`lead-reminder: failed ${stale} stuck mockup build(s)`);
  const resumed = await resumeStuckSetups(origin);
  if (resumed) console.warn(`lead-reminder: resumed ${resumed} stuck client setup(s)`);

  const now = Date.now();
  const due = leadsToRemind(await newLeads(), now);
  if (!due.length) return NextResponse.json({ sent: false, count: 0 });

  const to = process.env.OWNER_EMAIL || process.env.ZOHO_EMAIL;
  if (!to) return NextResponse.json({ error: "No owner email configured." }, { status: 503 });
  const email = ownerLeadReminderEmail({
    leads: due.map((l) => ({ email: l.email, name: l.name, phone: l.phone, company: l.company, website: l.website, summary: l.events[0]?.summary || "Left their details", ageDays: Math.floor((now - Date.parse(l.created_at)) / 86_400_000) })),
    dashboardUrl: `${origin}/dashboard`,
  });
  const sent = await sendMail({ to, ...email });
  if (sent) await markReminded(due.map((l) => l.id));
  return NextResponse.json({ sent, count: due.length }, { status: sent ? 200 : 502 });
}
