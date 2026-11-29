# Client Password Sign-in Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Clients sign in on jontri.com with an email and a password, stay signed in for 90 days, and land in their portal (or a business chooser). Set-password and forgot-password links are emailed, work once, and expire in 1 hour. New clients create a password at sign-up.

**Architecture:**
- **Pure crypto and lockout rules** live in `src/lib/client-auth.ts` (node:crypto scrypt + HMAC, tested).
- **Database I/O** lives in `src/lib/client-accounts.ts`: accounts, tokens, sessions, and businesses by `contact_email`.
- **Routes** live under `/api/client-auth/*`.
- **Pages:**
  - `/sign-in` client modes are rewritten.
  - `/portal` (chooser) and `/reset-password` are new.
  - The portal gets a Sign out link.
  - Onboarding gets a password field.

**Tech Stack:** Next.js 16 App Router (`cookies()` from `next/headers`, `redirect`), Supabase service role, node:crypto, Node test runner.

**Spec:** `docs/superpowers/specs/2026-11-29-client-password-sign-in-design.md`

## Global Constraints

- **Cookie:**
  - named `jontri_client`
  - `httpOnly`, `secure` in production, `sameSite: "lax"`, `path: "/"`, `maxAge` 90 days
  - the value is `base64url(JSON{email,v,exp}).hmacSHA256` with the secret `CLIENT_SESSION_SECRET || JWT_SECRET` (no secret means sign-in returns 503)
- **Password rules:** 8–200 characters. Hash format `scrypt$16384$8$1$salt$key` (16-byte salt, 64-byte key).
- **Lockout:** 5 consecutive failures lock the email for 15 minutes, and the count resets when the lock starts. Per-visitor limit: login 10 per 10 minutes, link requests 5 per 10 minutes, reset 10 per 10 minutes.
- **Fixed messages:**
  - Login failure: "That email and password don't match."
  - Lock: "Too many tries. Wait 15 minutes or reset your password."
  - Link request (always): "If that email belongs to a Jontri client, we've sent a link."
- **Tokens:** 32 random bytes, stored as sha256 hex, single use, 1 hour, purpose `set|reset`. Earlier unused tokens for the email are expired when a new one is issued.
- **`/p/{token}` links are unchanged.** The owner login is unchanged.
- **Signing up with an email that already has a password** never changes it.
- **Repo rules:**
  - Pure modules import only `node:*` or types. Tests import with `.ts`.
  - No `transition-all` and no default blue or indigo. Use `ui-ux-pro-max` before UI (Task 6). Do two screenshot rounds.
  - Port 3100. No `next build` while dev is running.
  - Stage files by path. Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
  - Push only on "push".
  - **Migrations:** Claude applies them via the Supabase MCP `apply_migration` (project `vamujghcsxtjxgtmufte`) after telling the owner what they do.
  - Deletes in the live database need the owner's approval.

## Review Focus

1. **Account takeover through sign-up:** someone signs up using an existing client's email plus a new password. Expected: the stored password is unchanged and no session is issued for that existing account. Pinned in Task 5 (the onboarding route only calls `setPassword` when there's no account or no password).
2. **Reset token replay or expiry:** reusing a link, or using it after 1 hour, gets a 400. Pinned by `consumeToken`'s atomic `used_at is null and expires_at > now` update in Task 3, verified in Task 7.
3. **A stolen old cookie after a password change:** the cookie is rejected. Pinned by the `session_version` check in `currentSession` (Task 3), verified in Task 7.
4. **Enumeration through the response or its timing:** unknown email versus wrong password. Expected: the same status and body, and a dummy scrypt verify when there's no hash. Pinned in Task 4's login route.
5. **The chooser leaking other clients:** `/portal` lists only businesses whose `contact_email` matches the session email (case-insensitive, exact). Pinned by `businessesFor` using `ilikeExact` (Task 3).

---

### Task 1: Crypto, session and lockout rules (`src/lib/client-auth.ts`)

**Files:** create `src/lib/client-auth.ts`, `src/lib/client-auth.test.ts`

**Interfaces (produces):**
- `hashPassword(pw: string): Promise<string>`
- `verifyPassword(pw: string, stored: string | null | undefined): Promise<boolean>`
- `DUMMY_HASH: string`
- `validatePassword(pw: unknown): { ok: true; value: string } | { ok: false; error: string }`
- `signSession(p: { email: string; v: number; exp: number }, secret: string): string`
- `readSession(cookie: string | undefined, secret: string, nowMs: number): { email: string; v: number; exp: number } | null`
- `hashToken(token: string): string`
- `newLoginToken(rand?: (n: number) => Buffer): { token: string; tokenHash: string }`
- `lockoutState(row: { locked_until: string | null } | null, nowMs: number): { locked: boolean }`
- `afterFailure(row: { failed_count: number; locked_until: string | null }, nowMs: number): { failed_count: number; locked_until: string | null }`
- `afterSuccess(): { failed_count: number; locked_until: null }`

- [ ] **Step 1: Write the failing tests**

