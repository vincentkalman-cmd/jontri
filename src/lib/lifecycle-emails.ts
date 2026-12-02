/** Lifecycle email templates. Pure — no app imports. All inputs are escaped. */
import type { Lead } from "./site-leads";

export function formatUsd(cents: number): string {
  const whole = cents % 100 === 0;
  return `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}

export function ownerPaymentEmail(p: { kind: "paid" | "failed" | "canceled" | "duplicate"; business: string; amountCents?: number; dashboardUrl: string }) {
  const amount = typeof p.amountCents === "number" && p.amountCents > 0 ? formatUsd(p.amountCents) : "";
  const copy = {
    paid: {
      subject: `💰 ${p.business} paid${amount ? ` ${amount}` : ""}`,
      title: `${esc(p.business)} paid${amount ? ` ${amount}` : ""}`,
      body: "<p>Their subscription is active. They're marked Paid in your dashboard.</p>",
    },
    failed: {
      subject: `⚠️ Payment failed: ${p.business}`,
      title: `Payment failed: ${esc(p.business)}`,
      body: "<p>Stripe will retry the card and email them. They're marked Past due until it goes through.</p>",
    },
    canceled: {
      subject: `${p.business} canceled their plan`,
      title: `${esc(p.business)} canceled`,
      body: "<p>Their subscription has ended. Their services are still running. Pause them in the dashboard if you want to.</p>",
    },
    duplicate: {
      subject: `⚠️ Possible double subscription: ${p.business}`,
      title: `${esc(p.business)} paid twice`,
      body: `<p>They completed a second checkout${amount ? ` (${amount})` : ""} while their first subscription is still active, so they're now billed twice. In Stripe, cancel the newer subscription and refund its first payment.</p>`,
    },
  }[p.kind];
  return { subject: subj(copy.subject), html: shell(copy.title, `${copy.body}\n${button(p.dashboardUrl, "Open the dashboard")}`) };
}

export function ownerDraftsReadyEmail(p: { business: string; drafts: number; waiting: number; failed: number; reviewUrl: string }) {
  const parts = [`${p.drafts} draft${p.drafts === 1 ? "" : "s"} ready to review`];
  if (p.waiting) parts.push(`${p.waiting} waiting on the client`);
  if (p.failed) parts.push(`${p.failed} failed to build`);
  return {
    subject: subj(`${p.business}: ${parts[0]}`),
    html: shell(`${esc(p.business)} is built`, `<p>${parts.map(esc).join(" · ")}.</p>\n<p>Nothing reaches the client until you approve it.</p>\n${button(p.reviewUrl, "Open the Review tab")}`),
  };
}

const READY_NEXT: Record<string, { label: string; next: string }> = {
  chatbot: { label: "AI Chatbot", next: "Add the chatbot code from your portal to your website, or reply to this email and we'll do it for you." },
  "voice-agent": { label: "AI receptionist", next: "Open your portal to choose how calls reach your AI receptionist: keep your current number or get a new one." },
  "seo-audit": { label: "SEO audit", next: "Your scores and the top fixes are in your portal." },
  "ai-seo": { label: "AI search report", next: "Your AI search score and recommendations are in your portal." },
  website: { label: "new website", next: "Open your portal to preview your new website, then approve it or ask for changes." },
};

export function clientServiceReadyEmail(p: { contactName: string; business: string; serviceKey: string; portalUrl: string }) {
  const r = READY_NEXT[p.serviceKey] || { label: p.serviceKey.replace(/-/g, " "), next: "Details are in your portal." };
  return {
    subject: subj(`Your ${r.label} is ready`),
    html: shell(`Your ${esc(r.label)} is ready`, `<p>Hi ${esc(p.contactName || "there")},</p>\n<p>${esc(r.label)} for ${esc(p.business)} is ready. ${esc(r.next)}</p>\n${button(p.portalUrl, "Open your portal")}`),
  };
}

export function ownerPhoneChoiceEmail(p: { business: string; choice: "keep" | "new"; dashboardUrl: string }) {
  const what = p.choice === "keep" ? "keep their current number (they'll forward it to the AI number)" : "get a new number for the AI receptionist";
  return {
    subject: subj(`${p.business} chose their phone setup: get their AI number`),
    html: shell(`${esc(p.business)}: phone setup`, `<p>They want to ${esc(what)}.</p>\n<p>Open the client and click <strong>Get phone number</strong> to buy their AI number.</p>\n${button(p.dashboardUrl, "Open the dashboard")}`),
  };
}

