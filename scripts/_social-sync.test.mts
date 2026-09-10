/**
 * planStatusUpdate: what a Buffer post state does to our social_posts row.
 * Run: npx tsx --test scripts/_social-sync.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { planStatusUpdate } = await import("../src/lib/social-sync");
const base = { id: "b1", dueAt: null, sentAt: null, externalLink: null, error: null } as const;

test("sent -> published with Buffer's sentAt", () => {
  const r = planStatusUpdate({ ...base, status: "sent", sentAt: "2026-09-10T08:00:00Z" });
  assert.deepEqual(r, { kind: "published", published_at: "2026-09-10T08:00:00Z" });
});

test("sent without sentAt still publishes (now)", () => {
  const r = planStatusUpdate({ ...base, status: "sent" });
  assert.equal(r.kind, "published");
  assert.ok("published_at" in r && Date.parse(r.published_at) > 0);
});

test("error -> failed with Buffer's reason", () => {
  const r = planStatusUpdate({ ...base, status: "error", error: { message: "Token expired" } });
  assert.deepEqual(r, { kind: "failed", reason: "Token expired" });
});

test("error without a message gets a Bulgarian fallback", () => {
  const r = planStatusUpdate({ ...base, status: "error" });
  assert.equal(r.kind, "failed");
  assert.ok("reason" in r && r.reason.length > 0);
});

test("scheduled / sending / draft leave the row alone", () => {
  for (const status of ["scheduled", "sending", "draft", "needs_approval"] as const) {
    assert.deepEqual(planStatusUpdate({ ...base, status }), { kind: "unchanged" });
  }
});

test("deleted in Buffer -> missing, never touched", () => {
  assert.deepEqual(planStatusUpdate(null), { kind: "missing" });
});
