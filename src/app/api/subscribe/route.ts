import { NextRequest, NextResponse } from "next/server";
import nodemailer from "nodemailer";
import { buildChecklistEmail } from "@/lib/checklistEmail";
import { verifyDemoToken } from "@/lib/demo-token";
import { demoSecret } from "@/lib/demo-cap";
import { siteFixPlanEmail, contactAutoReplyEmail } from "@/lib/lifecycle-emails";
import { recordLead } from "@/lib/lead-store";
import { sendMail } from "@/lib/mailer";
import { rateLimit } from "@/lib/ratelimit";
import { BOOKING_URL } from "@/lib/constants";

const KIT_FORM_ID = "9153586";

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function createTransporter() {
  return nodemailer.createTransport({
    host: "smtp.zoho.com",
    port: 587,
    secure: false,
    auth: {
      user: process.env.ZOHO_EMAIL,
      pass: process.env.ZOHO_PASSWORD,
    },
  });
}

async function sendNotificationEmail(data: {
  name?: string;
  email: string;
  company?: string;
  phone?: string;
  message?: string;
  source?: string;
  site?: string;
  report?: string;
}) {
  const to = process.env.ZOHO_EMAIL;
  if (!to || !process.env.ZOHO_PASSWORD) {
    console.error("Missing ZOHO_EMAIL or ZOHO_PASSWORD env vars");
    return;
  }

  const safeName = escapeHtml(data.name || "Unknown");
  const safeEmail = escapeHtml(data.email);
  const safeCompany = data.company ? escapeHtml(data.company) : "";
  const safePhone = data.phone ? escapeHtml(String(data.phone).slice(0, 30)) : "";
  const safeMessage = data.message ? escapeHtml(data.message) : "";

  const safeSite = data.site ? escapeHtml(String(data.site).slice(0, 200)) : "";
  const safeReport = data.report ? escapeHtml(String(data.report).slice(0, 2000)) : "";

  const subject =
    data.source === "site-score"
      ? `Site Score Lead: ${safeSite || safeEmail} (${safeEmail})`
      : data.message
        ? `New Contact Form Submission from ${safeName}`
        : `New Lead Capture: ${safeName} (${safeEmail})`;

  const html = `
    <h2>${escapeHtml(subject)}</h2>
    <table style="border-collapse:collapse;width:100%;max-width:500px;">
      <tr><td style="padding:8px;font-weight:bold;border-bottom:1px solid #eee;">Name</td><td style="padding:8px;border-bottom:1px solid #eee;">${safeName}</td></tr>
      <tr><td style="padding:8px;font-weight:bold;border-bottom:1px solid #eee;">Email</td><td style="padding:8px;border-bottom:1px solid #eee;"><a href="mailto:${safeEmail}">${safeEmail}</a></td></tr>
      ${safePhone ? `<tr><td style="padding:8px;font-weight:bold;border-bottom:1px solid #eee;">Phone</td><td style="padding:8px;border-bottom:1px solid #eee;"><a href="tel:${safePhone}">${safePhone}</a></td></tr>` : ""}
      ${safeCompany ? `<tr><td style="padding:8px;font-weight:bold;border-bottom:1px solid #eee;">Company</td><td style="padding:8px;border-bottom:1px solid #eee;">${safeCompany}</td></tr>` : ""}
      ${safeSite ? `<tr><td style="padding:8px;font-weight:bold;border-bottom:1px solid #eee;">Website</td><td style="padding:8px;border-bottom:1px solid #eee;">${safeSite}</td></tr>` : ""}
      ${safeReport ? `<tr><td style="padding:8px;font-weight:bold;border-bottom:1px solid #eee;">Site score</td><td style="padding:8px;border-bottom:1px solid #eee;white-space:pre-wrap;">${safeReport}</td></tr>` : ""}
      ${safeMessage ? `<tr><td style="padding:8px;font-weight:bold;border-bottom:1px solid #eee;">Message</td><td style="padding:8px;border-bottom:1px solid #eee;">${safeMessage}</td></tr>` : ""}
    </table>
    <br/>
    <p style="color:#666;font-size:12px;">Sent from jontri.com contact form</p>
  `;

  const transporter = createTransporter();
  await transporter.sendMail({
    from: `"Jontri Website" <${to}>`,
    to,
    replyTo: data.email,
    subject,
    html,
  });
}