const SCORE_NAMES: Record<string, string> = { seo: "Google SEO", ai: "AI search", speed: "Speed & mobile", trust: "Trust signals" };

export function clientWeeklySummaryEmail(p: {
  contactName: string; business: string;
  calls?: { answered: number; handedOff: number; avgMinutes: number; afterHours?: number };
  chat?: { conversations: number; leads: number };
  scores?: { now: Record<string, number>; prev?: Record<string, number> };
  checksPassed: string[]; bookingUrl: string; portalUrl: string;
}) {
  const parts: string[] = [];
  if (p.calls && p.calls.answered > 0) {
    const extra = [
      typeof p.calls.afterHours === "number" ? `<strong>${p.calls.afterHours}</strong> outside business hours` : "",
      p.calls.handedOff ? `<strong>${p.calls.handedOff}</strong> handed to your team` : "",
      `about ${p.calls.avgMinutes} min each`,
    ].filter(Boolean).join(" · ");
    parts.push(`<p><strong>Calls:</strong> <strong>${p.calls.answered}</strong> calls answered (${extra}).</p>`);
  }
  if (p.chat && (p.chat.conversations > 0 || p.chat.leads > 0)) {
    parts.push(`<p><strong>Chatbot:</strong> <strong>${p.chat.conversations}</strong> conversations, <strong>${p.chat.leads}</strong> new leads captured.</p>`);
  }
  if (p.scores && Object.keys(p.scores.now).length) {
    const rows = Object.entries(p.scores.now).map(([k, v]) => {
      const before = p.scores?.prev?.[k];
      const diff = typeof before === "number" ? v - before : 0;
      const mark = diff > 0 ? ` ▲ ${diff}` : diff < 0 ? ` ▼ ${-diff}` : "";
      return `<li>${esc(SCORE_NAMES[k] || k)}: <strong>${v}</strong>/100${mark}</li>`;
    });
    parts.push(`<p><strong>Website scores:</strong></p><ul>${rows.join("")}</ul>`);
  }
  const body = parts.length
    ? parts.join("\n")
    : "<p>A quiet week. Your AI crew is standing by and ready for the next customer.</p>";
  const checks = p.checksPassed.length ? `<p style="color:#7a756d;font-size:13px">Weekly health check passed: ${p.checksPassed.map(esc).join(" · ")}.</p>` : "";
  return {
    subject: subj(`Your AI crew this week: ${p.business}`),
    html: shell(
      `This week at ${esc(p.business)}`,
      `<p>Hi ${esc(p.contactName || "there")},</p>\n${body}\n${checks}\n<p>Want to get more out of it? <a href="${esc(p.bookingUrl)}">Book a quick call</a>.</p>\n${button(p.portalUrl, "Open your portal")}`,
    ),
  };
}

export function ownerWeeklyDigestEmail(p: { weekStart: string; healthy: number; attention: { business: string; problems: string[] }[]; pending: string[]; failedSends: string[]; reviewUrl: string }) {
  const n = p.attention.length;
  const list = n
    ? `<ul>${p.attention.map((a) => `<li><strong>${esc(a.business)}</strong>: ${a.problems.map(esc).join("; ")}</li>`).join("")}</ul>`
    : "<p>Everything checked out.</p>";
  const pending = p.pending.length ? `<p>Still checking: ${p.pending.map(esc).join(", ")}.</p>` : "";
  const failed = p.failedSends.length ? `<p>Summary email failed for: ${p.failedSends.map(esc).join(", ")}.</p>` : "";
  return {
    subject: subj(`Weekly audit: ${p.healthy} healthy, ${n} need${n === 1 ? "s" : ""} attention`),
    html: shell(`Weekly audit (week of ${esc(p.weekStart)})`, `${list}\n${pending}\n${failed}\n${button(p.reviewUrl, "Open the Review tab")}`),
  };
}

export function ownerSiteApprovedEmail(p: { business: string; dashboardUrl: string }) {
  return { subject: subj(`${p.business} approved their website`), html: shell(`${esc(p.business)} approved their website`, `<p>It goes live automatically. You'll get a note with the link.</p>
${button(p.dashboardUrl, "Open the dashboard")}`) };
}

