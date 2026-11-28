/** Client sign-in by email: we email the portal link(s) on file. Pure — no imports. */

export function normalizeLoginEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  if (v.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return null;
  return v;
}

/** Escape LIKE wildcards so `ilike` does a case-insensitive exact match. */
export function ilikeExact(email: string): string {
  return email.replace(/[\\%_]/g, (c) => "\\" + c);
}
