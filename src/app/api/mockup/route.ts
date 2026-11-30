import { NextRequest, NextResponse, after } from "next/server";
import { randomBytes } from "node:crypto";
import { rateLimit } from "@/lib/ratelimit";
import { normalizeUserUrl } from "@/lib/safe-fetch";
import { newMockupId } from "@/lib/mockup-prompt";
import { claimMockupRun, createMockup, runMockupJob } from "@/lib/mockup-store";
import { recordLead } from "@/lib/lead-store";
import { ownerMockupLeadEmail } from "@/lib/lifecycle-emails";
import { sendMail } from "@/lib/mailer";

export const maxDuration = 300;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CAPACITY = "We're at capacity today. Book a call and we'll build yours personally.";

// POST /api/mockup — public: queue a homepage redesign; the visitor gets a private link by email.
export async function POST(request: NextRequest) {
  const limited = rateLimit(request, { limit: 2, windowMs: 10 * 60_000 });
  if (limited) return limited;

  const body = await request.json().catch(() => ({}));
  if (typeof body.companyFax === "string" && body.companyFax.trim()) return NextResponse.json({ ok: true }, { status: 202 }); // honeypot
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!EMAIL.test(email) || email.length > 254) return NextResponse.json({ error: "Please enter a valid email." }, { status: 400 });
  const url = normalizeUserUrl(typeof body.url === "string" ? body.url : "");
  if (!url) return NextResponse.json({ error: "Please enter a valid website address, like yourbusiness.com" }, { status: 400 });

  const site = url.hostname.replace(/^www\./, "");
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;

  if (!(await claimMockupRun())) {
    const owner = process.env.OWNER_EMAIL || process.env.ZOHO_EMAIL;
    await Promise.allSettled([
      recordLead({ email, website: site, source: "mockup", summary: `Asked for a mockup of ${site} (daily cap reached)`, data: { site } }),
      owner ? sendMail({ to: owner, replyTo: email, ...ownerMockupLeadEmail({ email, site, outcome: "capped", dashboardUrl: `${origin}/dashboard` }) }) : Promise.resolve(false),
    ]);
    return NextResponse.json({ error: CAPACITY }, { status: 429 });
  }

  const id = newMockupId(randomBytes);
  if (!(await createMockup(id, email, site))) return NextResponse.json({ error: "Couldn't start your mockup. Please try again." }, { status: 500 });
  await recordLead({ email, website: site, source: "mockup", summary: `Asked for a mockup of ${site}`, data: { site, mockupId: id } });

  after(() => runMockupJob({ id, email, url, origin }));
  return NextResponse.json({ ok: true }, { status: 202 });
}