export function ownerSiteChangesEmail(p: { business: string; note: string; dashboardUrl: string }) {
  return {
    subject: subj(`${p.business} asked for website changes`),
    html: shell(`${esc(p.business)} asked for changes`, `<blockquote style="border-left:3px solid #35e0c2;margin:0;padding:4px 12px">${esc(p.note)}</blockquote>
<p>The AI is rebuilding it now. It'll be in your Review tab when ready.</p>
${button(p.dashboardUrl, "Open the Review tab")}`),
  };
}

export function clientPaymentLinkEmail(p: { contactName: string; business: string; monthlyDollars: number; payUrl: string }) {
  const price = formatUsd(p.monthlyDollars * 100);
  return {
    subject: subj(`Your Jontri plan is ready: ${price}/mo`),
    html: shell(
      "Your plan is ready",
      `<p>Hi ${esc(p.contactName || "there")},</p>
<p>Your Jontri plan for ${esc(p.business)} is ready at <strong>${price}/month</strong>. Pay securely through Stripe to get started. You can manage or cancel your plan any time from your portal.</p>
${button(p.payUrl, "Pay now")}`,
    ),
  };
}

const esc = (v: string) =>
  v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const subj = (v: string) => v.replace(/[\r\n]+/g, " ").slice(0, 150);

function shell(title: string, body: string): string {
  return `<div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;color:#16171b;line-height:1.6">
<p style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#22a58e;margin:0 0 8px">Jontri</p>
<h1 style="font-size:22px;margin:0 0 16px">${title}</h1>
${body}
<p style="font-size:12px;color:#7a756d;margin-top:32px">Jontri · jontri.com</p>
</div>`;
}

const button = (href: string, label: string) =>
  `<p><a href="${esc(href)}" style="display:inline-block;background:#35e0c2;color:#021a15;font-weight:700;padding:12px 20px;border-radius:10px;text-decoration:none">${esc(label)}</a></p>`;

export function ownerNewSignupEmail(p: { businessName: string; contactName: string; email: string; phone: string; packageName: string; stageLabel: string; dashboardUrl: string }) {
  return {
    subject: subj(`New client sign-up: ${p.businessName} (${p.packageName})`),
    html: shell(
      `New sign-up: ${esc(p.businessName)}`,
      `<p><strong>${esc(p.contactName)}</strong> · ${esc(p.email)} · ${esc(p.phone)}</p>
<p>Package: ${esc(p.packageName)}<br>Stage: ${esc(p.stageLabel)}</p>
${button(p.dashboardUrl, "Open the dashboard")}`,
    ),
  };
}

export function clientWelcomeEmail(p: { contactName: string; businessName: string; portalUrl: string; bookingUrl: string; needs: string[]; awaitingProposal: boolean }) {
  const needs = p.needs.length
    ? `<p>A few things we'll need from you (you can track these in your portal):</p><ul>${p.needs.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>`
    : "";
  const next = p.awaitingProposal
    ? `<p>We'll put together a custom proposal for ${esc(p.businessName)}. Book a call so we can scope it together.</p>`
    : `<p>Next step: book your kickoff call. We'll start building ${esc(p.businessName)}'s AI crew right after.</p>`;
  return {
    subject: subj(`Welcome to Jontri, ${p.businessName}`),
    html: shell(
      `Welcome aboard, ${esc(p.contactName)}.`,
      `${next}
${button(p.bookingUrl, "Book your call")}
<p>Your private portal shows progress on every service, what's live, and what we need from you. Keep this link to yourself.</p>
${button(p.portalUrl, "Open your portal")}
<p style="color:#7a756d;font-size:13px">You can also sign in any time at jontri.com → Client login.</p>
${needs}`,
    ),
  };
}

export function clientPasswordLinkEmail(p: { purpose: "set" | "reset"; url: string }) {
  const title = p.purpose === "set" ? "Set your Jontri password" : "Reset your Jontri password";
  return {
    subject: subj(title),
    html: shell(
      title,
      `<p>Use the button below to choose a password for your Jontri client portal. The link works once and expires in 1 hour.</p>\n${button(p.url, p.purpose === "set" ? "Set my password" : "Reset my password")}\n<p style="color:#7a756d;font-size:13px">Didn't ask for this? You can ignore this email; nothing changes.</p>`,
    ),
  };
}

