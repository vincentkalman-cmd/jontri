# Auto-start Setup and Owner Review Queue Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- A client's first payment starts setup of their auto services automatically.
- Every result is a draft that only the owner sees, in a new dashboard Review tab.
- The owner can Approve & send, Request changes (the AI rebuilds using the note), or Rebuild.
- The portal shows a service only after approval. After the voice agent is approved, the client chooses how calls reach it, and they can add a missing website.

**Architecture:**
- **`src/lib/review.ts`** (pure, tested) holds every rule:
  - review state and visibility
  - auto-start and stuck-setup checks
  - draft cards
  - stage after approval
  - instruction notes
  - draft stamping
  - parsing a revised list
- **`src/lib/client-setup.ts`** is extracted from the `setup-all` route. Set up all, the webhook, the cron, the website box and Request changes all call it.
- **`buildServiceViews`** is the single gate for what the client sees.
- **New routes:**
  - `/api/review` and `/api/review/[slug]/[service]` (admin)
  - `/api/portal/[token]/website` and `/api/portal/[token]/phone-choice` (public, by token)

**Tech Stack:** Next.js 16 App Router (`after()` from `next/server`), React 19, Tailwind v4 tokens, Supabase service role, Anthropic SDK (`claude-sonnet-5-5`), Vapi (`@vapi-ai/web` already installed), Node test runner.

**Spec:** `docs/superpowers/specs/2026-11-29-auto-setup-review-queue-design.md`

## Global Constraints

- **Review services** (auto, gated): exactly `chatbot`, `voice-agent`, `seo-audit`, `ai-seo`. This mirrors `AUTO_SERVICES` in `provision.ts`; `review.ts` keeps its own copy because it must stay import-free.
- **`services[key].review`** is `"draft" | "approved" | "changes"`. A missing value means approved (legacy). It also gains `built_at` and `reviewed_at` (ISO strings).
- **Auto-start** happens only when: there's at least one review service, all of them have status `pending`, and the stage is `signed_up`, `kickoff` or `proposal`. The stage then moves to `building` (`stageAfterSetupAll` now also moves `proposal` to `building`).
- **Instructions** go in `config[service].ownerInstructions`. Each note is at most 1,000 characters; the total is capped at 4,000, dropping the oldest notes first; notes are separated by a blank line.
- **Revise pass:** `claude-sonnet-5-5`, `maxRetries: 0`, 45-second timeout, at most 8 items. Scores never change. If it fails, the original list is kept.
- **Phone choice** is `"keep" | "new"`. It's allowed only when the voice agent is visible and there's no `phoneNumber` yet. Either choice emails the owner. Nothing is ever bought automatically.
- **Stuck auto-setup recovery** happens in the daily cron: billing `paid`, `paid_at` more than 15 minutes ago, and `shouldAutoStart` is still true.
- **Repo rules** (as in earlier builds):
  - Tested modules import only `node:*` or types. Tests import siblings with `.ts`. Run tests with `npm test`.
  - No `transition-all` and no default Tailwind blue or indigo. Invoke `ui-ux-pro-max` before UI tasks (Tasks 6 and 7). Do two screenshot rounds.
  - Port 3100. Never run `next build` while the dev server is running.
  - Stage files by path (never `prospector/`, logs, CSVs or `.env*`). Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
  - Push only when the user says "push". `$SCRATCH` is the session scratchpad.

## Review Focus

1. **Draft results leaking to the client.** This covers the portal views, the "Try it yourself" chatbot bubble (today it loads whenever `services.chatbot` exists), and the voice phone number shown under Try it. Expected: nothing about a draft is visible. Pinned by the portal-view tests in Task 3, plus `hasChatbot` keyed on `embedCode` in Task 6.
2. **A renewal, redelivery or duplicate checkout starting a second build.** Expected: no rebuild. Pinned by `shouldAutoStart` tests (Task 1), and `startSetup` returned only on the "apply" path (Task 4).
3. **Approving a draft that is being rebuilt** (two tabs, or a stale card). Expected: 409. Pinned in Task 5 by the route checking `reviewState === "draft"`, verified manually.
4. **Existing live clients** (no `review` field). Expected: unchanged portal and no Review cards. Pinned by the legacy tests in Tasks 1 and 3.
5. **Request changes on a report when the revise call fails.** Expected: the original list is kept and the detail says the note couldn't be applied. Pinned by `parseRevisedFixes` / `parseRevisedStrings` returning null on bad output (Task 1), with the fallback in Task 2.

---

### Task 1: Review rules (`src/lib/review.ts`)

**Files:**
- Create: `src/lib/review.ts`, `src/lib/review.test.ts`
- Modify: `src/lib/lifecycle.ts` (`stageAfterSetupAll` also moves `proposal`), `src/lib/lifecycle.test.ts`

**Interfaces:**
- Produces:
  - `REVIEW_SERVICES`, `type ReviewState`, `type Svc = { status?: string; detail?: string; review?: string; built_at?: string; reviewed_at?: string; updated_at?: string }`
  - `reviewState(svc: Svc | undefined): ReviewState`
  - `isVisibleToClient(svc): boolean`
  - `shouldAutoStart(services: Record<string, Svc>, stage: string): boolean`
  - `stuckAutoStarts(clients: { slug: string; stage: string; billing_status: string | null; paid_at: string | null; services: Record<string, Svc> }[], nowMs: number): string[]`
  - `type DraftCard = { slug: string; business: string; service: string; label: string; kind: "review" | "waiting" | "failed" | "rebuilding"; builtAt: string; detail: string }`
  - `draftCards(clients: { slug: string; name: string; services: Record<string, Svc> }[]): DraftCard[]`
  - `stageAfterApproval(services: Record<string, Svc>, stage: string): string`
  - `appendInstruction(existing: unknown, note: unknown): { ok: true; value: string } | { ok: false; error: string }`
  - `missingWebsiteServices(services: Record<string, Svc>): string[]`
  - `stampDrafts(services: Record<string, Svc>, built: string[], now: string): Record<string, Svc>`
  - `parseRevisedFixes(text: string): { label: string; fix: string }[] | null`
  - `parseRevisedStrings(text: string): string[] | null`
  - `serviceLabel(key: string): string`

