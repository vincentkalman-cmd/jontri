import { NextRequest, NextResponse, after } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { rateLimit } from "@/lib/ratelimit";
import { sendMail } from "@/lib/mailer";
import { portalUrl } from "@/lib/lifecycle";
import { normalizeLoginEmail, ilikeExact } from "@/lib/client-login";
import { clientPortalLinksEmail } from "@/lib/lifecycle-emails";

// POST /api/portal-login — client sign-in: email the portal link(s) for this address.
// The reply is identical whether or not the email is on file, and the lookup + email run
// after the response is sent, so the endpoint can't be used to check who is a client.
export async function POST(request: NextRequest) {
  const limited = rateLimit(request, { limit: 5, windowMs: 10 * 60_000 });
  if (limited) return limited;

  const body = await request.json().catch(() => null);
  const email = normalizeLoginEmail(body?.email);
  if (!email) return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });

  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;

  after(async () => {
    try {
      const { data, error } = await getSupabaseAdmin()
        .from("clients")
        .select("name, portal_token")
        .ilike("contact_email", ilikeExact(email))
        .not("portal_token", "is", null)
        .limit(10);
      if (error) {
        console.error("portal-login lookup failed:", error.message);
        return;
      }
      if (!data?.length) return;
      await sendMail({
        to: email,
        ...clientPortalLinksEmail({
          links: data.map((c) => ({ businessName: c.name, url: portalUrl(origin, c.portal_token) })),
        }),
      });
    } catch (e) {
      console.error("portal-login failed:", e instanceof Error ? e.message : e);
    }
  });

  return NextResponse.json({ ok: true });
}
