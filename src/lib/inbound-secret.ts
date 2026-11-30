/** Shared secret Vapi sends on assistant-requests. Derived from the session secret: no extra env var. */
import { createHmac, timingSafeEqual } from "node:crypto";

export function inboundSecret(key: string): string {
  return createHmac("sha256", key).update("vapi-inbound-v1").digest("hex");
}

export function secretMatches(given: string | null, key: string): boolean {
  if (!key || !given) return false;
  const want = Buffer.from(inboundSecret(key));
  const got = Buffer.from(given);
  return got.length === want.length && timingSafeEqual(got, want);
}