```ts
// src/lib/client-auth.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  hashPassword, verifyPassword, DUMMY_HASH, validatePassword, signSession, readSession, hashToken, newLoginToken,
  lockoutState, afterFailure, afterSuccess,
} from "./client-auth.ts";

test("password hashing round-trips, salts each hash, rejects wrong or malformed", async () => {
  const h1 = await hashPassword("correct horse");
  const h2 = await hashPassword("correct horse");
  assert.match(h1, /^scrypt\$16384\$8\$1\$[\w-]+\$[\w-]+$/);
  assert.notEqual(h1, h2);
  assert.equal(await verifyPassword("correct horse", h1), true);
  assert.equal(await verifyPassword("wrong horse", h1), false);
  assert.equal(await verifyPassword("x", null), false);
  assert.equal(await verifyPassword("x", "scrypt$bad"), false);
  assert.equal(await verifyPassword("x", "bcrypt$1$2$3$4$5"), false);
  assert.equal(await verifyPassword("anything", DUMMY_HASH), false);
});

test("password rules: 8 to 200 characters", () => {
  assert.equal(validatePassword("1234567").ok, false);
  assert.deepEqual(validatePassword("12345678"), { ok: true, value: "12345678" });
  assert.equal(validatePassword("x".repeat(201)).ok, false);
  assert.equal(validatePassword(12345678).ok, false);
});

test("session cookie: round-trip; tampered, expired or wrong secret rejected", () => {
  const now = 1_800_000_000_000;
  const c = signSession({ email: "a@b.co", v: 2, exp: now + 1000 }, "s3cret");
  assert.deepEqual(readSession(c, "s3cret", now), { email: "a@b.co", v: 2, exp: now + 1000 });
  assert.equal(readSession(c, "other", now), null);
  assert.equal(readSession(c, "s3cret", now + 2000), null);
  const [body, sig] = c.split(".");
  const forged = Buffer.from(JSON.stringify({ email: "evil@x.co", v: 2, exp: now + 1000 })).toString("base64url");
  assert.equal(readSession(`${forged}.${sig}`, "s3cret", now), null);
  assert.equal(readSession(`${body}.`, "s3cret", now), null);
  assert.equal(readSession(undefined, "s3cret", now), null);
  assert.equal(readSession("garbage", "s3cret", now), null);
  assert.equal(readSession(c, "", now), null);
});

test("login tokens: random, stored as sha256", () => {
  const t = newLoginToken(() => Buffer.alloc(32, 7));
  assert.equal(t.token, Buffer.alloc(32, 7).toString("base64url"));
  assert.equal(t.tokenHash, hashToken(t.token));
  assert.match(t.tokenHash, /^[0-9a-f]{64}$/);
  assert.notEqual(newLoginToken().token, newLoginToken().token);
});

test("lockout: the 5th failure locks for 15 minutes; success resets", () => {
  const now = 1_800_000_000_000;
  let row = { failed_count: 0, locked_until: null as string | null };
  for (let i = 0; i < 4; i++) row = afterFailure(row, now);
  assert.equal(row.failed_count, 4);
  assert.equal(lockoutState(row, now).locked, false);
  row = afterFailure(row, now);
  assert.equal(row.failed_count, 0);
  assert.equal(lockoutState(row, now).locked, true);
  assert.equal(lockoutState(row, now + 15 * 60_000 + 1).locked, false);
  assert.deepEqual(afterSuccess(), { failed_count: 0, locked_until: null });
  assert.equal(lockoutState(null, now).locked, false);
});
```

- [ ] **Step 2: Run** `node --test src/lib/client-auth.test.ts`. Expected: FAIL with module not found.

- [ ] **Step 3: Implement**