export function clientReadyForReviewEmail(p: { contactName: string; businessName: string; portalUrl: string }) {
  return {
    subject: subj(`${p.businessName}: your AI crew is ready for review`),
    html: shell(
      `Ready for your review, ${esc(p.contactName)}.`,
      `<p>Everything for ${esc(p.businessName)} is set up. Open your portal to try the chatbot, call your AI receptionist, then click <strong>Approve</strong> or tell us what to change.</p>
${button(p.portalUrl, "Review and approve")}`,
    ),
  };
}

export function ownerFeedbackEmail(p: { businessName: string; action: "approve" | "changes"; note: string; dashboardUrl: string }) {
  const approved = p.action === "approve";
  return {
    subject: subj(approved ? `${p.businessName} approved: now live` : `${p.businessName} requested changes`),
    html: shell(
      approved ? `${esc(p.businessName)} approved` : `${esc(p.businessName)} requested changes`,
      `${p.note ? `<blockquote style="border-left:3px solid #35e0c2;margin:0;padding:8px 14px;background:#f4fbf9">${esc(p.note).replace(/\n/g, "<br>")}</blockquote>` : ""}
${button(p.dashboardUrl, "Open the dashboard")}`,
    ),
  };
}

export function clientPortalLinksEmail(p: { links: { businessName: string; url: string }[] }) {
  const items = p.links
    .map((l) => `<p style="margin:16px 0 4px"><strong>${esc(l.businessName)}</strong></p>${button(l.url, "Open your portal")}`)
    .join("\n");
  return {
    subject: "Your Jontri client portal link",
    html: shell(
      "Here's your portal link.",
      `<p>Someone asked to sign in to the Jontri client portal with this email. Use the link below to see your progress.</p>
${items}
<p style="font-size:13px;color:#7a756d">Keep this link to yourself: anyone who has it can see your portal. If you didn't ask for this, you can ignore this email.</p>`,
    ),
  };
}

const scoreColor = (v: number) => (v >= 80 ? "#1f9d6b" : v >= 55 ? "#b7860b" : "#d4553a");

/** Sent right away to a visitor who scored their site on jontri.com and asked for the plan. */
export function siteFixPlanEmail(p: {
  site: string;
  name: string;
  scores: { seo: number; speed: number; ai: number; trust: number };
  wins: { title: string; detail: string }[];
  bookingUrl: string;
  signupUrl?: string;
}) {
  const signup = p.signupUrl
    ? `<h2 style="font-size:17px;margin:28px 0 8px">Want the full picture?</h2>
<p>This free score only looked at your homepage. Sign up and we'll go deeper: a review of your whole site, how often Google and AI assistants like ChatGPT recommend ${esc(p.name || p.site)}, and a clear plan to fix what's holding you back. You'll track every step in your own private client portal.</p>
<p><a href="${esc(p.signupUrl)}" style="display:inline-block;background:#16171b;color:#ffffff;font-weight:700;padding:12px 20px;border-radius:10px;text-decoration:none">Sign up for the full audit</a></p>`
    : "";
  const rows: [string, number][] = [
    ["Google SEO", p.scores.seo],
    ["AI-search visibility", p.scores.ai],
    ["Speed & mobile", p.scores.speed],
    ["Trust signals", p.scores.trust],
  ];
  const n = (v: number) => String(Math.max(0, Math.min(100, Math.round(Number(v) || 0))));
  const scores = `<table style="border-collapse:collapse;width:100%;margin:0 0 20px">${rows
    .map(
      ([label, v]) =>
        `<tr><td style="padding:8px 0;border-bottom:1px solid #eee">${label}</td><td style="padding:8px 0;border-bottom:1px solid #eee;text-align:right;font-weight:700;color:${scoreColor(Number(v))}">${n(v)}</td><td style="padding:8px 0 8px 4px;border-bottom:1px solid #eee;color:#7a756d;width:44px">/ 100</td></tr>`,
    )
    .join("")}</table>`;
  const fixes = p.wins.length
    ? `<h2 style="font-size:17px;margin:24px 0 8px">Your top fixes</h2><ol style="padding-left:20px;margin:0 0 16px">${p.wins
        .map((w) => `<li style="margin:0 0 10px"><strong>${esc(w.title)}.</strong> ${esc(w.detail)}</li>`)
        .join("")}</ol>`
    : "";
  return {
    subject: subj(`Your fix plan for ${p.site}`),
    html: shell(
      `Your fix plan for ${esc(p.site)}`,
      `<p>Thanks for scoring ${esc(p.name || p.site)} on jontri.com. Here's where the site stands today and the fixes that will move the needle most.</p>
${scores}
${fixes}
<p>Want these done for you, or want to know what else is costing you customers? Book a free 30-minute strategy call with Vince, the founder. He'll walk through your site with you.</p>
${button(p.bookingUrl, "Book a free strategy call")}
${signup}
<p style="color:#7a756d;font-size:13px">You can also just reply to this email with any questions.</p>`,
    ),
  };
}

