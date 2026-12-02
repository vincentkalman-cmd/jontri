/** What the hourly domain job does with one site. Pure — no imports. */
export function domainCronAction(
  s: { domain_status: string | null; domain_added_at: string | null; nudged_at: string | null },
  nowMs: number,
): { check: boolean; expire: boolean; nudge: boolean } {
  const none = { check: false, expire: false, nudge: false };
  if (s.domain_status !== "pending" || !s.domain_added_at) return none;
  const age = nowMs - Date.parse(s.domain_added_at);
  if (Number.isNaN(age)) return none;
  if (age > 14 * 86_400_000) return { check: false, expire: true, nudge: false };
  return { check: true, expire: false, nudge: age > 3 * 86_400_000 && !s.nudged_at };
}
