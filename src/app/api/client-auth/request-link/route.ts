import { NextRequest, NextResponse, after } from "next/server";
import { rateLimit } from "@/lib/ratelimit";
import { sendMail } from "@/lib/mailer";
import { normalizeLoginEmail } from "@/lib/client-login";
import { businessesFor, issueToken } from "@/lib/client-accounts";
import { clientPasswordLinkEmail } from "@/lib/lifecycle-emails";

const SAME = { message: "If that email belongs to a Jontri client, we've sent a link." };

// POST /api/client-auth/request-link — email a one-time set/reset link. Same answer whether or not the email exists.
export async function POST(request: NextRequest) {
  const limited = rateLimit(request, { limit: 5, windowMs: 10 * 60_000 });
  if (limited) return limited;
  const body = await request.json().catch(() => null);
  const email = normalizeLoginEmail(body?.email);
  const purpose = body?.purpose === "set" ? "set" : "reset";
  if (!email) return NextResponse.json({ error: "Enter a valid email." }, { status: 400 });
  // All the work happens after the reply, so a real client's email doesn't take longer to answer than an unknown one.
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  after(async () => {
    try {
      if ((await businessesFor(email)).length) {
        const token = await issueToken(email, purpose);
        const url = `${origin}/reset-password?t=${encodeURIComponent(token)}`;
        const sent = await sendMail({ to: email, ...clientPasswordLinkEmail({ purpose, url }) });
        // Local testing only: email can't send without Zoho credentials.
        if (!sent && process.env.NODE_ENV !== "production") console.log(`[dev] password link for ${email}: ${url}`);
      }
    } catch (e) {
      console.error("request-link:", e instanceof Error ? e.message : e);
    }
  });
  return NextResponse.json(SAME);
}
