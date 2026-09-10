/**
 * Change requests: who may decide, which moves are allowed, what a valid
 * request looks like. Run: npx tsx --test scripts/_change-requests.test.mts
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const cr = await import("../src/lib/change-requests-shared");

test("Anchor team from env, case-insensitive, with Valentin as the default", () => {
  assert.ok(cr.isAnchorEmail("valentin@anchormedia.io", undefined));
  assert.ok(cr.isAnchorEmail("Nikola@Anchormedia.io", "valentin@anchormedia.io, nikola@anchormedia.io"));
  assert.ok(!cr.isAnchorEmail("lazarova@drinkbring.com", "valentin@anchormedia.io"));
  assert.ok(!cr.isAnchorEmail(null));
  assert.deepEqual(cr.anchorEmails(""), ["valentin@anchormedia.io"]);
});

test("status moves: new -> accepted/rejected, then in_progress -> done; reopen allowed", () => {
  assert.ok(cr.canTransition("new", "accepted"));
  assert.ok(cr.canTransition("new", "rejected"));
  assert.ok(!cr.canTransition("new", "done"));
  assert.ok(cr.canTransition("accepted", "in_progress"));
  assert.ok(cr.canTransition("in_progress", "done"));
  assert.ok(!cr.canTransition("done", "in_progress"));
  assert.ok(cr.canTransition("done", "accepted"));
  assert.ok(cr.canTransition("rejected", "accepted"));
});

test("validateNewRequest: normalises, rejects short/long/bad input in Bulgarian", () => {
  const ok = cr.validateNewRequest({ kind: "bug", title: "  Сянката   се отделя ", body: "Под бутилката на Grey Goose сянката виси.", page_path: "/catalog", page_title: "Каталог", screenshot_url: "https://x.y/a.png", priority: "high" });
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.value.title, "Сянката се отделя");
    assert.equal(ok.value.priority, "high");
    assert.equal(ok.value.screenshot_url, "https://x.y/a.png");
  }
  const short = cr.validateNewRequest({ kind: "change", title: "аб", body: "x" });
  assert.ok(!short.ok && /заглавие/.test(short.error));
  const badKind = cr.validateNewRequest({ kind: "wish", title: "Нещо ново", body: "Описание с достатъчно думи." });
  assert.ok(!badKind.ok);
  const noHttps = cr.validateNewRequest({ kind: "idea", title: "Нещо ново", body: "Описание с достатъчно думи.", screenshot_url: "http://insecure", page_path: "javascript:alert(1)" });
  assert.ok(noHttps.ok && noHttps.value.screenshot_url === null && noHttps.value.page_path === null);
});

test("a voice note may replace the written description", () => {
  const v = cr.validateNewRequest({ kind: "bug", title: "Сянката", body: "", voice_url: "https://x.y/voice.webm" });
  assert.ok(v.ok && v.value.voice_url === "https://x.y/voice.webm" && v.value.body === "(гласова бележка)");
  const none = cr.validateNewRequest({ kind: "bug", title: "Сянката", body: "", voice_url: "http://x.y/voice.webm" });
  assert.ok(!none.ok);
});