export function contactAutoReplyEmail(p: { bookingUrl: string }) {
  return {
    subject: "Got your message. Here's what happens next",
    html: shell(
      "Thanks, we got your message.",
      `<p>Vince, Jontri's founder, will reply personally within one business day.</p>
<p>Want to skip the wait? Book a free 30-minute strategy call and we'll talk through it live.</p>
${button(p.bookingUrl, "Book a free strategy call")}`,
    ),
  };
}

export function ownerLeadReminderEmail(p: {
  leads: { email: string; name?: string | null; phone?: string | null; company?: string | null; website?: string | null; summary: string; ageDays: number }[];
  dashboardUrl: string;
}) {
  const n = p.leads.length;
  const rows = p.leads
    .map((l) => {
      const who = [l.name, l.company].filter(Boolean).map((v) => esc(String(v))).join(" · ");
      const extra = [l.phone ? `<a href="tel:${esc(l.phone)}">${esc(l.phone)}</a>` : "", l.website ? esc(l.website) : ""].filter(Boolean).join(" · ");
      return `<tr><td style="padding:12px 0;border-bottom:1px solid #eee">
<strong>${esc(l.email)}</strong>${who ? ` <span style="color:#7a756d">(${who})</span>` : ""}<br>
${esc(l.summary)} · <span style="color:#7a756d">${l.ageDays} days ago</span>${extra ? `<br>${extra}` : ""}<br>
<a href="mailto:${esc(l.email)}?subject=${encodeURIComponent("Following up from Jontri")}">Reply</a>
</td></tr>`;
    })
    .join("");
  return {
    subject: subj(`${n} lead${n === 1 ? "" : "s"} waiting on a reply`),
    html: shell(
      `${n} lead${n === 1 ? "" : "s"} still need a follow-up`,
      `<p>These people left their details 2+ days ago and are still marked New. Reply, then mark them Contacted in the dashboard.</p>
<table style="border-collapse:collapse;width:100%">${rows}</table>
${button(p.dashboardUrl, "Open Leads")}`,
    ),
  };
}

export function mockupReadyEmail(p: { site: string; url: string; bookingUrl: string; signupUrl: string }) {
  return {
    subject: subj(`Your new website concept for ${p.site} is ready`),
    html: shell(
      `Your redesign of ${esc(p.site)} is ready`,
      `<p>We rebuilt your homepage using what's on your current site. Take a look on your phone and your computer.</p>
${button(p.url, "See your new website")}
<p>Want it live? Book a free strategy call with Vince and we'll walk through it, or sign up and we'll start building.</p>
${button(p.bookingUrl, "Book a free strategy call")}
<p><a href="${esc(p.signupUrl)}" style="color:#22a58e;font-weight:600">Sign up</a></p>
<p style="color:#7a756d;font-size:13px">This private link works for 60 days. Reply to this email with any questions.</p>`,
    ),
  };
}

export function mockupFailedEmail(p: { site: string; bookingUrl: string }) {
  return {
    subject: subj(`About your website mockup for ${p.site}`),
    html: shell(
      "We couldn't finish your mockup",
      `<p>Our builder couldn't read enough of ${esc(p.site)} to redesign it automatically. Vince will build yours personally. Book a quick call and he'll show you a concept.</p>
${button(p.bookingUrl, "Book a free strategy call")}`,
    ),
  };
}