- [ ] **Step 1: Write the failing tests** in `src/lib/review.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  REVIEW_SERVICES, reviewState, isVisibleToClient, shouldAutoStart, stuckAutoStarts, draftCards, stageAfterApproval,
  appendInstruction, missingWebsiteServices, stampDrafts, parseRevisedFixes, parseRevisedStrings, serviceLabel,
} from "./review.ts";

test("review services are the four auto services", () => {
  assert.deepEqual([...REVIEW_SERVICES], ["chatbot", "voice-agent", "seo-audit", "ai-seo"]);
});

test("missing review field means approved (existing clients unchanged)", () => {
  assert.equal(reviewState({ status: "active" }), "approved");
  assert.equal(reviewState(undefined), "approved");
  assert.equal(reviewState({ status: "active", review: "draft" }), "draft");
  assert.equal(reviewState({ status: "active", review: "changes" }), "changes");
  assert.equal(reviewState({ status: "active", review: "weird" }), "draft");
});

test("only approved services are visible to the client", () => {
  assert.equal(isVisibleToClient({ status: "active" }), true);
  assert.equal(isVisibleToClient({ status: "active", review: "approved" }), true);
  assert.equal(isVisibleToClient({ status: "active", review: "draft" }), false);
  assert.equal(isVisibleToClient({ status: "active", review: "changes" }), false);
});

const pending = (keys: string[]) => Object.fromEntries(keys.map((k) => [k, { status: "pending" }]));

test("auto-start: all review services pending and an early stage", () => {
  assert.equal(shouldAutoStart(pending(["chatbot", "voice-agent", "prospector"]), "kickoff"), true);
  assert.equal(shouldAutoStart(pending(["chatbot"]), "signed_up"), true);
  assert.equal(shouldAutoStart(pending(["seo-audit"]), "proposal"), true);
});

test("auto-start: never after a build, in a later stage, or with no review services", () => {
  assert.equal(shouldAutoStart({ chatbot: { status: "active", review: "draft" }, "voice-agent": { status: "pending" } }, "kickoff"), false);
  assert.equal(shouldAutoStart(pending(["chatbot"]), "building"), false);
  assert.equal(shouldAutoStart(pending(["chatbot"]), "live"), false);
  assert.equal(shouldAutoStart(pending(["prospector", "reporting"]), "kickoff"), false);
  assert.equal(shouldAutoStart({}, "kickoff"), false);
});

test("stuck auto-starts: paid over 15 minutes ago and still all pending", () => {
  const now = Date.parse("2026-12-01T12:00:00Z");
  const base = { stage: "kickoff", billing_status: "paid", services: pending(["chatbot"]) };
  assert.deepEqual(
    stuckAutoStarts(
      [
        { ...base, slug: "old", paid_at: "2026-12-01T11:00:00Z" },
        { ...base, slug: "fresh", paid_at: "2026-12-01T11:50:00Z" },
        { ...base, slug: "unpaid", billing_status: "unpaid", paid_at: null },
        { ...base, slug: "built", paid_at: "2026-12-01T10:00:00Z", services: { chatbot: { status: "active", review: "draft" } } },
      ],
      now,
    ),
    ["old"],
  );
});

test("draft cards: drafts, waiting, failed and rebuilding; oldest first; approved and legacy left out", () => {
  const cards = draftCards([
    {
      slug: "a", name: "Acme",
      services: {
        chatbot: { status: "active", review: "draft", built_at: "2026-12-01T10:00:00Z", detail: "ok" },
        "seo-audit": { status: "needs_setup", review: "draft", built_at: "2026-12-01T09:00:00Z", detail: "Add the client's website URL" },
        "ai-seo": { status: "error", review: "draft", built_at: "2026-12-01T11:00:00Z", detail: "boom" },
        "voice-agent": { status: "active", review: "approved", built_at: "2026-12-01T08:00:00Z" },
        prospector: { status: "manual" },
      },
    },
    { slug: "b", name: "Bolt", services: { chatbot: { status: "active" }, "voice-agent": { status: "active", review: "changes", built_at: "2026-12-01T07:00:00Z" } } },
  ]);
  assert.deepEqual(
    cards.map((c) => [c.slug, c.service, c.kind]),
    [["b", "voice-agent", "rebuilding"], ["a", "seo-audit", "waiting"], ["a", "chatbot", "review"], ["a", "ai-seo", "failed"]],
  );
  assert.equal(cards[2].business, "Acme");
  assert.equal(cards[2].label, "AI Chatbot");
});

test("stage moves to review only when every review service is approved during building", () => {
  const all = { chatbot: { status: "active", review: "approved" }, "seo-audit": { status: "active", review: "approved" }, prospector: { status: "manual" } };
  assert.equal(stageAfterApproval(all, "building"), "review");
  assert.equal(stageAfterApproval({ ...all, "seo-audit": { status: "active", review: "draft" } }, "building"), "building");
  assert.equal(stageAfterApproval(all, "live"), "live");
  assert.equal(stageAfterApproval({ prospector: { status: "manual" } }, "building"), "building");
});

test("instructions: append, trim, cap by dropping oldest notes, reject empty or too long", () => {
  assert.deepEqual(appendInstruction(undefined, "  Never quote prices. "), { ok: true, value: "Never quote prices." });
  assert.deepEqual(appendInstruction("A", "B"), { ok: true, value: "A\n\nB" });
  assert.equal(appendInstruction("x", "   ").ok, false);
  assert.equal(appendInstruction("x", 42).ok, false);
  assert.equal(appendInstruction("x", "y".repeat(1001)).ok, false);
  const big = Array.from({ length: 6 }, (_, i) => `${i}`.repeat(900)).join("\n\n");
  const r = appendInstruction(big, "latest");
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.ok(r.value.length <= 4000);
    assert.ok(r.value.endsWith("latest"));
    assert.ok(!r.value.startsWith("0"));
  }
});

test("missing-website services are the review services waiting on a website URL", () => {
  assert.deepEqual(
    missingWebsiteServices({
      "seo-audit": { status: "needs_setup", detail: "Add the client's website URL, then redeploy to run the audit." },
      "ai-seo": { status: "needs_setup", detail: "Add the client's website URL, then redeploy to run the analysis." },
      "voice-agent": { status: "needs_setup", detail: "VAPI_API_KEY isn't set in Vercel yet." },
      prospector: { status: "needs_setup", detail: "website URL" },
    }),
    ["seo-audit", "ai-seo"],
  );
});

test("stampDrafts marks only built review services as fresh drafts", () => {
  const out = stampDrafts(
    { chatbot: { status: "active", review: "approved", reviewed_at: "x" }, prospector: { status: "manual" } },
    ["chatbot", "prospector"],
    "2026-12-01T00:00:00Z",
  );
  assert.deepEqual(out.chatbot, { status: "active", review: "draft", built_at: "2026-12-01T00:00:00Z" });
  assert.deepEqual(out.prospector, { status: "manual" });
});

test("revised lists: JSON arrays only, trimmed, capped at 8, null on junk", () => {
  assert.deepEqual(parseRevisedFixes('Here: [{"label":"Title","fix":"Add a title"}]'), [{ label: "Title", fix: "Add a title" }]);
  assert.equal(parseRevisedFixes("no json"), null);
  assert.equal(parseRevisedFixes('[{"label":1}]'), null);
  assert.equal(parseRevisedFixes(JSON.stringify(Array.from({ length: 12 }, () => ({ label: "a", fix: "b" }))))?.length, 8);
  assert.deepEqual(parseRevisedStrings('["one", " two "]'), ["one", "two"]);
  assert.equal(parseRevisedStrings("[]"), null);
  assert.equal(parseRevisedStrings('{"a":1}'), null);
});

test("service labels", () => {
  assert.equal(serviceLabel("voice-agent"), "AI receptionist");
  assert.equal(serviceLabel("seo-audit"), "SEO audit");
  assert.equal(serviceLabel("ai-seo"), "AI search report");
  assert.equal(serviceLabel("other-thing"), "other thing");
});
```

  In `src/lib/lifecycle.test.ts`, add `assert.equal(stageAfterSetupAll("proposal"), "building");` to the existing `stageAfterSetupAll` test.

- [ ] **Step 2: Run to verify it fails**

Run: `node --test src/lib/review.test.ts src/lib/lifecycle.test.ts`
Expected: FAIL. `review.ts` isn't found, and the proposal assertion fails (`"proposal" !== "building"`).

- [ ] **Step 3: Implement** `src/lib/review.ts`:

```ts
/** Owner review gate for auto-built services. Pure — no imports. */

export const REVIEW_SERVICES = ["chatbot", "voice-agent", "seo-audit", "ai-seo"] as const;
export type ReviewState = "draft" | "approved" | "changes";
export type Svc = { status?: string; detail?: string; review?: string; built_at?: string; reviewed_at?: string; updated_at?: string };

const isReviewService = (k: string) => (REVIEW_SERVICES as readonly string[]).includes(k);
const EARLY_STAGES = ["signed_up", "kickoff", "proposal"];
const LABELS: Record<string, string> = { chatbot: "AI Chatbot", "voice-agent": "AI receptionist", "seo-audit": "SEO audit", "ai-seo": "AI search report" };

export function serviceLabel(key: string): string {
  return LABELS[key] || key.replace(/-/g, " ");
}

export function reviewState(svc: Svc | undefined): ReviewState {
  const r = svc?.review;
  if (r === undefined || r === "approved") return "approved";
  return r === "changes" ? "changes" : "draft";
}

export function isVisibleToClient(svc: Svc | undefined): boolean {
  return reviewState(svc) === "approved";
}

export function shouldAutoStart(services: Record<string, Svc>, stage: string): boolean {
  const keys = Object.keys(services || {}).filter(isReviewService);
  return keys.length > 0 && EARLY_STAGES.includes(stage) && keys.every((k) => services[k]?.status === "pending");
}

export function stuckAutoStarts(
  clients: { slug: string; stage: string; billing_status: string | null; paid_at: string | null; services: Record<string, Svc> }[],
  nowMs: number,
): string[] {
  return clients
    .filter((c) => c.billing_status === "paid" && c.paid_at && nowMs - Date.parse(c.paid_at) > 15 * 60_000 && shouldAutoStart(c.services || {}, c.stage))
    .map((c) => c.slug);
}

export type DraftCard = { slug: string; business: string; service: string; label: string; kind: "review" | "waiting" | "failed" | "rebuilding"; builtAt: string; detail: string };

export function draftCards(clients: { slug: string; name: string; services: Record<string, Svc> }[]): DraftCard[] {
  const cards: DraftCard[] = [];
  for (const c of clients) {
    for (const [key, svc] of Object.entries(c.services || {})) {
      if (!isReviewService(key)) continue;
      const state = reviewState(svc);
      if (state === "approved") continue;
      const kind: DraftCard["kind"] = state === "changes" ? "rebuilding" : svc.status === "needs_setup" ? "waiting" : svc.status === "error" ? "failed" : "review";
      cards.push({ slug: c.slug, business: c.name, service: key, label: serviceLabel(key), kind, builtAt: svc.built_at || svc.updated_at || "", detail: svc.detail || "" });
    }
  }
  return cards.sort((a, b) => a.builtAt.localeCompare(b.builtAt));
}

export function stageAfterApproval(services: Record<string, Svc>, stage: string): string {
  if (stage !== "building") return stage;
  const keys = Object.keys(services || {}).filter(isReviewService);
  return keys.length > 0 && keys.every((k) => reviewState(services[k]) === "approved") ? "review" : stage;
}

const NOTE_MAX = 1000;
const TOTAL_MAX = 4000;

export function appendInstruction(existing: unknown, note: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof note !== "string" || !note.trim()) return { ok: false, error: "Write what you'd like changed." };
  const n = note.trim();
  if (n.length > NOTE_MAX) return { ok: false, error: `Keep the note under ${NOTE_MAX} characters.` };
  const notes = (typeof existing === "string" && existing.trim() ? existing.trim().split(/\n\n+/) : []).concat(n);
  while (notes.length > 1 && notes.join("\n\n").length > TOTAL_MAX) notes.shift();
  return { ok: true, value: notes.join("\n\n").slice(-TOTAL_MAX) };
}

export function missingWebsiteServices(services: Record<string, Svc>): string[] {
  return Object.entries(services || {})
    .filter(([k, s]) => isReviewService(k) && s?.status === "needs_setup" && /website url/i.test(s.detail || ""))
    .map(([k]) => k);
}

export function stampDrafts(services: Record<string, Svc>, built: string[], now: string): Record<string, Svc> {
  const out: Record<string, Svc> = { ...services };
  for (const k of built) {
    if (!isReviewService(k) || !out[k]) continue;
    const { reviewed_at: _drop, ...rest } = out[k];
    void _drop;
    out[k] = { ...rest, review: "draft", built_at: now };
  }
  return out;
}

function firstJsonArray(text: string): unknown[] | null {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start < 0 || end <= start) return null;
  try {
    const v = JSON.parse(text.slice(start, end + 1));
    return Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

export function parseRevisedFixes(text: string): { label: string; fix: string }[] | null {
  const arr = firstJsonArray(text);
  if (!arr || arr.length === 0) return null;
  const out: { label: string; fix: string }[] = [];
  for (const v of arr.slice(0, 8)) {
    const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
    if (typeof o.label !== "string" || typeof o.fix !== "string" || !o.label.trim() || !o.fix.trim()) return null;
    out.push({ label: o.label.trim().slice(0, 120), fix: o.fix.trim().slice(0, 400) });
  }
  return out;
}

export function parseRevisedStrings(text: string): string[] | null {
  const arr = firstJsonArray(text);
  if (!arr || arr.length === 0) return null;
  const out = arr.slice(0, 8).map((v) => (typeof v === "string" ? v.trim().slice(0, 300) : ""));
  return out.every(Boolean) ? out : null;
}
```

  In `src/lib/lifecycle.ts`, change `stageAfterSetupAll` to:

