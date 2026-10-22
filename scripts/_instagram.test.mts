/**
 * Instagram direct publishing: row markers and container status mapping.
 * Run: npx tsx --test scripts/_instagram.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { parseMarker, containerMarker, planContainerStep, IG_QUEUED } = await import("../src/lib/instagram");
const { isVideoUrl } = await import("../src/lib/instagram-queue");

test("markers round-trip", () => {
  assert.deepEqual(parseMarker(IG_QUEUED), { kind: "queued" });
  assert.deepEqual(parseMarker(containerMarker("1789")), { kind: "container", id: "1789" });
});

test("plain ids and Buffer ids are not Instagram markers", () => {
  assert.equal(parseMarker("17895695668004550"), null);
  assert.equal(parseMarker("65f0c0ffee"), null);
  assert.equal(parseMarker(null), null);
});

test("container status -> step", () => {
  assert.deepEqual(planContainerStep("FINISHED", null), { kind: "publish" });
  assert.deepEqual(planContainerStep("IN_PROGRESS", null), { kind: "wait" });
  assert.equal(planContainerStep("EXPIRED", null).kind, "fail");
  assert.equal(planContainerStep("PUBLISHED", null).kind, "fail");
  const err = planContainerStep("ERROR", "Error: media type not supported");
  assert.deepEqual(err, { kind: "fail", reason: "Error: media type not supported" });
  assert.equal(planContainerStep("ERROR", null).kind, "fail");
});

test("video detection by extension", () => {
  assert.equal(isVideoUrl("https://x/clip.mp4?v=1"), true);
  assert.equal(isVideoUrl("https://x/creative.png"), false);
  assert.equal(isVideoUrl(null), false);
});