export function ownerMockupLeadEmail(p: { email: string; site: string; outcome: "ready" | "failed" | "capped"; url?: string; dashboardUrl: string }) {
  const what =
    p.outcome === "ready"
      ? `Their mockup is ready and was emailed to them.${p.url ? ` ${button(p.url, "View the mockup")}` : ""}`
      : p.outcome === "capped"
        ? "The daily cap was reached, so no mockup was built. They were told you'd build one personally."
        : "The build failed. They were sent an apology with your booking link.";
  return {
    subject: subj(`Mockup lead: ${p.site} (${p.email})`),
    html: shell(
      `Mockup lead: ${esc(p.site)}`,
      `<p><strong>${esc(p.email)}</strong> asked for a redesign of ${esc(p.site)}.</p>
<p>${what}</p>
${button(p.dashboardUrl, "Open Leads")}`,
    ),
  };
}

export function clientSiteLeadEmail(p: { business: string; lead: Lead; host: string }) {
  const row = (label: string, v: string) => (v ? `<p style="margin:0 0 6px"><strong>${esc(label)}:</strong> ${esc(v)}</p>` : "");
  const extra = Object.entries(p.lead.extra)
    .map(([k, v]) => row(k, v))
    .join("");
  return {
    subject: subj(`New message from your website${p.lead.name ? `: ${p.lead.name}` : ""}`),
    html: shell(
      "New message from your website",
      `${row("Name", p.lead.name)}${row("Email", p.lead.email)}${row("Phone", p.lead.phone)}${extra}
${p.lead.message ? `<blockquote style="border-left:3px solid #35e0c2;margin:12px 0;padding:4px 12px;white-space:pre-wrap">${esc(p.lead.message)}</blockquote>` : ""}
<p style="color:#7a756d">Sent from the contact form on ${esc(p.host)}.${p.lead.email ? " Reply to this email to answer them directly." : ""}</p>`,
    ),
  };
}

const bareUrl = (u: string) => u.replace(/^https:\/\//, "");

export function clientSiteLiveEmail(p: { contactName: string; business: string; url: string; onSubdomain: boolean; portalUrl: string }) {
  return {
    subject: subj(`Your new website is live: ${bareUrl(p.url)}`),
    html: shell(
      "Your website is live",
      `<p>Hi ${esc(p.contactName || "there")},</p>
<p>${esc(p.business)}'s new website is live at <a href="${esc(p.url)}">${esc(bareUrl(p.url))}</a>. Messages from its contact form come straight to this email address.</p>
${p.onSubdomain ? "<p>Want it on your own domain? Open your portal and use <strong>Connect your domain</strong>. It takes two DNS records.</p>" : ""}
${button(p.portalUrl, "Open your portal")}`,
    ),
  };
}

export function clientDomainConnectedEmail(p: { business: string; url: string; portalUrl: string }) {
  return {
    subject: subj(`Your domain is connected: ${bareUrl(p.url)}`),
    html: shell(
      "Your domain is connected",
      `<p>${esc(p.business)}'s website now shows at <a href="${esc(p.url)}">${esc(bareUrl(p.url))}</a>. Any old Jontri link forwards there automatically.</p>
${button(p.portalUrl, "Open your portal")}`,
    ),
  };
}

export function clientSiteChangesLiveEmail(p: { business: string; url: string }) {
  return {
    subject: subj("Your website changes are live"),
    html: shell("Your changes are live", `<p>The changes you approved for ${esc(p.business)} are now on <a href="${esc(p.url)}">${esc(bareUrl(p.url))}</a>.</p>`),
  };
}

export function clientDnsNudgeEmail(p: { business: string; domain: string; portalUrl: string }) {
  return {
    subject: subj(`One step left to put ${p.domain} live`),
    html: shell(
      "Your domain is almost connected",
      `<p>We're still waiting for ${esc(p.domain)}'s DNS to point to your new ${esc(p.business)} website. Open your portal for the two records to add. Your registrar's help page or support line can add them for you in a few minutes.</p>
${button(p.portalUrl, "See the DNS records")}`,
    ),
  };
}

export function ownerSiteLiveEmail(p: { business: string; url: string; kind: "live" | "domain" | "changes" }) {
  const what = { live: "is live", domain: "is live on their own domain", changes: "changes are live" }[p.kind];
  return { subject: subj(`${p.business}'s website ${what}`), html: shell(`${esc(p.business)}'s website ${what}`, `<p><a href="${esc(p.url)}">${esc(p.url)}</a></p>`) };
}