```ts
export function stageAfterSetupAll(stage: Stage): Stage {
  return stage === "signed_up" || stage === "kickoff" || stage === "proposal" ? "building" : stage;
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `node --test src/lib/review.test.ts src/lib/lifecycle.test.ts`
Expected: PASS, all tests.

- [ ] **Step 5: Commit**

```bash
git add src/lib/review.ts src/lib/review.test.ts src/lib/lifecycle.ts src/lib/lifecycle.test.ts
git commit -m "Review rules: visibility, auto-start, draft cards, instructions, revised lists"
```

---

### Task 2: Owner instructions reach the builders

**Files:**
- Modify: `src/lib/vapi.ts` (`VoiceAgentInput.instructions`, `buildVoicePrompt`)
- Modify: `src/lib/provision.ts` (pass instructions to voice; revise pass for SEO / AI search)
- Modify: `src/app/api/chat/route.ts` (instructions in the system prompt)
- Test: add to the existing vapi test if there is one (`grep -l buildVoicePrompt src/lib/*.test.ts`). Otherwise create `src/lib/vapi-prompt.test.ts`.

**Interfaces:**
- Consumes: `parseRevisedFixes`, `parseRevisedStrings` (Task 1).
- Produces:
  - `VoiceAgentInput.instructions?: string`, rendered by `buildVoicePrompt`
  - `reviseList(kind: "fixes" | "strings", items: unknown[], instructions: string): Promise<unknown[] | null>` (in `provision.ts`, not exported)

- [ ] **Step 1: Write the failing test.** `vapi.ts` imports nothing at runtime except constants. Check with `head -10 src/lib/vapi.ts`. If it has app imports, move `buildVoicePrompt` and `VoiceAgentInput` into a new pure `src/lib/voice-prompt.ts`, re-export them from `vapi.ts`, and ledger the move.

```ts
// src/lib/vapi-prompt.test.ts (or the existing vapi test file)
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildVoicePrompt } from "./vapi.ts"; // or ./voice-prompt.ts after the move

test("voice prompt includes owner instructions as rules, after the business info", () => {
  const p = buildVoicePrompt({ businessName: "Acme HVAC", clientSlug: "acme", knowledgeBase: "We fix furnaces.", instructions: "Never quote prices.\n\nAlways offer a free estimate." });
  assert.match(p, /Instructions from the business \(always follow these\):\nNever quote prices\.\n\nAlways offer a free estimate\./);
  assert.ok(p.indexOf("Instructions from the business") > p.indexOf("We fix furnaces."));
});

test("voice prompt has no instructions section when there are none", () => {
  assert.doesNotMatch(buildVoicePrompt({ businessName: "Acme", clientSlug: "a" }), /Instructions from the business/);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --test src/lib/vapi-prompt.test.ts`
Expected: FAIL, because the instructions text is missing. If it fails with an import error instead, do the move described in Step 1 first, then re-run and expect the assertion failure.

- [ ] **Step 3: Implement**
  - In `VoiceAgentInput`, add `instructions?: string;`.
  - In `buildVoicePrompt`, right after the `knowledgeBase` line, add:

```ts
  if (c.instructions) lines.push("", `Instructions from the business (always follow these):\n${c.instructions.slice(0, 4000)}`);
```

  - In `provision.ts` `provisionVoiceAgent`, add `instructions: str(cfg.ownerInstructions),` to the `upsertAssistant` input object.
  - In `provision.ts`, add the revise helper and use it. Add `import Anthropic from "@anthropic-ai/sdk";` and `import { parseRevisedFixes, parseRevisedStrings } from "@/lib/review";`.

```ts
/** Rewrite a report list following the owner's standing instructions. Null when unavailable or unusable. */
async function reviseList(kind: "fixes" | "strings", items: unknown[], instructions: string): Promise<unknown[] | null> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key || !instructions || items.length === 0) return null;
  try {
    const anthropic = new Anthropic({ apiKey: key, timeout: 45_000, maxRetries: 0 });
    const shape = kind === "fixes" ? '[{"label": string, "fix": string}]' : "[string]";
    const msg = await anthropic.messages.create({
      model: "claude-sonnet-5-5",
      max_tokens: 2000,
      system: `You edit a client-facing website report list. Follow the owner's instructions. Keep it accurate to the original findings; never invent new problems. Return ONLY a JSON array shaped ${shape}, at most 8 items.`,
      messages: [{ role: "user", content: `Owner instructions:\n${instructions}\n\nCurrent list (JSON):\n${JSON.stringify(items)}` }],
    });
    const text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    return kind === "fixes" ? parseRevisedFixes(text) : parseRevisedStrings(text);
  } catch (e) {
    console.error("reviseList failed:", e instanceof Error ? e.message : e);
    return null;
  }
}
```

  In `provisionSeoAudit`, after `fixes` is computed and before the `return`:

```ts
    const instructions = str(cfg.ownerInstructions);
    let finalFixes = fixes;
    let note = "";
    if (instructions) {
      const revised = await reviseList("fixes", fixes, instructions);
      if (revised) finalFixes = revised as typeof fixes;
      else note = " Your note couldn't be applied this time; the standard fix list is shown.";
    }
```

  Then in that `return`, use `fixes: finalFixes` inside `configPatch.audit`, and append `${note}` to the end of `detail`.

  In `provisionAiSeo`, after `r.ok` and before the `return`:

```ts
  const instructions = str(cfg.ownerInstructions);
  let analysis = r.analysis;
  let note = "";
  const recs = Array.isArray(r.analysis.top_recommendations) ? r.analysis.top_recommendations : [];
  if (instructions && recs.length) {
    const revised = await reviseList("strings", recs, instructions);
    if (revised) analysis = { ...r.analysis, top_recommendations: revised };
    else note = " Your note couldn't be applied this time; the standard recommendations are shown.";
  }
```

  Then use `analysis` in the `configPatch` (instead of `r.analysis`) and append `${note}` to `detail`. If `r.analysis`'s type doesn't allow spreading or assigning `top_recommendations`, cast it with `as typeof r.analysis` and ledger it.

  - In `src/app/api/chat/route.ts`, after `const industry = …`, add:

```ts
  const ownerInstructions = typeof chatbotConfig.ownerInstructions === "string" ? chatbotConfig.ownerInstructions.slice(0, 4000) : "";