```ts
// src/lib/client-auth.ts
/** Client sign-in primitives: scrypt passwords, signed session cookie, reset tokens, lockout. Pure — node:crypto only. */
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const N = 16384, R = 8, P = 1, KEYLEN = 64;
const b64 = (b: Buffer) => b.toString("base64url");

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const key = scryptSync(pw, salt, KEYLEN, { N, r: R, p: P });
  return `scrypt$${N}$${R}$${P}$${b64(salt)}$${b64(key)}`;
}

export async function verifyPassword(pw: string, stored: string | null | undefined): Promise<boolean> {
  if (typeof pw !== "string" || typeof stored !== "string") return false;
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [n, r, p] = parts.slice(1, 4).map(Number);
  if (![n, r, p].every((x) => Number.isInteger(x) && x > 0) || n > 1 << 17) return false;
  try {
    const want = Buffer.from(parts[5], "base64url");
    if (want.length < 16) return false;
    const got = scryptSync(pw, Buffer.from(parts[4], "base64url"), want.length, { N: n, r, p });
    return timingSafeEqual(got, want);
  } catch {
    return false;
  }
}

/** Verified against when an email has no password, so unknown and wrong cost the same time. */
const DUMMY_SALT = Buffer.alloc(16, 1);
export const DUMMY_HASH = `scrypt$${N}$${R}$${P}$${b64(DUMMY_SALT)}$${b64(scryptSync("jontri-dummy-password", DUMMY_SALT, KEYLEN, { N, r: R, p: P }))}`;

export function validatePassword(pw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof pw !== "string" || pw.length < 8) return { ok: false, error: "Use at least 8 characters." };
  if (pw.length > 200) return { ok: false, error: "That password is too long." };
  return { ok: true, value: pw };
}

const sign = (body: string, secret: string) => createHmac("sha256", secret).update(body).digest("base64url");

export function signSession(p: { email: string; v: number; exp: number }, secret: string): string {
  const body = b64(Buffer.from(JSON.stringify({ email: p.email, v: p.v, exp: p.exp })));
  return `${body}.${sign(body, secret)}`;
}

export function readSession(cookie: string | undefined, secret: string, nowMs: number): { email: string; v: number; exp: number } | null {
  if (!cookie || !secret) return null;
  const [body, sig] = cookie.split(".");
  if (!body || !sig) return null;
  const want = Buffer.from(sign(body, secret));
  const got = Buffer.from(sig);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (typeof p.email !== "string" || typeof p.v !== "number" || typeof p.exp !== "number" || p.exp <= nowMs) return null;
    return { email: p.email, v: p.v, exp: p.exp };
  } catch {
    return null;
  }
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function newLoginToken(rand: (n: number) => Buffer = randomBytes): { token: string; tokenHash: string } {
  const token = b64(rand(32));
  return { token, tokenHash: hashToken(token) };
}

const LOCK_AFTER = 5;
const LOCK_MS = 15 * 60_000;

export function lockoutState(row: { locked_until: string | null } | null, nowMs: number): { locked: boolean } {
  return { locked: Boolean(row?.locked_until && Date.parse(row.locked_until) > nowMs) };
}

export function afterFailure(row: { failed_count: number; locked_until: string | null }, nowMs: number): { failed_count: number; locked_until: string | null } {
  const count = (row.failed_count || 0) + 1;
  if (count >= LOCK_AFTER) return { failed_count: 0, locked_until: new Date(nowMs + LOCK_MS).toISOString() };
  return { failed_count: count, locked_until: row.locked_until };
}

export function afterSuccess(): { failed_count: number; locked_until: null } {
  return { failed_count: 0, locked_until: null };
}
```

- [ ] **Step 4: Run** `node --test src/lib/client-auth.test.ts`. Expected: PASS (5 tests).
- [ ] **Step 5: Commit** both files with the message "Client auth primitives: scrypt passwords, signed session, tokens, lockout".

---

### Task 2: Emails

**Files:** modify `src/lib/lifecycle-emails.ts` and `src/lib/lifecycle-emails.test.ts`

- [ ] **Step 1: Write the failing tests.** Add `clientPasswordLinkEmail` to the import list, then append:

```ts
test("password link email: subject per purpose, escaped one-time link, 1 hour", () => {
  const set = clientPasswordLinkEmail({ purpose: "set", url: "https://jontri.com/reset-password?t=a&b=<x>" });
  assert.match(set.subject, /Set your Jontri password/);
  assert.match(set.html, /t=a&amp;b=&lt;x&gt;/);
  assert.match(set.html, /1 hour/);
  assert.match(clientPasswordLinkEmail({ purpose: "reset", url: "https://x" }).subject, /Reset your Jontri password/);
});

test("welcome email tells clients they can sign in on jontri.com", () => {
  const e = clientWelcomeEmail({ contactName: "Dana", businessName: "Acme", portalUrl: "https://jontri.com/p/t", bookingUrl: "b", needs: [], awaitingProposal: false });
  assert.match(e.html, /Client login/);
});
```

