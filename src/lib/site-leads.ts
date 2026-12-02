/** Contact-form messages from live client websites. Pure — no imports. */
export type Lead = { name: string; email: string; phone: string; message: string; extra: Record<string, string> };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SKIP = new Set(["page", "company_website"]);

/** The AI-built forms use different field names: pick out name/email/phone/message, keep the rest (capped). */
export function parseLead(fields: Record<string, string>): { ok: true; lead: Lead } | { ok: false; spam: boolean; error: string } {
  if ((fields.company_website || "").trim()) return { ok: false, spam: true, error: "spam" };
  let first = "";
  let last = "";
  let name = "";
  let email = "";
  let phone = "";
  const message: string[] = [];
  const extra: Record<string, string> = {};
  for (const [k, raw] of Object.entries(fields)) {
    if (SKIP.has(k)) continue;
    const v = String(raw ?? "").trim();
    if (!v) continue;
    const key = k.toLowerCase();
    if (/e-?mail/.test(key)) {
      if (EMAIL.test(v) && v.length <= 254) email = v;
      else extra.email_given = v.slice(0, 500);
    } else if (/phone|tel\b|^tel|mobile|cell/.test(key)) phone = v.slice(0, 40);
    else if (/first/.test(key)) first = v;
    else if (/last|surname/.test(key)) last = v;
    else if (/name/.test(key)) name = v;
    else if (/message|comment|detail|question|inquiry|enquiry|note|help|project|description/.test(key)) message.push(v);
    else if (Object.keys(extra).length < 10) extra[k.slice(0, 60)] = v.slice(0, 500);
  }
  const lead: Lead = { name: (name || [first, last].filter(Boolean).join(" ")).slice(0, 200), email, phone, message: message.join("\n\n").slice(0, 5000), extra };
  if (!lead.message && !lead.email && !lead.phone) return { ok: false, spam: false, error: "Please add a message or a way to reach you." };
  return { ok: true, lead };
}

/** Where to send the visitor back to: a path on the same site, never another host. */
export function safePagePath(v: unknown): string {
  if (typeof v !== "string" || v.length > 200) return "/";
  return /^\/(?![/\\])[a-z0-9\-/]*$/i.test(v) ? v : "/";
}

/** Who gets the new-message email: the business, or Jontri when the business has no email on file. */
export function leadRecipient(contactEmail: string | null | undefined, ownerEmail: string | null | undefined): string | null {
  return (contactEmail || "").trim() || (ownerEmail || "").trim() || null;
}

/** Tell the visitor it worked only if the message was saved or emailed. */
export function leadRedirect(o: { saved: boolean; emailed: boolean }): "1" | "0" {
  return o.saved || o.emailed ? "1" : "0";
}