```

  In the system prompt template, immediately before the `${servicesOffered ? …}` line, insert:

```ts
${ownerInstructions ? `Instructions from the business (always follow these):\n${ownerInstructions}\n` : ""}
```

- [ ] **Step 4: Run to verify it passes**

Run: `node --test src/lib/vapi-prompt.test.ts && npx tsc --noEmit -p . 2>&1 | grep -E "provision|vapi|chat/route" ; npm test 2>&1 | grep -E "^ℹ (pass|fail)"`
Expected: the prompt tests PASS, no tsc errors in those files, and the full suite passes.

- [ ] **Step 5: Commit**

```bash
git add src/lib/vapi.ts src/lib/provision.ts src/app/api/chat/route.ts src/lib/vapi-prompt.test.ts
git commit -m "Owner instructions: voice and chat prompts; revised SEO/AI-search lists"
```
(Add `src/lib/voice-prompt.ts` if Step 1 created it.)

---

### Task 3: Portal gate and review emails

**Files:**
- Modify: `src/lib/portal-view.ts`, `src/lib/portal-view.test.ts`
- Modify: `src/lib/lifecycle-emails.ts`, `src/lib/lifecycle-emails.test.ts`

**Interfaces:**
- Consumes: `isVisibleToClient` (Task 1). `portal-view.ts` must stay pure, so import it as `import { isVisibleToClient } from "./review.ts"`. This is fine because `review.ts` is import-free and Next resolves `.ts` imports. Check that `next build` accepts the `.ts` extension. If it doesn't, check how other pure modules import each other (`grep -rn "from \"./" src/lib/*.ts | grep -v test | head`) and follow that pattern, ledgering the ruling.
- Produces:
  - `buildServiceViews(services, config, slug, origin, now?, opts?: { includeDrafts?: boolean })`
  - `PortalServiceView.visible: boolean`, `PortalServiceView.phoneChoice?: "keep" | "new"`
  - `ownerDraftsReadyEmail({ business, drafts, waiting, failed, reviewUrl })`
  - `clientServiceReadyEmail({ contactName, business, serviceKey, portalUrl })`
  - `ownerPhoneChoiceEmail({ business, choice, dashboardUrl })`

- [ ] **Step 1: Write the failing tests.** Append to `src/lib/portal-view.test.ts`. Reuse its existing imports; add `buildServiceViews` if it isn't imported.

```ts
test("drafts are hidden from the client: status only, no results", () => {
  const v = buildServiceViews(
    {
      chatbot: { status: "active", review: "draft" } as never,
      "seo-audit": { status: "active", review: "changes" } as never,
      "voice-agent": { status: "active", review: "draft" } as never,
    },
    { "seo-audit": { audit: { scores: { seo: 50 }, fixes: [{ label: "a", fix: "b" }] } }, "voice-agent": { phoneNumber: "+17085550100", businessPhone: "x" } },
    "acme",
    "https://jontri.com",
  );
  assert.deepEqual(v.chatbot, { status: "pending", visible: false });
  assert.deepEqual(v["seo-audit"], { status: "pending", visible: false });
  assert.deepEqual(v["voice-agent"], { status: "pending", visible: false });
});

test("approved and legacy services show their results", () => {
  const v = buildServiceViews(
    { chatbot: { status: "active", review: "approved" } as never, "seo-audit": { status: "active" } },
    { "seo-audit": { audit: { scores: { seo: 50 } } } },
    "acme",
    "https://jontri.com",
  );
  assert.equal(v.chatbot.visible, true);
  assert.match(v.chatbot.embedCode || "", /client=acme/);
  assert.deepEqual(v["seo-audit"].scores, { seo: 50 });
});

test("owner preview can include drafts; phone choice is passed through", () => {
  const v = buildServiceViews(
    { "voice-agent": { status: "active", review: "draft" } as never },
    { "voice-agent": { businessPhone: "303", phoneChoice: "keep" } },
    "acme", "https://jontri.com", Date.now(), { includeDrafts: true },
  );
  assert.equal(v["voice-agent"].businessPhone, "303");
  assert.equal(v["voice-agent"].phoneChoice, "keep");
});
```

  Append to `src/lib/lifecycle-emails.test.ts`, adding `ownerDraftsReadyEmail, clientServiceReadyEmail, ownerPhoneChoiceEmail,` to its import list:

```ts
test("drafts-ready email counts drafts, waiting and failed, and links the Review tab", () => {
  const e = ownerDraftsReadyEmail({ business: "Acme <x>", drafts: 3, waiting: 1, failed: 0, reviewUrl: "https://jontri.com/dashboard?view=review" });
  assert.match(e.subject, /Acme <x>: 3 drafts ready to review/);
  assert.match(e.html, /1 waiting on the client/);
  assert.doesNotMatch(e.html, /failed/);
  assert.match(e.html, /Acme &lt;x&gt;/);
  assert.match(e.html, /view=review/);
});

test("service-ready email names the service and the next step", () => {
  const chat = clientServiceReadyEmail({ contactName: "Dana", business: "Acme", serviceKey: "chatbot", portalUrl: "https://jontri.com/p/t" });
  assert.match(chat.subject, /AI Chatbot is ready/);
  assert.match(chat.html, /add the chatbot code/i);
  const voice = clientServiceReadyEmail({ contactName: "Dana", business: "Acme", serviceKey: "voice-agent", portalUrl: "https://jontri.com/p/t" });
  assert.match(voice.html, /choose how calls reach/i);
  assert.match(voice.html, /href="https:\/\/jontri.com\/p\/t"/);
});

test("phone choice email says which choice and to get the number", () => {
  const e = ownerPhoneChoiceEmail({ business: "Acme", choice: "keep", dashboardUrl: "https://jontri.com/dashboard" });
  assert.match(e.subject, /Acme/);
  assert.match(e.html, /keep their current number/i);
  assert.match(e.html, /Get phone number/);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --test src/lib/portal-view.test.ts src/lib/lifecycle-emails.test.ts`
Expected: FAIL. `visible` is missing or drafts still show results, and the new emails aren't exported.

- [ ] **Step 3: Implement**
  - In `portal-view.ts`:
    - Add `import { isVisibleToClient, type Svc } from "./review.ts";`
    - Add `visible: boolean; phoneChoice?: "keep" | "new";` to `PortalServiceView`.
    - Change the signature to `…, now: number = Date.now(), opts: { includeDrafts?: boolean } = {})`.
    - At the top of the loop body, add:

```ts
    const visible = isVisibleToClient(svc as Svc);
    if (!visible && !opts.includeDrafts) {
      views[key] = { status: "pending", visible: false };
      continue;
    }
```

    - Change the `v` initialiser to `{ status: …, visible }`.
    - Inside `if (key === "voice-agent")`, add `if (cfg.phoneChoice === "keep" || cfg.phoneChoice === "new") v.phoneChoice = cfg.phoneChoice;`.
    - Any existing portal-view test that `deepEqual`s a whole view object needs `visible: true` added to its expected object. Update those expectations and ledger it, since the shape changes by design.
  - In `lifecycle-emails.ts`, add these after `clientPaymentLinkEmail`:

```ts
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
```

- [ ] **Step 4: Run to verify it passes**

Run: `node --test src/lib/portal-view.test.ts src/lib/lifecycle-emails.test.ts && npm test 2>&1 | grep -E "^ℹ (pass|fail)"`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/portal-view.ts src/lib/portal-view.test.ts src/lib/lifecycle-emails.ts src/lib/lifecycle-emails.test.ts
git commit -m "Portal shows only approved services; review emails"
```

---

### Task 4: Shared setup runner, auto-start on payment, cron recovery

**Files:**
- Create: `src/lib/client-setup.ts`
- Modify: `src/app/api/clients/[slug]/setup-all/route.ts` (thin wrapper)
- Modify: `src/lib/billing-store.ts` (`applyBillingAction` returns `{ startSetup?: string }`)
- Modify: `src/app/api/stripe/webhook/route.ts` (`after(autoSetup)`, `maxDuration = 300`)
- Modify: `src/app/api/cron/lead-reminder/route.ts` (resume stuck setups)

**Interfaces:**
- Consumes: `stampDrafts`, `shouldAutoStart`, `stuckAutoStarts`, `REVIEW_SERVICES` (Task 1); `ownerDraftsReadyEmail` (Task 3); the existing `provisionService`, `runSetupAll`, `mergeSetupResults`, `buildChecklist`, `stageAfterSetupAll`, `isStage`, `needsReroute`, `applyScheduleRouting`.
- Produces:
  - `runClientSetup(slug: string, origin: string, opts?: { services?: string[] }): Promise<{ ok: true; stage: string; results: ProvisionResult[] } | { ok: false; status: number; error: string }>`
  - `autoSetup(slug: string, origin: string): Promise<void>` (never throws; checks `shouldAutoStart`; emails the owner)
  - `resumeStuckSetups(origin: string): Promise<number>`

- [ ] **Step 1: Write `src/lib/client-setup.ts`.** Its body is moved from the current `setup-all` route. The only changes are the draft stamping and the optional service subset.

```ts
import { getSupabaseAdmin } from "@/lib/supabase";
import { provisionService, type ProvisionResult } from "@/lib/provision";
import { runSetupAll, mergeSetupResults } from "@/lib/setup-all";
import { isStage, stageAfterSetupAll, buildChecklist, type ChecklistItem } from "@/lib/lifecycle";
import { needsReroute } from "@/lib/voice-schedule";
import { applyScheduleRouting } from "@/lib/schedule-store";
import { stampDrafts, shouldAutoStart, stuckAutoStarts, draftCards, type Svc } from "@/lib/review";
import { sendMail } from "@/lib/mailer";
import { ownerDraftsReadyEmail } from "@/lib/lifecycle-emails";

type Result = { ok: true; stage: string; results: ProvisionResult[] } | { ok: false; status: number; error: string };

/** Provision a client's services (all, or a subset) as drafts for owner review. Shared by Set up all, payment, rebuilds and the cron. */
export async function runClientSetup(slug: string, origin: string, opts: { services?: string[] } = {}): Promise<Result> {
  const supabase = getSupabaseAdmin();
  const { data: client } = await supabase.from("clients").select("slug, services, stage").eq("slug", slug).maybeSingle();
  if (!client) return { ok: false, status: 404, error: "Client not found" };
  const { data: cfgRow } = await supabase.from("client_configs").select("config").eq("slug", slug).maybeSingle();
  const config: Record<string, Record<string, unknown>> = cfgRow?.config || {};

  const allKeys = Object.keys(client.services || {});
  const serviceKeys = opts.services ? opts.services.filter((s) => allKeys.includes(s)) : allKeys;
  if (serviceKeys.length === 0) return { ok: false, status: 400, error: "This client has no services yet." };

  const results = await runSetupAll(serviceKeys, config, (service, cfg) => provisionService(service, slug, cfg, origin));

  // Provisioning can take up to 2 minutes: re-read and merge so changes made meanwhile are kept.
  const now = new Date().toISOString();
  const [{ data: freshClient }, { data: freshCfg }] = await Promise.all([
    supabase.from("clients").select("services, stage, checklist").eq("slug", slug).maybeSingle(),
    supabase.from("client_configs").select("config").eq("slug", slug).maybeSingle(),
  ]);
  if (!freshClient) return { ok: false, status: 404, error: "Client was removed during setup." };
  const merged = mergeSetupResults(freshCfg?.config || {}, freshClient.services || {}, results, now);
  const services = stampDrafts(merged.services as Record<string, Svc>, results.map((r) => r.service), now);
  const existing: ChecklistItem[] = Array.isArray(freshClient.checklist) ? freshClient.checklist : [];
  const checklist = buildChecklist(allKeys, existing);

  const { error: cfgError } = await supabase.from("client_configs").upsert({ slug, config: merged.config, updated_at: now });
  const { error: clientError } = await supabase.from("clients").update({ services, checklist }).eq("slug", slug);
  if (cfgError || clientError) {
    const ids = results.filter((r) => r.assistantId).map((r) => `${r.service}: ${r.assistantId}`).join(", ");
    return { ok: false, status: 500, error: `Services were set up but saving failed (${(cfgError || clientError)?.message}).${ids ? ` Vapi assistant ${ids}.` : ""} Run Set up all again.` };
  }

  // A recreated assistant has a new id; scheduled numbers carry the id in their server URL, so re-point them.
  const prevVoice = (freshCfg?.config?.["voice-agent"] || {}) as Record<string, unknown>;
  const nextVoice = (merged.config["voice-agent"] || {}) as Record<string, unknown>;
  if (needsReroute(prevVoice, nextVoice)) {
    const routed = await applyScheduleRouting(slug, nextVoice, { mode: "closed" }, origin);
    if (!routed.ok) console.error(`setup: schedule re-route failed for ${slug}:`, routed.error);
  }

  // Only move early stages forward, and only if nobody changed the stage meanwhile.
  const prevStage = isStage(freshClient.stage) ? freshClient.stage : "signed_up";
  let stage: string = prevStage;
  const nextStage = stageAfterSetupAll(prevStage);
  if (nextStage !== prevStage) {
    const { data: moved } = await supabase.from("clients").update({ stage: nextStage }).eq("slug", slug).eq("stage", prevStage).select("stage").maybeSingle();
    if (moved) stage = nextStage;
  }
  return { ok: true, stage, results };
}

/** Payment confirmed: build everything once, then tell Vince what's waiting. Never throws. */
export async function autoSetup(slug: string, origin: string): Promise<void> {
  try {
    const { data: c } = await getSupabaseAdmin().from("clients").select("slug, name, services, stage").eq("slug", slug).maybeSingle();
    if (!c || !shouldAutoStart(c.services || {}, c.stage)) return;
    const r = await runClientSetup(slug, origin);
    if (!r.ok) {
      console.error(`autoSetup ${slug}:`, r.error);
      return;
    }
    const { data: after } = await getSupabaseAdmin().from("clients").select("slug, name, services").eq("slug", slug).maybeSingle();
    const cards = draftCards(after ? [after] : []);
    const owner = process.env.OWNER_EMAIL || process.env.ZOHO_EMAIL;
    if (owner && cards.length) {
      await sendMail({
        to: owner,
        ...ownerDraftsReadyEmail({
          business: c.name,
          drafts: cards.filter((x) => x.kind === "review").length,
          waiting: cards.filter((x) => x.kind === "waiting").length,
          failed: cards.filter((x) => x.kind === "failed").length,
          reviewUrl: `${origin}/dashboard?view=review`,
        }),
      });
    }
  } catch (e) {
    console.error(`autoSetup ${slug} crashed:`, e instanceof Error ? e.message : e);
  }
}