async function sendChecklistEmail(data: { name?: string; email: string }) {
  const from = process.env.ZOHO_EMAIL;
  if (!from || !process.env.ZOHO_PASSWORD) {
    console.error("Missing ZOHO_EMAIL or ZOHO_PASSWORD env vars");
    return;
  }

  const transporter = createTransporter();
  await transporter.sendMail({
    from: `"Jontri Consulting" <${from}>`,
    to: data.email,
    subject: "Your 10-Point AI Readiness Audit Checklist",
    html: buildChecklistEmail(data.name || ""),
  });
}

/**
 * Free site score: email the visitor their fix plan right away, built only from the report our
 * score endpoint signed (so this can't be used to send arbitrary content), and tell Vince.
 */
async function sendFixPlan(request: NextRequest, email: string, token: unknown) {
  const limited = rateLimit(request, { limit: 5, windowMs: 10 * 60_000 });
  if (limited) return limited;
  const secret = demoSecret();
  const demo = secret ? verifyDemoToken(token, secret) : null;
  if (!demo?.report) {
    return NextResponse.json({ error: "This score has expired. Run it again to get your plan." }, { status: 400 });
  }
  const { scores, wins } = demo.report;

  const kit = new URLSearchParams();
  kit.append("email_address", email);
  kit.append("fields[company]", demo.name);
  const report =
    `Google SEO: ${scores.seo}/100\nAI-search visibility: ${scores.ai}/100\nSpeed & mobile: ${scores.speed}/100\nTrust signals: ${scores.trust}/100` +
    "\n\nQuick wins (sent to them automatically):\n" +
    wins.map((w, i) => `${i + 1}. ${w.title}: ${w.detail}`).join("\n");

  const plan = siteFixPlanEmail({ site: demo.site, name: demo.name, scores, wins, bookingUrl: BOOKING_URL, signupUrl: `${new URL(request.url).origin}/onboarding` });
  const [sent] = await Promise.allSettled([
    sendMail({ to: email, ...plan }),
    sendNotificationEmail({ email, source: "site-score", site: demo.site, company: demo.name, report }),
    fetch(`https://app.convertkit.com/forms/${KIT_FORM_ID}/subscriptions`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: kit.toString(),
    }).then((r) => {
      if (!r.ok) console.error("Kit API error (site-score):", r.status);
    }),
    recordLead({ email, company: demo.name, website: demo.site, source: "site-score", summary: `Scored ${demo.site}: trust ${scores.trust}, SEO ${scores.seo}, AI ${scores.ai}`, data: { scores } }),
  ]);
  if (sent.status !== "fulfilled" || !sent.value) {
    return NextResponse.json({ error: "Couldn't send your plan. Please try again." }, { status: 502 });
  }
  return NextResponse.json({ success: true });
}

export async function POST(request: NextRequest) {
  try {
    const data = await request.json();
    if (typeof data.email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) {
      return NextResponse.json({ error: "Please enter a valid email" }, { status: 400 });
    }

    if (data.source === "site-score") return sendFixPlan(request, data.email, data.token);

    // Contact and checklist now email the address given, so cap how often one visitor can trigger that.
    const limited = rateLimit(request, { limit: 5, windowMs: 10 * 60_000 });
    if (limited) return limited;

    const body = new URLSearchParams();
    body.append("email_address", data.email);
    if (data.name) body.append("first_name", data.name);
    if (data.company) body.append("fields[company]", data.company);
    if (data.message) body.append("fields[message]", data.message);

    const res = await fetch(
      `https://app.convertkit.com/forms/${KIT_FORM_ID}/subscriptions`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
      }
    );

    if (!res.ok) {
      const text = await res.text();
      console.error("Kit API error:", res.status, text);
      return NextResponse.json(
        { error: "Subscription failed" },
        { status: res.status }
      );
    }

    // Contact messages get an auto-reply; everything else here is a checklist sign-up.
    // (Site-score leads return earlier, from sendFixPlan.)
    const isContact = data.source === "contact";
    await Promise.allSettled([
      isContact ? sendMail({ to: data.email, ...contactAutoReplyEmail({ bookingUrl: BOOKING_URL }) }) : sendChecklistEmail(data),
      sendNotificationEmail(data),
      recordLead({
        email: data.email,
        name: data.name,
        phone: data.phone,
        company: data.company,
        source: isContact ? "contact" : "checklist",
        summary: isContact ? `Sent a message: “${String(data.message || "").slice(0, 200)}”` : "Downloaded the AI Readiness Checklist",
        data: isContact ? { message: String(data.message || "").slice(0, 2000) } : {},
      }),
    ]);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Subscribe route error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
