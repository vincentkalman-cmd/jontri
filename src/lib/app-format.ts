/** Small display formatters for the dashboard and portal. Pure. */

export function greeting(hour: number): string {
  if (hour >= 5 && hour < 12) return "Good morning";
  if (hour >= 12 && hour < 18) return "Good afternoon";
  return "Good evening";
}

export function formatUsd(cents: number, opts: { compact?: boolean } = {}): string {
  const sign = cents < 0 ? "-" : "";
  const dollars = Math.abs(cents) / 100;
  if (opts.compact && dollars >= 1000) {
    const k = dollars / 1000;
    return `${sign}$${(Math.round(k * 10) / 10).toLocaleString("en-US")}k`;
  }
  const whole = Number.isInteger(dollars);
  return `${sign}$${dollars.toLocaleString("en-US", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 })}`;
}

export function shortDate(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  return new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

export function relativeDays(iso: string, nowMs: number): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const day = (ms: number) => Math.floor(ms / 86_400_000);
  const d = day(nowMs) - day(t);
  if (d <= 0) return "today";
  if (d === 1) return "yesterday";
  return `${d} days ago`;
}