/** Daily safety net: paid clients whose automatic setup never ran (function killed, deploy mid-run). */
export async function resumeStuckSetups(origin: string): Promise<number> {
  const { data, error } = await getSupabaseAdmin().from("clients").select("slug, stage, billing_status, paid_at, services").eq("billing_status", "paid").limit(200);
  if (error) {
    console.error("resumeStuckSetups:", error.message);
    return 0;
  }
  const slugs = stuckAutoStarts((data || []) as Parameters<typeof stuckAutoStarts>[0], Date.now());
  for (const s of slugs) await autoSetup(s, origin);
  return slugs.length;
}
```

- [ ] **Step 2: Make `setup-all` a thin wrapper.** Replace the body of `src/app/api/clients/[slug]/setup-all/route.ts` with:

```ts
import { NextRequest, NextResponse } from "next/server";
import { runClientSetup } from "@/lib/client-setup";

// Chatbot scrape + SEO audit + AI-search analysis + Vapi all run in parallel.
export const maxDuration = 120;

// POST /api/clients/<slug>/setup-all — provision every service as drafts for review (admin only, via middleware).
export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  const r = await runClientSetup(slug, origin);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({
    stage: r.stage,
    results: r.results.map(({ service, status, detail, embedCode, assistantId, scores, aiScore }) => ({ service, status, detail, embedCode, assistantId, scores, aiScore })),
  });
}
```

- [ ] **Step 3: The webhook starts setup.**
  - In `billing-store.ts`:
    - Change the signature to `export async function applyBillingAction(a: BillingAction, origin: string): Promise<{ startSetup?: string }>`.
    - Every bare `return;` becomes `return {};`.
    - After the successful "apply" update and owner email in the checkout branch, return `{ startSetup: a.slug }`.
    - The final line of the function becomes `return {};`.
  - In `src/app/api/stripe/webhook/route.ts`:
    - Add `import { after } from "next/server";` (merge it into the existing import) and `import { autoSetup } from "@/lib/client-setup";`.
    - Add `export const maxDuration = 300;`.
    - Replace the `try` block with:

```ts
  let startSetup: string | undefined;
  try {
    if (await alreadyProcessed(event.id)) return NextResponse.json({ received: true, duplicate: true });
    startSetup = (await applyBillingAction(planStripeEvent({ type: event.type, data: event.data }), origin)).startSetup;
    await markProcessed(event.id, event.type);
  } catch (e) {
    console.error(`stripe webhook ${event.type} ${event.id} failed:`, e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Processing failed" }, { status: 500 });
  }
  if (startSetup) {
    const slug = startSetup;
    after(() => autoSetup(slug, origin));
  }
  return NextResponse.json({ received: true });
```

- [ ] **Step 4: Cron recovery.** In `src/app/api/cron/lead-reminder/route.ts`:
  - Add `import { resumeStuckSetups } from "@/lib/client-setup";` and `export const maxDuration = 300;`.
  - After the `failStaleMockups` lines, add:

```ts
  const resumed = await resumeStuckSetups(origin);
  if (resumed) console.warn(`lead-reminder: resumed ${resumed} stuck client setup(s)`);
```

- [ ] **Step 5: Type-check, lint, test**

Run: `npx tsc --noEmit -p . 2>&1 | grep -E "client-setup|setup-all|billing-store|webhook|lead-reminder"; npx eslint src/lib/client-setup.ts src/lib/billing-store.ts "src/app/api/clients/[slug]/setup-all" src/app/api/stripe src/app/api/cron; npm test 2>&1 | grep -E "^ℹ (pass|fail)"`
Expected: no errors, all tests pass.

- [ ] **Step 6: Commit**

```bash
git add src/lib/client-setup.ts "src/app/api/clients/[slug]/setup-all/route.ts" src/lib/billing-store.ts src/app/api/stripe/webhook/route.ts src/app/api/cron/lead-reminder/route.ts
git commit -m "Payment starts setup automatically; shared setup runner builds drafts; cron resumes stuck setups"
```

---

### Task 5: Review API

**Files:**
- Create: `src/app/api/review/route.ts` (GET list)
- Create: `src/app/api/review/[slug]/[service]/route.ts` (POST action)
- Modify: `src/middleware.ts` (protect `/api/review`)

**Interfaces:**
- Consumes: `draftCards`, `reviewState`, `stageAfterApproval`, `appendInstruction`, `REVIEW_SERVICES` (Task 1); `buildServiceViews` with `includeDrafts` (Task 3); `clientServiceReadyEmail` (Task 3); `clientReadyForReviewEmail`, `portalUrl` (existing); `runClientSetup` (Task 4).
- Produces:
  - `GET /api/review` returns `{ cards: (DraftCard & { view: PortalServiceView; assistantId?: string; voiceTestable: boolean })[] }`
  - `POST /api/review/{slug}/{service}` with body `{ action: "approve" | "changes" | "rebuild", note? }`:
    - approve: 200 `{ stage, emailed }`
    - changes / rebuild: 202 `{ rebuilding: true }`
    - errors: 400 (bad action or note), 404, 409 (not a reviewable draft)

- [ ] **Step 1: Protect the routes.** In `src/middleware.ts`, add `"/api/review"` to `protectedPaths` and `"/api/review/:path*"` and `"/api/review"` to `matcher`. Check how `/api/leads` is listed and mirror it exactly.

- [ ] **Step 2: Write `src/app/api/review/route.ts`**

```ts
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { draftCards, type Svc } from "@/lib/review";
import { buildServiceViews } from "@/lib/portal-view";

export const dynamic = "force-dynamic";

// GET /api/review — every draft waiting on the owner, with what the client would see (admin only, via middleware).
export async function GET(request: NextRequest) {
  const sb = getSupabaseAdmin();
  const { data: clients, error } = await sb.from("clients").select("slug, name, services");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const cards = draftCards((clients || []) as { slug: string; name: string; services: Record<string, Svc> }[]);
  if (!cards.length) return NextResponse.json({ cards: [] });

  const slugs = [...new Set(cards.map((c) => c.slug))];
  const { data: cfgs } = await sb.from("client_configs").select("slug, config").in("slug", slugs);
  const cfgBySlug = new Map((cfgs || []).map((r) => [r.slug as string, (r.config || {}) as Record<string, unknown>]));
  const svcBySlug = new Map((clients || []).map((c) => [c.slug as string, (c.services || {}) as Record<string, Svc>]));
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;

  return NextResponse.json({
    cards: cards.map((card) => {
      const config = cfgBySlug.get(card.slug) || {};
      const views = buildServiceViews({ [card.service]: svcBySlug.get(card.slug)?.[card.service] || {} } as never, config, card.slug, origin, Date.now(), { includeDrafts: true });
      const voice = (config["voice-agent"] || {}) as Record<string, unknown>;
      const assistantId = card.service === "voice-agent" && typeof voice.assistantId === "string" ? voice.assistantId : undefined;
      return { ...card, view: views[card.service], assistantId, voiceTestable: Boolean(assistantId) && !(typeof voice.vapiApiKey === "string" && voice.vapiApiKey.trim()) };
    }),
  });
}
```

- [ ] **Step 3: Write `src/app/api/review/[slug]/[service]/route.ts`**

```ts
import { NextRequest, NextResponse, after } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { sendMail } from "@/lib/mailer";
import { portalUrl } from "@/lib/lifecycle";
import { REVIEW_SERVICES, reviewState, stageAfterApproval, appendInstruction, type Svc } from "@/lib/review";
import { clientServiceReadyEmail, clientReadyForReviewEmail } from "@/lib/lifecycle-emails";
import { runClientSetup } from "@/lib/client-setup";

export const maxDuration = 300;

// POST /api/review/<slug>/<service> — approve a draft, or send it back with a note (admin only, via middleware).
export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string; service: string }> }) {
  const { slug, service } = await params;
  if (!(REVIEW_SERVICES as readonly string[]).includes(service)) return NextResponse.json({ error: "Unknown service" }, { status: 400 });
  const body = await request.json().catch(() => null);
  const action = body?.action;
  if (action !== "approve" && action !== "changes" && action !== "rebuild") return NextResponse.json({ error: "Invalid action" }, { status: 400 });

  const sb = getSupabaseAdmin();
  const { data: client } = await sb.from("clients").select("slug, name, stage, services, contact_name, contact_email, portal_token").eq("slug", slug).maybeSingle();
  if (!client) return NextResponse.json({ error: "Client not found" }, { status: 404 });
  const services = (client.services || {}) as Record<string, Svc>;
  const svc = services[service];
  if (!svc) return NextResponse.json({ error: "This client doesn't have that service." }, { status: 404 });
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  const now = new Date().toISOString();

  if (action === "approve") {
    if (reviewState(svc) !== "draft" || svc.status !== "active") {
      return NextResponse.json({ error: "This was rebuilt or isn't ready. Refresh to see the latest draft." }, { status: 409 });
    }
    const nextServices = { ...services, [service]: { ...svc, review: "approved", reviewed_at: now } };
    const nextStage = stageAfterApproval(nextServices, client.stage);
    const { error } = await sb.from("clients").update({ services: nextServices, ...(nextStage !== client.stage ? { stage: nextStage } : {}) }).eq("slug", slug);
    if (error) return NextResponse.json({ error: `Couldn't save: ${error.message}` }, { status: 500 });
    let emailed = false;
    if (client.contact_email) {
      const link = portalUrl(origin, client.portal_token);
      emailed = await sendMail({ to: client.contact_email, ...clientServiceReadyEmail({ contactName: client.contact_name || "", business: client.name, serviceKey: service, portalUrl: link }) });
      if (nextStage === "review") {
        await sendMail({ to: client.contact_email, ...clientReadyForReviewEmail({ contactName: client.contact_name || "there", businessName: client.name, portalUrl: link }) });
      }
    }
    return NextResponse.json({ stage: nextStage, emailed });
  }

  // changes / rebuild: save the note (changes only), mark rebuilding, rebuild in the background.
  if (action === "changes") {
    const { data: cfgRow } = await sb.from("client_configs").select("config").eq("slug", slug).maybeSingle();
    const config = (cfgRow?.config || {}) as Record<string, Record<string, unknown>>;
    const cur = config[service] || {};
    const r = appendInstruction(cur.ownerInstructions, body?.note);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
    const { error: cfgError } = await sb.from("client_configs").upsert({ slug, config: { ...config, [service]: { ...cur, ownerInstructions: r.value } }, updated_at: now });
    if (cfgError) return NextResponse.json({ error: `Couldn't save the note: ${cfgError.message}` }, { status: 500 });
  }
  const { error } = await sb.from("clients").update({ services: { ...services, [service]: { ...svc, review: "changes" } } }).eq("slug", slug);
  if (error) return NextResponse.json({ error: `Couldn't save: ${error.message}` }, { status: 500 });
  after(async () => {
    const r = await runClientSetup(slug, origin, { services: [service] });
    if (!r.ok) console.error(`review rebuild ${slug}/${service}:`, r.error);
  });
  return NextResponse.json({ rebuilding: true }, { status: 202 });
}
```

- [ ] **Step 4: Verify locally.** Start the dev server on 3100 and mint an owner JWT the same way as in the Stripe build (`$SCRATCH/owner.jwt`, 15 minutes, never committed).
  - `curl` `GET /api/review` without a cookie → expect `401`.
  - With the cookie → expect `{"cards":[]}`, since there are no drafts yet.
  - `POST /api/review/jontri-voice-test/prospector` with `{"action":"approve"}` → expect `400 Unknown service`.
  - `POST /api/review/jontri-voice-test/chatbot` with `{"action":"approve"}` → expect `409`, because its chatbot is legacy (approved), not a draft.

- [ ] **Step 5: Lint, test, commit**

Run: `npx eslint src/app/api/review src/middleware.ts && npm test 2>&1 | grep -E "^ℹ (pass|fail)"`

```bash
git add src/app/api/review src/middleware.ts
git commit -m "Review API: list drafts, approve, request changes, rebuild"
```

---

### Task 6: Portal: hide drafts, phone choice, add website

**Files:**
- Create: `src/app/api/portal/[token]/phone-choice/route.ts`, `src/app/api/portal/[token]/website/route.ts`
- Create: `src/app/p/[token]/PhoneChoice.tsx`, `src/app/p/[token]/AddWebsite.tsx`
- Modify: `src/app/p/[token]/page.tsx`, `src/app/p/[token]/PortalView.tsx`

**Interfaces:**
- Consumes: `PortalServiceView.visible` and `.phoneChoice` (Task 3); `missingWebsiteServices`, `isVisibleToClient` (Task 1); `ownerPhoneChoiceEmail` (Task 3); `runClientSetup` (Task 4); `normalizeUserUrl` from `@/lib/safe-fetch`; `rateLimit`; `isPortalTokenFormat`.
- Produces:
  - `POST /api/portal/{token}/phone-choice` with `{ choice }`: 200 `{ choice }`, 400, 404, 409
  - `POST /api/portal/{token}/website` with `{ website }`: 202 `{ rebuilding: string[] }`, 400, 404, 409
  - `PortalView` gains a `needsWebsite: boolean` prop

- [ ] **Step 1: Invoke `ui-ux-pro-max`.** Reuse the portal styles (`panelCls`, `primaryBtn`, `ghostBtn`, `inputCls`).

- [ ] **Step 2: Phone-choice route**

```ts
// src/app/api/portal/[token]/phone-choice/route.ts
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { rateLimit } from "@/lib/ratelimit";
import { sendMail } from "@/lib/mailer";
import { isPortalTokenFormat } from "@/lib/lifecycle";
import { isVisibleToClient, type Svc } from "@/lib/review";
import { ownerPhoneChoiceEmail } from "@/lib/lifecycle-emails";

