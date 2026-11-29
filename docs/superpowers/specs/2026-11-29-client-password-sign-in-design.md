# Client sign-in with email and password

**Status:** approved in conversation on 2026-11-29: email + password (Part 1, experience) and Part 2 (technical). Database migrations are applied by Claude through the Supabase connection, with the owner informed of what each one does.

## Why

Today a client reaches their portal only through a private link that's emailed to them. The current "Client login" page just re-emails that link. Clients expect to sign in on jontri.com with an email and a password and land in their account, without digging through email.

## What changes for people

### Signing in
- `/sign-in` (Client login) becomes **Email + Password + Sign in**, with links for "Forgot password?" and "First time here? Set your password". The owner sign-in mode (`?owner`) is unchanged.
- **On success:**
  - The browser gets a client session that lasts **90 days**.
  - With one business on that email, the client goes straight to its portal (`/p/{token}`).
  - With more than one, they go to `/portal`, a short "Choose a business" list.
- **Already signed in:**
  - Opening `/sign-in` (client mode) or clicking "Client login" goes straight to the portal or the chooser.
  - `/portal` is the signed-in landing page. Without a session it redirects to `/sign-in`.
- **Sign out:** the portal header gets **Sign out** whenever a client session exists. It clears the session and returns to `/sign-in`.
- **Wrong email or password:** always the same message, "That email and password don't match.", with the same response time. It never says whether the email exists.
- **Lockout:** after 5 failed attempts for an email within 15 minutes, sign-in for that email is refused for 15 minutes with "Too many tries. Wait 15 minutes or reset your password." There's also a per-visitor rate limit (10 per 10 minutes).

### Getting a password
- **New clients:** the sign-up form (`OnboardingForm`, final step) adds **Create a password** (at least 8 characters, with show/hide). It's saved when the client is created.
  - If that email already has an account (a returning client signing up a second business), the existing password is kept and the new password field is ignored. This keeps the attacker-controlled side from changing someone's password.
  - The welcome email mentions they can sign in on jontri.com.
- **Existing clients with no password, or anyone who forgot it:** "Set your password" and "Forgot password?" both lead to an email field. Submitting always shows "If that email belongs to a Jontri client, we've sent a link". If it does, they get an email with a one-time link (`/reset-password?t=…`) that's valid for **1 hour**.
  - On that page they choose a password (at least 8 characters, entered twice). Then they're signed in and sent on as above.
- **Changing or resetting the password** signs out every other device.

### Unchanged
- The private `/p/{token}` portal links keep working without a password, so every past email still works.
- Owner login, middleware and dashboard are unchanged.

## Technical design

### Data (migration `20261129_client_accounts.sql`, applied via Supabase)

**`client_accounts`:**
- `email text primary key` (lowercased)
- `password_hash text` (null until set)
- `session_version int not null default 1`
- `failed_count int not null default 0`
- `locked_until timestamptz`
- `password_set_at timestamptz`
- `created_at timestamptz default now()`
- `updated_at timestamptz default now()`

**`login_tokens`:**
- `token_hash text primary key` (sha256 of the random token)
- `email text not null`
- `purpose text check (purpose in ('set','reset'))`
- `expires_at timestamptz not null`
- `used_at timestamptz`
- `created_at timestamptz default now()`
- index on `email`

**Both tables:** RLS on, no policies (service role only).

**Businesses** are linked by the existing `clients.contact_email`, case-insensitive (`ilikeExact`, as `portal-login` does today). No new link table.

### Pure module `src/lib/client-auth.ts` (node:crypto only, tested)
- `hashPassword(pw)`:
  - Format: `scrypt$N$r$p$salt$hash` (N=16384, r=8, p=1, 16-byte salt, 64-byte key).
  - The work happens synchronously inside, using `scryptSync`, but the function is exposed as async so it can't block other requests in a surprising way.
- `verifyPassword(pw, stored)`: compares with `timingSafeEqual`. Returns false for a malformed or missing value.
- `DUMMY_HASH`: a constant used to verify against when the email is unknown, so timing is the same either way.
- `validatePassword(pw)`: returns `{ ok } | { error }`. At least 8 and at most 200 characters.
- Session cookie:
  - `signSession({ email, v, exp }, secret)` and `readSession(cookie, secret, nowMs)`
  - Format: base64url JSON plus an HMAC-SHA256, compared timing-safely.
  - The cookie is named `jontri_client`.
- `newLoginToken(randomBytes)` returns `{ token, tokenHash }`. `hashToken(token)` returns sha256 hex.
- `lockoutState(row, nowMs)` returns `{ locked: boolean }`.
- `afterFailure(row, nowMs)` returns `{ failed_count, locked_until }`: reaching 5 failures within the window locks for 15 minutes.
- `afterSuccess()` resets both.

