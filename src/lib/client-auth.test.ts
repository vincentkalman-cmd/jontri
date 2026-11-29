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