- [ ] **Step 2: Run** `node --test src/lib/lifecycle-emails.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Add this after `ownerWeeklyDigestEmail`:

```ts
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
```

  In `clientWelcomeEmail`, find the paragraph containing the portal-link button (`button(p.portalUrl`). Right after that button, add `<p style="color:#7a756d;font-size:13px">You can also sign in any time at jontri.com → Client login.</p>`. Read the function first and insert it inside the template string.
- [ ] **Step 4: Run** the email tests. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Password link email; welcome email mentions Client login".

---

### Task 3: Migration and account I/O

**Files:**
- Create: `supabase/migrations/20261129_client_accounts.sql`, `src/lib/client-accounts.ts`

**Interfaces (produces):**
- `SESSION_COOKIE = "jontri_client"`, `sessionSecret(): string`
- `cookieOptions(): { httpOnly: true; secure: boolean; sameSite: "lax"; path: "/"; maxAge: number }`
- `getAccount(email)`
- `setPassword(email, pw): Promise<number>` (the new `session_version`)
- `recordFailure(email, row)`
- `recordSuccess(email)`
- `businessesFor(email): Promise<{ name: string; portal_token: string }[]>`
- `nextFor(email): Promise<string | null>`
- `sessionValue(email, v): string`
- `currentSessionEmail(cookieValue: string | undefined): Promise<string | null>`
- `issueToken(email, purpose): Promise<string>`
- `consumeToken(token): Promise<{ email: string; purpose: string } | null>`

- [ ] **Step 1: Write the migration file:**

```sql
-- Client sign-in with email and password. Applied by Claude via the Supabase connection.
create table if not exists public.client_accounts (
  email text primary key,
  password_hash text,
  session_version int not null default 1,
  failed_count int not null default 0,
  locked_until timestamptz,
  password_set_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.client_accounts enable row level security;

create table if not exists public.login_tokens (
  token_hash text primary key,
  email text not null,
  purpose text not null check (purpose in ('set', 'reset')),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists login_tokens_email_idx on public.login_tokens (email);
alter table public.login_tokens enable row level security;
```

- [ ] **Step 2: Apply it.** Tell the owner in one line ("Adding two new tables, client_accounts and login_tokens, to Supabase; nothing existing changes"). Then call `apply_migration` with name `client_accounts` and the SQL above. Verify with `select to_regclass('public.client_accounts'), to_regclass('public.login_tokens');`.

- [ ] **Step 3: Write `src/lib/client-accounts.ts`**

```ts
import { getSupabaseAdmin } from "@/lib/supabase";
import { ilikeExact } from "@/lib/client-login";
import { hashPassword, readSession, signSession, afterFailure, afterSuccess, newLoginToken, hashToken } from "@/lib/client-auth";

export const SESSION_COOKIE = "jontri_client";
const SESSION_MS = 90 * 86_400_000;

export function sessionSecret(): string {
  return process.env.CLIENT_SESSION_SECRET || process.env.JWT_SECRET || "";
}

export function cookieOptions() {
  return { httpOnly: true as const, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/" as const, maxAge: SESSION_MS / 1000 };
}

export type Account = { email: string; password_hash: string | null; session_version: number; failed_count: number; locked_until: string | null };

export async function getAccount(email: string): Promise<Account | null> {
  const { data, error } = await getSupabaseAdmin().from("client_accounts").select("email, password_hash, session_version, failed_count, locked_until").eq("email", email).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as Account) || null;
}

/** Store a new password; bumps the session version so every other device is signed out. */
export async function setPassword(email: string, pw: string): Promise<number> {
  const existing = await getAccount(email);
  const v = (existing?.session_version || 0) + 1;
  const now = new Date().toISOString();
  const { error } = await getSupabaseAdmin()
    .from("client_accounts")
    .upsert({ email, password_hash: await hashPassword(pw), session_version: v, password_set_at: now, updated_at: now, ...afterSuccess() });
  if (error) throw new Error(error.message);
  return v;
}

export async function recordFailure(email: string, row: Account): Promise<void> {
  await getSupabaseAdmin().from("client_accounts").update({ ...afterFailure(row, Date.now()), updated_at: new Date().toISOString() }).eq("email", email);
}

export async function recordSuccess(email: string): Promise<void> {
  await getSupabaseAdmin().from("client_accounts").update({ ...afterSuccess(), updated_at: new Date().toISOString() }).eq("email", email);
}

export async function businessesFor(email: string): Promise<{ name: string; portal_token: string }[]> {
  const { data } = await getSupabaseAdmin().from("clients").select("name, portal_token").ilike("contact_email", ilikeExact(email)).not("portal_token", "is", null).order("name");
  return (data || []) as { name: string; portal_token: string }[];
}

/** Where a signed-in client should land: their one portal, the chooser, or nowhere. */
export async function nextFor(email: string): Promise<string | null> {
  const list = await businessesFor(email);
  if (!list.length) return null;
  return list.length === 1 ? `/p/${list[0].portal_token}` : "/portal";
}

export function sessionValue(email: string, v: number): string {
  return signSession({ email, v, exp: Date.now() + SESSION_MS }, sessionSecret());
}

/** The signed-in client's email, if the cookie is valid and their password hasn't changed since. */
export async function currentSessionEmail(cookieValue: string | undefined): Promise<string | null> {
  const s = readSession(cookieValue, sessionSecret(), Date.now());
  if (!s) return null;
  const acc = await getAccount(s.email).catch(() => null);
  return acc && acc.password_hash && acc.session_version === s.v ? s.email : null;
}

export async function issueToken(email: string, purpose: "set" | "reset"): Promise<string> {
  const sb = getSupabaseAdmin();
  const now = new Date().toISOString();
  await sb.from("login_tokens").update({ used_at: now }).eq("email", email).is("used_at", null);
  const { token, tokenHash } = newLoginToken();
  const { error } = await sb.from("login_tokens").insert({ token_hash: tokenHash, email, purpose, expires_at: new Date(Date.now() + 60 * 60_000).toISOString() });
  if (error) throw new Error(error.message);
  return token;
}

/** Single use: marks the token used only if it's unused and unexpired. */
export async function consumeToken(token: string): Promise<{ email: string; purpose: string } | null> {
  if (typeof token !== "string" || token.length < 20 || token.length > 100) return null;
  const now = new Date().toISOString();
  const { data } = await getSupabaseAdmin()
    .from("login_tokens")
    .update({ used_at: now })
    .eq("token_hash", hashToken(token))
    .is("used_at", null)
    .gt("expires_at", now)
    .select("email, purpose")
    .maybeSingle();
  return (data as { email: string; purpose: string }) || null;
}
```

- [ ] **Step 4: Verify** with `npx tsc --noEmit -p . && npx eslint src/lib/client-accounts.ts && npm test 2>&1 | grep -E "^ℹ (pass|fail)"`.
- [ ] **Step 5: Commit** the migration and `client-accounts.ts` with the message "Client accounts and login tokens: tables and data access".

---

### Task 4: Auth routes

**Files:** create `src/app/api/client-auth/{login,logout,me,request-link,reset}/route.ts`

- [ ] **Step 1: login**

```ts
// src/app/api/client-auth/login/route.ts
import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/ratelimit";
import { normalizeLoginEmail } from "@/lib/client-login";
import { verifyPassword, DUMMY_HASH, lockoutState } from "@/lib/client-auth";
import { getAccount, recordFailure, recordSuccess, nextFor, sessionSecret, sessionValue, SESSION_COOKIE, cookieOptions } from "@/lib/client-accounts";

const NO_MATCH = "That email and password don't match.";

// POST /api/client-auth/login — email + password; sets the 90-day client session.
export async function POST(request: NextRequest) {
  const limited = rateLimit(request, { limit: 10, windowMs: 10 * 60_000 });
  if (limited) return limited;
  if (!sessionSecret()) return NextResponse.json({ error: "Sign-in isn't available right now." }, { status: 503 });
  const body = await request.json().catch(() => null);
  const email = normalizeLoginEmail(body?.email);
  const password = typeof body?.password === "string" ? body.password.slice(0, 200) : "";
  if (!email || !password) return NextResponse.json({ error: NO_MATCH }, { status: 401 });

  const acc = await getAccount(email).catch(() => null);
  if (acc && lockoutState(acc, Date.now()).locked) return NextResponse.json({ error: "Too many tries. Wait 15 minutes or reset your password." }, { status: 429 });
  const ok = await verifyPassword(password, acc?.password_hash || DUMMY_HASH);
  const next = ok && acc?.password_hash ? await nextFor(email) : null;
  if (!ok || !acc?.password_hash || !next) {
    if (acc) await recordFailure(email, acc);
    return NextResponse.json({ error: NO_MATCH }, { status: 401 });
  }
  await recordSuccess(email);
  const res = NextResponse.json({ next });
  res.cookies.set(SESSION_COOKIE, sessionValue(email, acc.session_version), cookieOptions());
  return res;
}
```

- [ ] **Step 2: logout and me**

```ts
// src/app/api/client-auth/logout/route.ts
import { NextResponse } from "next/server";
import { SESSION_COOKIE, cookieOptions } from "@/lib/client-accounts";

export async function POST() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, "", { ...cookieOptions(), maxAge: 0 });
  return res;
}
```

```ts
// src/app/api/client-auth/me/route.ts
import { NextRequest, NextResponse } from "next/server";
import { currentSessionEmail, nextFor, SESSION_COOKIE } from "@/lib/client-accounts";

export const dynamic = "force-dynamic";

// GET /api/client-auth/me — where a signed-in client should go (401 when not signed in).
export async function GET(request: NextRequest) {
  const email = await currentSessionEmail(request.cookies.get(SESSION_COOKIE)?.value);
  const next = email ? await nextFor(email) : null;
  return next ? NextResponse.json({ next }) : NextResponse.json({ error: "Not signed in" }, { status: 401 });
}
```

- [ ] **Step 3: request-link**

```ts
// src/app/api/client-auth/request-link/route.ts
import { NextRequest, NextResponse } from "next/server";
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
  try {
    if ((await businessesFor(email)).length) {
      const token = await issueToken(email, purpose);
      const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
      const url = `${origin}/reset-password?t=${encodeURIComponent(token)}`;
      const sent = await sendMail({ to: email, ...clientPasswordLinkEmail({ purpose, url }) });
      // Local testing only: email can't send without Zoho credentials.
      if (!sent && process.env.NODE_ENV !== "production") console.log(`[dev] password link for ${email}: ${url}`);
    }
  } catch (e) {
    console.error("request-link:", e instanceof Error ? e.message : e);
  }
  return NextResponse.json(SAME);
}
```

- [ ] **Step 4: reset**

```ts
// src/app/api/client-auth/reset/route.ts
import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/ratelimit";
import { validatePassword } from "@/lib/client-auth";
import { consumeToken, setPassword, nextFor, sessionSecret, sessionValue, SESSION_COOKIE, cookieOptions } from "@/lib/client-accounts";