### Server
- **Session secret:** `CLIENT_SESSION_SECRET`, falling back to `JWT_SECRET`. If neither is set, sign-in returns 503.
- **Cookie:** `httpOnly`, `secure` in production, `sameSite: "lax"`, `path: "/"`, `maxAge` 90 days.
- **`src/lib/client-accounts.ts` (I/O):**
  - `getAccount(email)`
  - `ensureAccount(email)`
  - `setPassword(email, pw)`: hashes, sets `password_set_at`, bumps `session_version`, resets failures.
  - `recordFailure` / `recordSuccess`
  - `businessesFor(email)`: name and portal_token from clients by `contact_email`.
  - `currentSession(request)`: reads the cookie and checks `session_version` against the database.
  - `issueToken(email, purpose)`
  - `consumeToken(token)`: a single-use atomic update `used_at = now()` where it's unused and not expired, returning the email.

### Routes
- **`POST /api/client-auth/login`** with `{ email, password }`:
  - Rate limited at 10 per 10 minutes per visitor.
  - Normalizes the email. A locked account gets 429.
  - Verifies the password, against `DUMMY_HASH` when there's no account or no password.
  - On failure: `recordFailure` when an account exists, then 401 with the fixed message.
  - On success: `recordSuccess`, sets the cookie, returns `{ next }` (the portal URL if they have one business, otherwise `/portal`).
  - If the email has an account but no businesses: 401 with the same message.
- **`POST /api/client-auth/logout`:** clears the cookie and returns 200.
- **`POST /api/client-auth/request-link`** with `{ email, purpose: "set" | "reset" }`:
  - Rate limited at 5 per 10 minutes.
  - Always returns 200 with the same body.
  - Only when the email has at least one business does it `ensureAccount`, `issueToken` (any earlier unused tokens for that email are expired), and send `clientPasswordLinkEmail`.
- **`POST /api/client-auth/reset`** with `{ token, password }`:
  - Rate limited.
  - `validatePassword`, then `consumeToken`. An invalid or used token gets 400: "This link has expired. Request a new one."
  - Then `setPassword`, sets the cookie, returns `{ next }`.
- **`POST /api/onboarding`:**
  - Accepts an optional `password`, validated when present. A missing password is allowed, so older cached forms still work.
  - After the client is created, if there's a password and no account exists (or the account has no password set), it calls `setPassword` and sets the session cookie in the response, so a new client is signed in right away.

### Pages
- **`/sign-in` (client mode):**
  - The password form, plus a "link request" sub-mode (email only) for set and forgot.
  - On mount it asks `GET /api/client-auth/me` (returns `{ next } | 401`). If signed in, it redirects to `next`.
- **`/portal`:** a server page. Reads the session, shows the business chooser, or redirects to `/sign-in`.
- **`/reset-password`:** a client page. Two password fields, then `POST /api/client-auth/reset`.
- **The portal page (`/p/[token]`)** passes `signedIn` (a valid session whose email owns this client) to `PortalView`, which shows **Sign out** in its header.

### Emails (`lifecycle-emails.ts`, tested)
- `clientPasswordLinkEmail({ purpose, url })`:
  - Subject: "Set your Jontri password" or "Reset your Jontri password".
  - Body says the link works once and expires in 1 hour.
  - The URL is escaped.
- `clientWelcomeEmail` gains a sign-in line: "You can also sign in any time at jontri.com → Client login."

## Security
- **Passwords** are stored only as scrypt hashes with a per-user salt. They never appear in logs or responses.
- **Fixed responses:** login failure, unknown email and no password all give the same message with equalized work (the dummy verify). Link requests always return the same response.
- **Reset tokens** are 32 random bytes. Only the sha256 is stored. They're single use, last 1 hour, and are emailed only to the address on file.
- **The session cookie** is HMAC-signed, `httpOnly`, `secure` and `sameSite=lax`. It's invalidated on password change by `session_version`.
- **Lockout is per email in the database,** so it holds across serverless instances. There's also the per-visitor rate limit.
- **Signing up with an existing client's email** never changes that account's password.
- **No new public data:** `/portal` lists only businesses whose `contact_email` matches the signed-in email.

## Testing
- **Unit tests (`client-auth.ts`):**
  - Hashing round-trips. A wrong password fails. Each hash gets its own salt. A malformed stored value fails.
  - `validatePassword` bounds.
  - Session sign and read round-trips. A tampered, expired or wrong-secret cookie is rejected.
  - Token hash.
  - Lockout: the 5th failure locks, the lock ends after 15 minutes, a success resets.
- **Email tests:** subject per purpose, URL escaped, "1 hour" present.
- **Local end-to-end on the test client** (`contact_email` of jontri-voice-test):
  - request a set link, using the link printed in dev logs only when email can't send (dev-only fallback)
  - set a password
  - sign in
  - check the cookie, then sign out
  - wrong password ×5 → locked
  - reset
  - clean up the test account and token rows afterwards, with the owner's approval for the deletes
- **Screenshots** of sign-in, link request, reset and chooser at 1280 and 375 wide, two rounds.

## Not in this build
- Social sign-in (Google)
- Two-factor
- Email change
- Account deletion
- Admin password management in the dashboard