// POST /api/portal/<token>/phone-choice — client picks how calls reach their AI receptionist. Nothing is bought here.
export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const limited = rateLimit(request, { limit: 5, windowMs: 10 * 60_000 });
  if (limited) return limited;
  const { token } = await params;
  if (!isPortalTokenFormat(token)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = await request.json().catch(() => null);
  const choice = body?.choice;
  if (choice !== "keep" && choice !== "new") return NextResponse.json({ error: "Pick one of the two options." }, { status: 400 });

  const sb = getSupabaseAdmin();
  const { data: client } = await sb.from("clients").select("slug, name, services").eq("portal_token", token).maybeSingle();
  if (!client) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const voiceSvc = (client.services || {})["voice-agent"] as Svc | undefined;
  if (!voiceSvc || !isVisibleToClient(voiceSvc)) return NextResponse.json({ error: "Your AI receptionist isn't ready yet." }, { status: 409 });
  const { data: cfgRow } = await sb.from("client_configs").select("config").eq("slug", client.slug).maybeSingle();
  const config = (cfgRow?.config || {}) as Record<string, Record<string, unknown>>;
  const voice = config["voice-agent"] || {};
  if (typeof voice.phoneNumber === "string" && voice.phoneNumber) return NextResponse.json({ error: "Your AI number is already set up. Reply to any Jontri email to change it." }, { status: 409 });

  const { error } = await sb.from("client_configs").upsert({ slug: client.slug, config: { ...config, "voice-agent": { ...voice, phoneChoice: choice, phoneChoiceAt: new Date().toISOString() } }, updated_at: new Date().toISOString() });
  if (error) return NextResponse.json({ error: "Couldn't save your choice. Please try again." }, { status: 500 });
  const owner = process.env.OWNER_EMAIL || process.env.ZOHO_EMAIL;
  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  if (owner) await sendMail({ to: owner, ...ownerPhoneChoiceEmail({ business: client.name, choice, dashboardUrl: `${origin}/dashboard` }) });
  return NextResponse.json({ choice });
}
```

- [ ] **Step 3: Website route**

```ts
// src/app/api/portal/[token]/website/route.ts
import { NextRequest, NextResponse, after } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { rateLimit } from "@/lib/ratelimit";
import { normalizeUserUrl } from "@/lib/safe-fetch";
import { isPortalTokenFormat } from "@/lib/lifecycle";
import { missingWebsiteServices, type Svc } from "@/lib/review";
import { runClientSetup } from "@/lib/client-setup";

export const maxDuration = 300;

// POST /api/portal/<token>/website — client adds a missing website; rebuild what was waiting on it (as drafts).
export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const limited = rateLimit(request, { limit: 5, windowMs: 10 * 60_000 });
  if (limited) return limited;
  const { token } = await params;
  if (!isPortalTokenFormat(token)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = await request.json().catch(() => null);
  const url = normalizeUserUrl(typeof body?.website === "string" ? body.website.slice(0, 300) : "");
  if (!url) return NextResponse.json({ error: "Please enter a valid website address." }, { status: 400 });

  const sb = getSupabaseAdmin();
  const { data: client } = await sb.from("clients").select("slug, services").eq("portal_token", token).maybeSingle();
  if (!client) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const waiting = missingWebsiteServices((client.services || {}) as Record<string, Svc>);
  if (!waiting.length) return NextResponse.json({ error: "We already have your website." }, { status: 409 });

  const { data: cfgRow } = await sb.from("client_configs").select("config").eq("slug", client.slug).maybeSingle();
  const config = (cfgRow?.config || {}) as Record<string, Record<string, unknown>>;
  const website = String(url);
  const next: Record<string, unknown> = { ...config };
  for (const key of ["chatbot", "voice-agent", "seo-audit", "ai-seo"]) if (config[key]) next[key] = { ...config[key], websiteUrl: website };
  const { error } = await sb.from("client_configs").upsert({ slug: client.slug, config: next, updated_at: new Date().toISOString() });
  if (error) return NextResponse.json({ error: "Couldn't save your website. Please try again." }, { status: 500 });

  const origin = process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin;
  after(async () => {
    const r = await runClientSetup(client.slug, origin, { services: waiting });
    if (!r.ok) console.error(`website rebuild ${client.slug}:`, r.error);
  });
  return NextResponse.json({ rebuilding: waiting }, { status: 202 });
}
```

  Check `normalizeUserUrl`'s return type with `grep -n "export function normalizeUserUrl" -A3 src/lib/safe-fetch.ts`. If it returns a `URL`, `String(url)` is right. If it returns a string, `String()` is harmless.

- [ ] **Step 4: Client components.**

`PhoneChoice.tsx`:

```tsx
"use client";

import { useState } from "react";
import { primaryBtn, ghostBtn } from "@/components/site/ui";

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/** After the voice agent is approved: keep the current number (forward it) or get a new one. Nothing is bought here. */
export function PhoneChoice({ token, initial }: { token: string; initial?: "keep" | "new" }) {
  const [choice, setChoice] = useState<"keep" | "new" | undefined>(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  async function pick(c: "keep" | "new") {
    setBusy(true);
    setMsg("");
    try {
      const res = await fetch(`/api/portal/${encodeURIComponent(token)}/phone-choice`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ choice: c }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setMsg(data.error || "Something went wrong. Please try again.");
      else {
        setChoice(c);
        setMsg("Got it. We'll set up your AI number and email you when it's ready.");
      }
    } catch {
      setMsg("Couldn't reach us. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 bg-bg-primary/50 border border-border rounded-lg p-4">
      <p className="text-sm font-semibold text-text-primary">How should calls reach your AI receptionist?</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {([
          ["keep", "Keep my current number", "Forward your existing line to the AI. Customers dial the number they know."],
          ["new", "Get a new number", "Use a new AI number as your business line."],
        ] as const).map(([key, title, sub]) => (
          <button
            key={key}
            type="button"
            disabled={busy}
            aria-pressed={choice === key}
            onClick={() => pick(key)}
            className={`${choice === key ? primaryBtn : ghostBtn} ${focusRing} !justify-start !text-left flex-col !items-start !gap-1 !py-3`}
          >
            <span>{title}</span>
            <span className={`text-xs font-normal ${choice === key ? "text-accent-ink/80" : "text-text-muted"}`}>{sub}</span>
          </button>
        ))}
      </div>
      {msg && <p role="status" className="mt-2 text-sm text-text-secondary">{msg}</p>}
    </div>
  );
}
```

`AddWebsite.tsx`:

```tsx
"use client";

import { useState } from "react";
import { primaryBtn, inputCls } from "@/components/site/ui";

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export function AddWebsite({ token }: { token: string }) {
  const [site, setSite] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [done, setDone] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg("");
    try {
      const res = await fetch(`/api/portal/${encodeURIComponent(token)}/website`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ website: site }) });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setDone(true);
        setMsg("Thanks! We're building with your website now. We'll email you when it's ready.");
      } else setMsg(data.error || "Something went wrong. Please try again.");
    } catch {
      setMsg("Couldn't reach us. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="mt-3 flex flex-col gap-2 sm:flex-row">
      <label htmlFor="add-website" className="sr-only">Your website</label>
      <input id="add-website" type="url" inputMode="url" placeholder="yourbusiness.com" required disabled={done} value={site} onChange={(e) => setSite(e.target.value)} className={inputCls} />
      <button type="submit" disabled={busy || done} className={`${primaryBtn} ${focusRing} sm:flex-shrink-0`}>
        {busy ? "Saving…" : "Add website"}
      </button>
      {msg && <p role="status" className="text-sm text-text-secondary sm:basis-full">{msg}</p>}
    </form>
  );
}
```

  Use `type="text"`, not `"url"`, if `"yourbusiness.com"` without `https://` fails browser validation. The server normalizes either way. Ledger the choice.