// POST /api/client-auth/reset — one-time link + new password; signs the client in.
export async function POST(request: NextRequest) {
  const limited = rateLimit(request, { limit: 10, windowMs: 10 * 60_000 });
  if (limited) return limited;
  if (!sessionSecret()) return NextResponse.json({ error: "Sign-in isn't available right now." }, { status: 503 });
  const body = await request.json().catch(() => null);
  const pw = validatePassword(body?.password);
  if (!pw.ok) return NextResponse.json({ error: pw.error }, { status: 400 });
  const t = await consumeToken(typeof body?.token === "string" ? body.token : "");
  if (!t) return NextResponse.json({ error: "This link has expired. Request a new one." }, { status: 400 });
  const v = await setPassword(t.email, pw.value);
  const next = (await nextFor(t.email)) || "/sign-in";
  const res = NextResponse.json({ next });
  res.cookies.set(SESSION_COOKIE, sessionValue(t.email, v), cookieOptions());
  return res;
}
```

  Note: validate the password **before** consuming the token, so a too-short password doesn't burn the link.

- [ ] **Step 5: Verify** with `npx tsc --noEmit -p . && npx eslint src/app/api/client-auth && npm test 2>&1 | grep -E "^ℹ (pass|fail)"`.
- [ ] **Step 6: Commit** `src/app/api/client-auth` with the message "Client auth routes: login, logout, me, request link, reset".

---

### Task 5: Password at sign-up

**Files:** modify `src/app/api/onboarding/route.ts` and `src/components/ui/OnboardingForm.tsx`

- [ ] **Step 1: Route.**
  - Add `import { validatePassword } from "@/lib/client-auth";` and `import { getAccount, setPassword, sessionSecret, sessionValue, SESSION_COOKIE, cookieOptions } from "@/lib/client-accounts";`.
  - Right after `const d = v.data;`, add:

```ts
  // Optional (older cached forms send none). Never changes an existing account's password.
  const rawPw = (raw as Record<string, unknown> | null)?.password;
  const pw = typeof rawPw === "string" && rawPw.length ? validatePassword(rawPw) : null;
  if (pw && !pw.ok) return NextResponse.json({ error: `Password: ${pw.error}` }, { status: 400 });
