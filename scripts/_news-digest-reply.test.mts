// npx tsx --test scripts/_news-digest-reply.test.mts
// The morning digest's reply from Claude: the schema we ask for and the parser
// that reads it. Pure checks, no network, no AI call.
//
// Before: the digest asked for JSON in prose only. About one morning in four
// (27 Oct, 30 Oct, 2 Nov, 6 Nov 2026) the reply was not valid JSON and the
// digest failed with "model response is not JSON".
import test from "node:test";
import assert from "node:assert/strict";
import { DIGEST_CATEGORIES, DIGEST_SCHEMA, parseDigestReply } from "../src/lib/news-digest";

const GOOD = {
  lead: "Денят е тих за бранша.",
  items: [{ i: 3, title_bg: "Заглавие", summary_bg: "Резюме.", category: DIGEST_CATEGORIES[0] }],
};

test("parses a plain JSON reply", () => {
  assert.deepEqual(parseDigestReply(JSON.stringify(GOOD)), GOOD);
});

test("parses a reply wrapped in a ```json fence or stray prose", () => {
  assert.deepEqual(parseDigestReply("```json\n" + JSON.stringify(GOOD) + "\n```"), GOOD);
  assert.deepEqual(parseDigestReply("Ето го:\n" + JSON.stringify(GOOD)), GOOD);
});

test("keeps Bulgarian quotes inside the text", () => {
  const withQuotes = { ...GOOD, lead: "Новата категория „релаксиращи напитки“ расте." };
  assert.deepEqual(parseDigestReply(JSON.stringify(withQuotes)), withQuotes);
});

test("an empty pick list is a valid reply", () => {
  const empty = { lead: "Днес няма значими новини за бранша.", items: [] };
  assert.deepEqual(parseDigestReply(JSON.stringify(empty)), empty);
});

test("rejects text with no JSON, broken JSON, and JSON missing lead/items", () => {
  assert.throws(() => parseDigestReply("няма нищо"), /no JSON object/);
  // The failure seen in production: a straight quote closes the string early.
  assert.throws(
    () => parseDigestReply('{"lead": "категорията „релаксиращи напитки" расте", "items": []}'),
    /not JSON/,
  );
  assert.throws(() => parseDigestReply('{"items": []}'), /missing lead\/items/);
  assert.throws(() => parseDigestReply('{"lead": "x"}'), /missing lead\/items/);
});

// Structured outputs need every object closed and every property required.
test("the schema is strict enough for structured outputs", () => {
  const walk = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    const n = node as Record<string, unknown>;
    if (n.type === "object") {
      assert.equal(n.additionalProperties, false, "object must set additionalProperties: false");
      const props = Object.keys((n.properties ?? {}) as object).sort();
      const required = [...((n.required ?? []) as string[])].sort();
      assert.deepEqual(required, props, "every property must be required");
    }
    for (const v of Object.values(n)) walk(v);
  };
  walk(DIGEST_SCHEMA);
});

test("the schema asks for exactly the fields the digest reads", () => {
  const top = DIGEST_SCHEMA.properties;
  assert.deepEqual(Object.keys(top).sort(), ["items", "lead"]);
  const item = top.items.items.properties;
  assert.deepEqual(Object.keys(item).sort(), ["category", "i", "summary_bg", "title_bg"]);
  assert.deepEqual([...item.category.enum], [...DIGEST_CATEGORIES]);
  assert.equal(item.i.type, "integer");
});
