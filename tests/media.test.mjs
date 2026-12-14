import test from "node:test";
import assert from "node:assert/strict";
import { datedSlug, today } from "../scripts/lib/media.mjs";

test("today returns ISO date", () => {
  assert.match(today(), /^\d{4}-\d{2}-\d{2}$/);
});

test("datedSlug prefixes today when undated", () => {
  const result = datedSlug("foo");
  assert.match(result, /^\d{4}-\d{2}-\d{2}\/foo$/);
});

test("datedSlug keeps dated paths", () => {
  assert.equal(datedSlug("2026-01-01/foo"), "2026-01-01/foo");
});