```

  - Replace the final `return NextResponse.json({ portalUrl: link, stage, ...(checkoutUrl ? { checkoutUrl } : {}) });` with:

```ts
  const res = NextResponse.json({ portalUrl: link, stage, ...(checkoutUrl ? { checkoutUrl } : {}) });
  if (pw?.ok && sessionSecret()) {
    try {
      const email = d.email.trim().toLowerCase();
      const existing = await getAccount(email);
      if (!existing?.password_hash) res.cookies.set(SESSION_COOKIE, sessionValue(email, await setPassword(email, pw.value)), cookieOptions());
    } catch (e) {
      console.error("onboarding: couldn't save password:", e instanceof Error ? e.message : e);
    }
  }
  return res;
```

- [ ] **Step 2: Form.**
  - Add the state `const [pwd, setPwd] = useState("");` and `const [showPwd, setShowPwd] = useState(false);`.
  - In `check(3)`, before the terms check, add: `if (s === 3 && pwd.length < 8) return "Create a password with at least 8 characters.";`.
  - Add `password: pwd,` to the POST body.
  - In the step-3 markup, before the service-terms box, add:

```tsx
          <div>
            <label htmlFor="ob-password" className="block text-sm font-medium text-text-secondary mb-2">Create a password (to sign in on jontri.com)</label>
            <div className="relative">
              <input id="ob-password" type={showPwd ? "text" : "password"} autoComplete="new-password" minLength={8} value={pwd} onChange={(e) => setPwd(e.target.value)} className={`${inputCls} pr-16`} placeholder="At least 8 characters" />
              <button type="button" onClick={() => setShowPwd((s) => !s)} className={`absolute right-3 top-1/2 -translate-y-1/2 font-mono text-xs text-text-muted hover:text-text-primary transition-colors cursor-pointer rounded ${focusRing}`} aria-label={showPwd ? "Hide password" : "Show password"}>
                {showPwd ? "HIDE" : "SHOW"}
              </button>
            </div>
          </div>
```

  - Check `focusRing` and `inputCls` exist in this file (`grep -n "const focusRing\|inputCls" src/components/ui/OnboardingForm.tsx`). Import or define them as the file does.
  - In the `done` screen text, change "We just emailed your private portal link." to "You're signed in. We also emailed your private portal link."
- [ ] **Step 3: Verify** with `npx tsc --noEmit -p . && npx eslint src/app/api/onboarding src/components/ui/OnboardingForm.tsx && npm test 2>&1 | grep -E "^ℹ (pass|fail)"`.
- [ ] **Step 4: Commit** with the message "Sign-up creates the client's password and signs them in".

---

### Task 6: Pages

**Files:**
- Modify: `src/app/sign-in/page.tsx`, `src/app/p/[token]/page.tsx`, `src/app/p/[token]/PortalView.tsx`
- Create: `src/app/portal/page.tsx`, `src/app/portal/SignOutButton.tsx`, `src/app/reset-password/page.tsx`

- [ ] **Step 1: Invoke `ui-ux-pro-max`.** Reuse `panelCls`, `primaryBtn`, `inputCls`, `Kicker` and `PageGlow` exactly as `/sign-in` does.

- [ ] **Step 2: `/sign-in` client modes.** Edit `src/app/sign-in/page.tsx`:
  - `type Mode = "client" | "link" | "sent" | "owner";`, plus the state `const [linkPurpose, setLinkPurpose] = useState<"set" | "reset">("reset");`.
  - In the mount `useEffect`: after the `?owner` check, if not owner, `fetch("/api/client-auth/me").then((r) => (r.ok ? r.json() : null)).then((d) => d?.next && router.replace(d.next)).catch(() => {});`.
  - Rename the current `handleClientSubmit` (which posts to `/api/portal-login`) to `handleLinkSubmit`. It now posts to `/api/client-auth/request-link` with `{ email, purpose: linkPurpose }` and sets mode `"sent"` on `res.ok`. Keep its existing 429 and error handling.
  - Add a new `handleClientSubmit`. It posts `{ email, password }` to `/api/client-auth/login`. If `res.ok`, it goes to `router.push(data.next)`. Otherwise it shows `data.error` (429 gives the lock message, 401 the fixed message), or "Something went wrong. Please try again."
  - Subtitle per mode:
    - owner: unchanged
    - client: "Sign in to see your services, progress and billing."
    - link: `linkPurpose === "set" ? "Enter the email you signed up with and we'll send a link to set your password." : "Enter your email and we'll send a link to reset your password."`
  - The **client form** is the email field, the same password field markup as the owner form (reuse it; it already has `autoComplete="current-password"`), the error line, the "Sign in →" button, and then:

```tsx
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <button type="button" onClick={() => { setLinkPurpose("reset"); switchMode("link"); }} className={linkBtn}>Forgot password?</button>
                <button type="button" onClick={() => { setLinkPurpose("set"); switchMode("link"); }} className={linkBtn}>First time here? Set your password</button>
              </div>
