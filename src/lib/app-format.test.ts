import { test } from "node:test";
import assert from "node:assert/strict";
import { greeting, formatUsd, shortDate, relativeDays } from "./app-format.ts";

test("greeting follows the hour", () => {
  assert.equal(greeting(5), "Good morning");
  assert.equal(greeting(11), "Good morning");
  assert.equal(greeting(12), "Good afternoon");
  assert.equal(greeting(17), "Good afternoon");
  assert.equal(greeting(18), "Good evening");
  assert.equal(greeting(0), "Good evening");
});

test("formatUsd shows whole dollars, cents only when present, compact thousands", () => {
  assert.equal(formatUsd(150000), "$1,500");
  assert.equal(formatUsd(145050), "$1,450.50");
  assert.equal(formatUsd(0), "$0");
  assert.equal(formatUsd(292420_00, { compact: true }), "$292.4k");
  assert.equal(formatUsd(950_00, { compact: true }), "$950");
  assert.equal(formatUsd(-2500), "-$25");
});

test("shortDate and relativeDays", () => {
  assert.equal(shortDate("2026-12-01T15:00:00Z"), "Dec 1");
  const now = Date.parse("2026-12-10T12:00:00Z");
  assert.equal(relativeDays("2026-12-10T08:00:00Z", now), "today");
  assert.equal(relativeDays("2026-12-09T08:00:00Z", now), "yesterday");
  assert.equal(relativeDays("2026-12-05T08:00:00Z", now), "5 days ago");
  assert.equal(relativeDays("not a date", now), "");
});