- [ ] **Step 5: Wire up the page and the view.**
  - In `page.tsx`, add `import { missingWebsiteServices, type Svc } from "@/lib/review";` and pass `needsWebsite={missingWebsiteServices((client.services || {}) as Record<string, Svc>).length > 0}`.
  - In `PortalView.tsx`:
    - Add `needsWebsite: boolean;` to `Props`.
    - Import `PhoneChoice` and `AddWebsite`.
    - Change `const hasChatbot = Boolean(p.services.chatbot);` to `const hasChatbot = Boolean(p.services.chatbot?.embedCode);`, so the bubble only loads once the chatbot is approved.
    - In the voice card, directly before `{key === "voice-agent" && svc.phoneNumber && <ForwardingHelp …/>}`, add:

```tsx
                      {key === "voice-agent" && svc.visible && !svc.phoneNumber && <PhoneChoice token={p.token} initial={svc.phoneChoice} />}
```

    - Change the forwarding line to show only when the client chose keep or hasn't chosen yet: `{key === "voice-agent" && svc.phoneNumber && svc.phoneChoice !== "new" && <ForwardingHelp aiNumber={svc.phoneNumber} />}`.
    - Wrap the ScheduleEditor block's condition as `{key === "voice-agent" && svc.visible && (…)}`.
    - In the "What we need from you" section, show the block when `p.needs.length > 0 || p.needsWebsite`. Under its list, add:

```tsx
              {p.needsWebsite && (
                <div className={`${panelCls} mt-2 px-4 py-3`}>
                  <p className="text-sm text-text-primary">Add your website so we can finish your setup</p>
                  <AddWebsite token={p.token} />
                </div>
              )}
```

- [ ] **Step 6: Verify and screenshot (two rounds).**
  - Using the MCP `execute_sql` on the test client `jontri-voice-test` only, save its current `services` JSON to `$SCRATCH/voice-test-services.json` first (a select). Then set its voice-agent service to `review: "approved"` and its seo-audit to `{status:"needs_setup", review:"draft", detail:"Add the client's website URL, then redeploy to run the audit."}`, adding seo-audit if it isn't there.
  - Screenshot `/p/9IZHKzK4NUSYukxFYUQxwC1tJjVhOHPY` at 1280 and 375 wide using `$SCRATCH/shot.mjs`.
  - Check: the phone choice shows (no AI number) or forwarding shows (number present), the Add website box shows, there's no horizontal scroll, and the buttons are at least 44px.
  - Fix anything off, then do round 2.
  - Afterwards, restore the saved `services` JSON exactly (an update using the saved value), and confirm with a select.
  - `curl` checks:
    - `POST /phone-choice {"choice":"maybe"}` → 400
    - a bad token → 404
    - `POST /website {"website":"not a url"}` → 400

- [ ] **Step 7: Lint, test, commit**

Run: `npx eslint "src/app/p/[token]" src/app/api/portal && npm test 2>&1 | grep -E "^ℹ (pass|fail)"`

```bash
git add "src/app/api/portal/[token]/phone-choice/route.ts" "src/app/api/portal/[token]/website/route.ts" "src/app/p/[token]/PhoneChoice.tsx" "src/app/p/[token]/AddWebsite.tsx" "src/app/p/[token]/page.tsx" "src/app/p/[token]/PortalView.tsx"
git commit -m "Portal: drafts stay hidden, phone choice after approval, add a missing website"
```

---

### Task 7: Dashboard Review tab

**Files:**
- Create: `src/app/dashboard/_components/review/ReviewPanel.tsx`, `ChatTester.tsx`, `VoiceTester.tsx`
- Modify: `src/app/dashboard/_components/DashboardHeader.tsx` (Review tab + count)
- Modify: `src/app/dashboard/page.tsx` (render the panel, read `?view=review`, load the count)

**Interfaces:**
- Consumes: `GET /api/review` and `POST /api/review/{slug}/{service}` (Task 5); `DraftCard`, `type` imports only (Task 1); `PortalServiceView` type (Task 3).
- Produces:
  - `DashboardView` includes `"review"`
  - `DashboardHeader` gains a `reviewCount?: number` prop
  - `ReviewPanel({ onCountChange }: { onCountChange: (n: number) => void })`

- [ ] **Step 1: Invoke `ui-ux-pro-max`.** Match the LeadsPanel and ClientWorkPanel styles (`bg-bg-card border border-border rounded-xl`, the `btn` and `field` class strings from `ClientWorkPanel.tsx`).

- [ ] **Step 2: `ChatTester.tsx`**

```tsx
"use client";

import { useState } from "react";

type Msg = { role: "user" | "assistant"; content: string };
const field = "flex-1 bg-bg-primary border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus-visible:outline-2 focus-visible:outline-accent";
const btn = "min-h-10 px-3 py-2 rounded-lg text-sm font-semibold bg-accent text-accent-ink hover:bg-accent-light active:opacity-80 disabled:opacity-50 cursor-pointer transition-[background-color,opacity] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/** Talk to a client's chatbot exactly as their website visitors will. */
export function ChatTester({ slug }: { slug: string }) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const message = text.trim();
    if (!message) return;
    const history = msgs;
    setMsgs([...history, { role: "user", content: message }]);
    setText("");
    setBusy(true);
    try {
      const res = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug, message, history }) });
      const data = await res.json().catch(() => ({}));
      const reply = typeof data.reply === "string" ? data.reply : typeof data.message === "string" ? data.message : data.error || "No reply.";
      setMsgs((m) => [...m, { role: "assistant", content: reply }]);
    } catch {
      setMsgs((m) => [...m, { role: "assistant", content: "Couldn't reach the chatbot." }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-lg border border-border bg-bg-primary/40 p-3">
      <div className="max-h-64 overflow-y-auto space-y-2 text-sm" aria-live="polite">
        {msgs.length === 0 && <p className="text-text-muted">Ask it something a customer would.</p>}
        {msgs.map((m, i) => (
          <p key={i} className={m.role === "user" ? "text-text-primary" : "text-text-secondary"}>
            <span className="font-semibold">{m.role === "user" ? "You: " : "Bot: "}</span>
            {m.content}
          </p>
        ))}
      </div>
      <form onSubmit={send} className="mt-2 flex gap-2">
        <label htmlFor={`chat-${slug}`} className="sr-only">Message</label>
        <input id={`chat-${slug}`} value={text} onChange={(e) => setText(e.target.value)} className={field} placeholder="Do you offer free estimates?" />
        <button type="submit" disabled={busy || !text.trim()} className={btn}>{busy ? "…" : "Send"}</button>
      </form>
    </div>
  );
}
```

  Before writing it, check the `/api/chat` response field name with `grep -n "NextResponse.json({" src/app/api/chat/route.ts`. Use the actual key instead of the `reply ?? message` fallback, and ledger it.

- [ ] **Step 3: `VoiceTester.tsx`**

```tsx
"use client";

import { useRef, useState } from "react";

const PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPI_PUBLIC_KEY;
const btn = "min-h-10 px-3 py-2 rounded-lg text-sm font-semibold transition-[background-color,opacity] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:opacity-80 disabled:opacity-50 cursor-pointer";

type VapiLike = { start: (id: string) => Promise<unknown>; stop: () => void; on: (e: string, cb: (x?: unknown) => void) => void };

/** Browser call to a client's AI receptionist (same Vapi web SDK as the homepage demo). */
export function VoiceTester({ assistantId }: { assistantId: string }) {
  const vapi = useRef<VapiLike | null>(null);
  const [state, setState] = useState<"idle" | "connecting" | "live" | "error">("idle");

  if (!PUBLIC_KEY) return <p className="text-sm text-text-muted">Browser testing needs NEXT_PUBLIC_VAPI_PUBLIC_KEY. Test by phone after a number is set up.</p>;

  async function toggle() {
    if (state === "live" || state === "connecting") {
      vapi.current?.stop();
      setState("idle");
      return;
    }
    setState("connecting");
    try {
      if (!vapi.current) {
        const { default: Vapi } = await import("@vapi-ai/web");
        const v = new Vapi(PUBLIC_KEY!) as unknown as VapiLike;
        v.on("call-start", () => setState("live"));
        v.on("call-end", () => setState("idle"));
        v.on("error", () => setState("error"));
        vapi.current = v;
      }
      await vapi.current.start(assistantId);
    } catch {
      setState("error");
    }
  }

  return (
    <div className="flex items-center gap-3">
      <button type="button" onClick={toggle} className={`${btn} ${state === "live" ? "bg-red-500/15 text-red-300 hover:bg-red-500/25" : "bg-accent text-accent-ink hover:bg-accent-light"}`}>
        {state === "live" ? "End call" : state === "connecting" ? "Connecting…" : "Talk to it"}
      </button>
      <span className="text-sm text-text-muted" role="status">
        {state === "live" ? "Live: speak now" : state === "error" ? "Couldn't connect. Check the mic permission." : "Uses your microphone"}
      </span>
    </div>
  );
}
```