```

  - The **link form** (mode `"link"`) is the email field, the error line, a "Send me the link →" button (it reads "Sending…" while loading), and a back button that returns to mode `"client"` (reuse the `LuArrowLeft` back-button markup).
  - In the **sent** panel, change the text to "If {email} belongs to a Jontri client, a link is on its way. It works once and expires in 1 hour; check spam if you don't see it." Its back button goes to mode `"client"` with the label "Back to sign in".
  - Extract the password input markup into a `passwordField` const, used by both the owner and client forms, to avoid duplicating it.

- [ ] **Step 3: `/portal` chooser**

```tsx
// src/app/portal/page.tsx
import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SiteNav } from "@/components/site/SiteNav";
import { SiteFooter } from "@/components/site/SiteFooter";
import { PageGlow, Kicker, panelCls } from "@/components/site/ui";
import { currentSessionEmail, businessesFor, SESSION_COOKIE } from "@/lib/client-accounts";
import { SignOutButton } from "./SignOutButton";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your Jontri account", robots: { index: false, follow: false } };

export default async function PortalHome() {
  const email = await currentSessionEmail((await cookies()).get(SESSION_COOKIE)?.value);
  if (!email) redirect("/sign-in");
  const list = await businessesFor(email);
  if (list.length === 1) redirect(`/p/${list[0].portal_token}`);
  return (
    <>
      <SiteNav minimal />
      <main className="relative min-h-[calc(100vh-68px)] overflow-hidden bg-bg-primary flex items-center justify-center px-4 py-16">
        <PageGlow />
        <div className="relative w-full max-w-md">
          <div className="text-center mb-8">
            <Kicker>Client portal</Kicker>
            <h1 className="mt-4 text-4xl font-extrabold tracking-[-0.04em] leading-none text-text-primary">Choose a business</h1>
            <p className="text-text-secondary mt-4">Signed in as {email}</p>
          </div>
          <ul className={`${panelCls} p-3 space-y-1`}>
            {list.length === 0 && <li className="p-4 text-sm text-text-secondary">No businesses are linked to this email yet. Reply to any Jontri email and we&apos;ll sort it out.</li>}
            {list.map((b) => (
              <li key={b.portal_token}>
                <Link href={`/p/${b.portal_token}`} className="flex items-center justify-between rounded-xl px-4 py-3.5 text-text-primary hover:bg-white/[.05] active:bg-white/[.08] transition-colors focus-visible:outline-2 focus-visible:outline-accent">
                  <span className="font-semibold">{b.name}</span>
                  <span aria-hidden className="text-accent">→</span>
                </Link>
              </li>
            ))}
          </ul>
          <div className="mt-6 flex justify-center"><SignOutButton /></div>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
```

```tsx
// src/app/portal/SignOutButton.tsx
"use client";

export function SignOutButton({ className = "" }: { className?: string }) {
  async function signOut() {
    await fetch("/api/client-auth/logout", { method: "POST" }).catch(() => null);
    window.location.assign("/sign-in");
  }
  return (
    <button type="button" onClick={signOut} className={`min-h-11 px-3 text-sm text-text-secondary hover:text-accent active:text-accent-dark transition-colors cursor-pointer rounded focus-visible:outline-2 focus-visible:outline-accent ${className}`}>
      Sign out
    </button>
  );
}
```

- [ ] **Step 4: `/reset-password`**

```tsx
// src/app/reset-password/page.tsx
"use client";

import { useState, type FormEvent } from "react";
import { SiteNav } from "@/components/site/SiteNav";
import { SiteFooter } from "@/components/site/SiteFooter";
import { PageGlow, Kicker, primaryBtn, inputCls, panelCls } from "@/components/site/ui";

export default function ResetPasswordPage() {
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (pw.length < 8) return setError("Use at least 8 characters.");
    if (pw !== pw2) return setError("The two passwords don't match.");
    const token = new URLSearchParams(window.location.search).get("t") || "";
    setLoading(true);
    try {
      const res = await fetch("/api/client-auth/reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, password: pw }) });
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.next === "string") window.location.assign(data.next);
      else setError(data.error || "Something went wrong. Please try again.");
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <SiteNav />
      <main className="relative min-h-[calc(100vh-68px)] overflow-hidden bg-bg-primary flex items-center justify-center px-4 py-16">
        <PageGlow />
        <div className="relative w-full max-w-md">
          <div className="text-center mb-8">
            <Kicker>Client portal</Kicker>
            <h1 className="mt-4 text-4xl sm:text-5xl font-extrabold tracking-[-0.04em] leading-none text-text-primary">Choose a password</h1>
            <p className="text-text-secondary mt-4">You&apos;ll use it with your email to sign in on jontri.com.</p>
          </div>
          <form onSubmit={submit} className={`${panelCls} p-7 space-y-5`}>
            <div>
              <label htmlFor="pw" className="block text-sm font-medium text-text-secondary mb-2">New password</label>
              <input id="pw" type="password" autoComplete="new-password" required minLength={8} value={pw} onChange={(e) => setPw(e.target.value)} className={inputCls} placeholder="At least 8 characters" />
            </div>
            <div>
              <label htmlFor="pw2" className="block text-sm font-medium text-text-secondary mb-2">Type it again</label>
              <input id="pw2" type="password" autoComplete="new-password" required minLength={8} value={pw2} onChange={(e) => setPw2(e.target.value)} className={inputCls} />
            </div>
            {error && <p className="text-sm text-[#FF9B8A]" role="alert">{error}</p>}
            <button type="submit" disabled={loading} className={`${primaryBtn} w-full`}>{loading ? "Saving…" : "Save and sign in →"}</button>
          </form>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
```

  Add `export const metadata` with `robots` noindex by moving the page body into a `ResetPasswordForm` client component, with the server `page.tsx` exporting the metadata. If that's more than needed, leave it and ledger it. The page shows nothing private, so this is acceptable.

- [ ] **Step 5: Sign out in the portal.**
  - In `src/app/p/[token]/page.tsx`:
    - Add `contact_email` to the select.
    - Import `cookies` from `next/headers` and `currentSessionEmail`, `SESSION_COOKIE` from `@/lib/client-accounts`.
    - Compute `const sessionEmail = await currentSessionEmail((await cookies()).get(SESSION_COOKIE)?.value);` and `const signedIn = Boolean(sessionEmail && client.contact_email && sessionEmail === String(client.contact_email).trim().toLowerCase());`.
    - Pass `signedIn={signedIn}`.
  - In `PortalView.tsx`:
    - Add `signedIn: boolean` to `Props`.
    - Import `SignOutButton` from `@/app/portal/SignOutButton`.
    - In the header, after the industry line: `{p.signedIn && <div className="mt-3"><SignOutButton className="-ml-3" /></div>}`.

- [ ] **Step 6: Verify** with `npx tsc --noEmit -p . && npx eslint src/app/sign-in src/app/portal src/app/reset-password "src/app/p/[token]" && npm test 2>&1 | grep -E "^ℹ (pass|fail)"`.
- [ ] **Step 7: Commit** with the message "Client sign-in pages: password login, set/forgot links, business chooser, sign out".

---

### Task 7: End-to-end, cleanup, build

- [ ] **Step 1:** Start dev on 3100. The test client `jontri-voice-test`'s `contact_email` is found with SQL (`select contact_email from clients where slug='jontri-voice-test'`). Call it `$E`. Never print it to the user; use it only in commands.
- [ ] **Step 2: Flow, with curl and a cookie jar in `$SCRATCH`:**
  - `POST /api/client-auth/request-link {email:$E, purpose:"set"}` returns the fixed message. Take the URL from the dev log line `[dev] password link`.
  - `POST /api/client-auth/request-link {email:"nobody@example.com"}` returns the identical message, and no token row is created (check with SQL count).
  - `POST /api/client-auth/reset {token, password:"short"}` returns 400 without burning the link. Then `{token, password:"Test-pass-123"}` returns 200 with `next` `/p/…`, and the cookie is set.
  - Reusing the same token returns 400 "expired".
  - `GET /api/client-auth/me` with the cookie returns `{next}`. Without it, 401.
  - `POST /login` with the wrong password ×5: the first 4 return 401 with the fixed message, and the 5th returns 401 and locks. The 6th, even with the right password, returns 429.
  - Run SQL `update client_accounts set locked_until=null, failed_count=0 where email=$E`. **This is an update, not a delete.**
  - Correct login returns 200. Then:
    - Request a reset link and reset to a new password.
    - The **old cookie** now gets 401 from `/me` (session version bumped).
  - Unknown email login returns 401 with the same body.
- [ ] **Step 3: Screenshots, two rounds, at 1280 and 375 wide:**
  - `/sign-in` (client)
  - the link mode
  - `/reset-password?t=x`
  - the portal with a signed-in cookie (shows Sign out)

  Also open `/sign-in` with the cookie and confirm it redirects to the portal.
- [ ] **Step 4: Cleanup.** Ask the owner to approve deleting the test rows: `delete from login_tokens where email=$E; delete from client_accounts where email=$E;`. If they decline, leave the rows and say so; they're harmless.
- [ ] **Step 5:** Stop dev. Run `npm test`, `npx eslint src` and `npx next build`. The build should list `/portal`, `/reset-password` and `/api/client-auth/*`.
- [ ] **Step 6: Handoff:**
  - `CLIENT_SESSION_SECRET` is optional, since `JWT_SECRET` already exists in Vercel. Offer to add a dedicated one through the Vercel CLI.
  - Existing clients use "First time here? Set your password".
