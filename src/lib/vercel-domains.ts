import { domainState } from "@/lib/site-live-rules";

const API = "https://api.vercel.com";
const env = () => ({ token: process.env.VERCEL_TOKEN || "", project: process.env.VERCEL_PROJECT_ID || "", team: process.env.VERCEL_TEAM_ID || "" });
export const vercelConfigured = () => {
  const e = env();
  return Boolean(e.token && e.project);
};

async function call(method: string, path: string, body?: unknown): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const e = env();
  const team = e.team ? `${path.includes("?") ? "&" : "?"}teamId=${encodeURIComponent(e.team)}` : "";
  try {
    const r = await fetch(`${API}${path}${team}`, {
      method,
      headers: { Authorization: `Bearer ${e.token}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    return { ok: r.ok, status: r.status, data: ((await r.json().catch(() => ({}))) || {}) as Record<string, unknown> };
  } catch {
    return { ok: false, status: 0, data: {} };
  }
}
const errMsg = (d: Record<string, unknown>) => String(((d.error as Record<string, unknown>) || {}).message || "Vercel didn't accept the domain.");

/** Add a domain to the jontri project (optionally as a redirect to another domain). Already on the project → { existed: true }. */
export async function addDomain(domain: string, redirectTo?: string): Promise<{ ok: boolean; existed?: boolean; error?: string }> {
  if (!vercelConfigured()) return { ok: false, error: "Domain connection isn't set up yet." };
  const p = env().project;
  const r = await call("POST", `/v10/projects/${p}/domains`, { name: domain, ...(redirectTo ? { redirect: redirectTo, redirectStatusCode: 308 } : {}) });
  if (r.ok) return { ok: true };
  // Already on this project: the caller decides whether this site may claim it.
  const existing = await call("GET", `/v9/projects/${p}/domains/${encodeURIComponent(domain)}`);
  return existing.ok ? { ok: false, existed: true } : { ok: false, error: errMsg(r.data) };
}

/** Ask Vercel whether the domain is verified for the project and whether its DNS points at us. */
export async function checkDomain(domain: string): Promise<{ ok: true; state: ReturnType<typeof domainState> } | { ok: false; error: string }> {
  if (!vercelConfigured()) return { ok: false, error: "Domain connection isn't set up yet." };
  const p = env().project;
  const pd = await call("GET", `/v9/projects/${p}/domains/${encodeURIComponent(domain)}`);
  if (pd.status === 0) return { ok: false, error: "Couldn't check right now." };
  if (pd.ok && pd.data.verified === false) await call("POST", `/v9/projects/${p}/domains/${encodeURIComponent(domain)}/verify`);
  const cfg = await call("GET", `/v6/domains/${encodeURIComponent(domain)}/config`);
  if (cfg.status === 0) return { ok: false, error: "Couldn't check right now." };
  return {
    ok: true,
    state: domainState(
      pd.ok ? (pd.data as { verified?: boolean; verification?: { type: string; domain: string; value: string }[] }) : null,
      cfg.ok ? (cfg.data as { misconfigured?: boolean }) : null,
    ),
  };
}

export async function removeDomain(domain: string): Promise<{ ok: boolean; error?: string }> {
  if (!vercelConfigured()) return { ok: false, error: "Domain connection isn't set up yet." };
  const r = await call("DELETE", `/v9/projects/${env().project}/domains/${encodeURIComponent(domain)}`);
  return r.ok || r.status === 404 ? { ok: true } : { ok: false, error: errMsg(r.data) };
}