- [ ] **Step 4: `ReviewPanel.tsx`**

```tsx
"use client";

import { useCallback, useEffect, useState } from "react";
import type { DraftCard } from "@/lib/review";
import type { PortalServiceView } from "@/lib/portal-view";
import { ChatTester } from "./ChatTester";
import { VoiceTester } from "./VoiceTester";

type Card = DraftCard & { view?: PortalServiceView; assistantId?: string; voiceTestable: boolean };
const btn = "min-h-10 px-3 py-2 rounded-lg text-sm font-semibold transition-[background-color,color,opacity] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:opacity-80 disabled:opacity-50 cursor-pointer disabled:cursor-wait";
const KIND: Record<Card["kind"], { text: string; tone: string }> = {
  review: { text: "Ready to review", tone: "bg-accent/15 text-accent" },
  waiting: { text: "Waiting on client", tone: "bg-yellow-500/15 text-yellow-400" },
  failed: { text: "Build failed", tone: "bg-red-500/15 text-red-400" },
  rebuilding: { text: "Rebuilding…", tone: "bg-border text-text-muted" },
};

export function ReviewPanel({ onCountChange }: { onCountChange: (n: number) => void }) {
  const [cards, setCards] = useState<Card[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/review");
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Couldn't load drafts.");
      setCards(d.cards || []);
      onCountChange((d.cards || []).filter((c: Card) => c.kind === "review").length);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load drafts.");
    } finally {
      setLoading(false);
    }
  }, [onCountChange]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) return <p className="text-text-muted">Loading drafts…</p>;
  return (
    <div className="space-y-4">
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {cards.length === 0 && !error && <p className="text-text-muted">Nothing waiting. New client setups land here as drafts before the client sees them.</p>}
      {cards.map((c) => <ReviewCard key={`${c.slug}/${c.service}`} card={c} onDone={load} />)}
    </div>
  );
}

function ReviewCard({ card: c, onDone }: { card: Card; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const k = KIND[c.kind];

  async function act(action: "approve" | "changes" | "rebuild") {
    setBusy(action);
    setMsg("");
    try {
      const r = await fetch(`/api/review/${encodeURIComponent(c.slug)}/${encodeURIComponent(c.service)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, note: note.trim() }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setMsg(d.error || "Something went wrong.");
        return;
      }
      if (action === "approve" && d.emailed === false) setMsg("Approved, but the email to the client didn't send.");
      onDone();
    } catch {
      setMsg("Couldn't reach the server.");
    } finally {
      setBusy("");
    }
  }

  const v = c.view;
  return (
    <article className="bg-bg-card border border-border rounded-xl p-5">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-lg font-bold text-text-primary">{c.label} · {c.business}</h3>
          <p className="text-xs text-text-muted">{c.builtAt ? `Built ${new Date(c.builtAt).toLocaleString()}` : ""}</p>
        </div>
        <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${k.tone}`}>{k.text}</span>
      </header>

      {c.kind !== "review" && c.detail && <p className="mt-3 text-sm text-text-secondary">{c.detail}</p>}

      {c.kind === "review" && (
        <div className="mt-4 space-y-3">
          {c.service === "chatbot" && <ChatTester slug={c.slug} />}
          {c.service === "voice-agent" && (c.voiceTestable && c.assistantId ? <VoiceTester assistantId={c.assistantId} /> : <p className="text-sm text-text-muted">This agent uses the client&apos;s own Vapi account. Test by phone after a number is set up.</p>)}
          {v?.scores && (
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {Object.entries(v.scores).map(([key, n]) => (
                <div key={key} className="rounded-lg border border-border p-2"><dt className="text-xs text-text-muted">{key}</dt><dd className="text-lg font-bold text-text-primary">{n}</dd></div>
              ))}
            </dl>
          )}
          {typeof v?.aiScore === "number" && <p className="text-sm text-text-primary">AI search visibility: <strong>{v.aiScore}/10</strong></p>}
          {v?.fixes && v.fixes.length > 0 && (
            <ol className="list-decimal pl-5 space-y-1 text-sm text-text-secondary">{v.fixes.map((f, i) => <li key={i}><strong className="text-text-primary">{f.label}:</strong> {f.fix}</li>)}</ol>
          )}
          {v?.recommendations && v.recommendations.length > 0 && (
            <ul className="list-disc pl-5 space-y-1 text-sm text-text-secondary">{v.recommendations.map((r, i) => <li key={i}>{r}</li>)}</ul>
          )}
          {c.detail && <p className="text-xs text-text-muted">{c.detail}</p>}
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {c.kind === "review" && (
          <button type="button" disabled={Boolean(busy)} onClick={() => act("approve")} className={`${btn} bg-accent text-accent-ink hover:bg-accent-light`}>
            {busy === "approve" ? "Sending…" : "Approve & send"}
          </button>
        )}
        {c.kind === "review" && (
          <button type="button" disabled={Boolean(busy)} onClick={() => setAsking((a) => !a)} aria-expanded={asking} className={`${btn} border border-border text-text-secondary hover:text-text-primary`}>
            Request changes
          </button>
        )}
        {c.kind === "failed" && (
          <button type="button" disabled={Boolean(busy)} onClick={() => act("rebuild")} className={`${btn} bg-accent text-accent-ink hover:bg-accent-light`}>
            {busy === "rebuild" ? "Starting…" : "Rebuild"}
          </button>
        )}
        {c.kind === "rebuilding" && (
          <button type="button" onClick={onDone} className={`${btn} border border-border text-text-secondary hover:text-text-primary`}>Refresh</button>
        )}
      </div>

      {asking && (
        <div className="mt-3">
          <label htmlFor={`note-${c.slug}-${c.service}`} className="block text-xs text-text-muted uppercase tracking-wide mb-1">What should change? (saved as a standing instruction)</label>
          <textarea id={`note-${c.slug}-${c.service}`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={3} className="w-full bg-bg-primary border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus-visible:outline-2 focus-visible:outline-accent" placeholder="Never quote prices; always offer a free estimate." />
          <button type="button" disabled={Boolean(busy) || !note.trim()} onClick={() => act("changes")} className={`${btn} mt-2 bg-accent text-accent-ink hover:bg-accent-light`}>
            {busy === "changes" ? "Sending…" : "Send back to the AI"}
          </button>
        </div>
      )}
      {msg && <p role="status" className="mt-2 text-sm text-text-secondary">{msg}</p>}
    </article>
  );
}
```

  `import type { DraftCard } from "@/lib/review"` and `import type { PortalServiceView }` are type-only, so neither module ends up in the client bundle.

- [ ] **Step 5: Header and page.**
  - `DashboardHeader.tsx`:
    - Add `"review"` to `DashboardView`.
    - Add `reviewCount?: number` to the props and destructure it.
    - Add `{ key: "review", label: "Review" }` to `TABS` after Clients.
    - In the tab button, after `{tab.label}`, render `{tab.key === "review" && reviewCount ? <span className="ml-1.5 inline-flex min-w-5 h-5 items-center justify-center rounded-full bg-accent/20 px-1 text-xs font-semibold text-accent" aria-label={`${reviewCount} to review`}>{reviewCount}</span> : null}`. When the tab is active, the badge's accent text on an accent background is low contrast. Use `bg-accent-ink/20 text-accent-ink` when `view === tab.key`.
  - `page.tsx`:
    - Add `const [reviewCount, setReviewCount] = useState(0);`
    - On mount, `fetch("/api/review")` and set the count of `kind === "review"` cards.
    - On mount, read `new URLSearchParams(window.location.search).get("view") === "review"` and `setView("review")`.
    - Pass `reviewCount` to `DashboardHeader`.
    - Add `{view === "review" && <ReviewPanel onCountChange={setReviewCount} />}`, importing `ReviewPanel`.
    - Wrap `setReviewCount` in a stable callback (`useCallback` or the state setter directly) so `ReviewPanel`'s `load` dependency is stable. The state setter is already stable, so pass it directly.

- [ ] **Step 6: End-to-end local test.**
  - Save the test client's `services` JSON (select). Then set `chatbot` and `seo-audit` to `{status:"pending"}`, keep voice as is, and set the stage to `kickoff`. Do this only on `jontri-voice-test`.
  - With the owner cookie, call `POST /api/clients/jontri-voice-test/setup-all`. Expect 200 with results.
  - Open the Review tab (screenshot), use the chat tester (screenshot), click Approve on the chatbot, and check the portal now shows the embed code.
  - Request changes on seo-audit with the note "Write each fix in one plain sentence". Refresh after about 60 seconds and check the fixes are rewritten.
  - Do two screenshot rounds of the Review tab at 1440 wide.
  - Restore the saved `services`, `stage` and `client_configs` notes (remove any `ownerInstructions` added) at the end, and confirm with a select. Record all of this in the ledger.

- [ ] **Step 7: Lint, test, commit**

Run: `npx eslint src/app/dashboard && npm test 2>&1 | grep -E "^ℹ (pass|fail)"`

```bash
git add src/app/dashboard/_components/review src/app/dashboard/_components/DashboardHeader.tsx src/app/dashboard/page.tsx
git commit -m "Dashboard Review tab: test chat and voice, approve, request changes, rebuild"
```

---

### Task 8: Build check and owner handoff

- [ ] **Step 1:** Stop the dev server (kill the PID on 3100). Run `npm test`, then `npx eslint src`, then `npx next build`. Expect everything to pass, and the build output to list `/api/review`, `/api/review/[slug]/[service]`, `/api/portal/[token]/phone-choice` and `/api/portal/[token]/website`.
- [ ] **Step 2:** Confirm `git status` shows no `.env*` files and no scratch files staged.
- [ ] **Step 3: Handoff** (tell the user):
  - After "push", a new paying client builds automatically and lands in the Review tab.
  - `NEXT_PUBLIC_VAPI_PUBLIC_KEY` must be set in Vercel for "Talk to it". It's already used by the homepage demo, so check that it's there.
  - The daily cron also resumes stuck setups.
