import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { compose } from "../src/compose/index.ts";
import type { Trigger } from "../src/types.ts";
import { NOW, category, customer, expired, merchant, perfDip, recallDue, unknownKind } from "./fixtures.ts";

const now = new Date(NOW);
const ok = (t: Trigger, cu = customer) => {
  const r = compose(category, merchant, t, cu, now);
  assert.ok(r.ok, `expected a message, got: ${!r.ok && r.reason}`);
  return r.msg;
};

describe("compose()", () => {
  it("is deterministic for the same inputs", () => {
    for (const t of [perfDip, recallDue, unknownKind]) {
      assert.deepEqual(compose(category, merchant, t, customer, now), compose(category, merchant, t, customer, now));
    }
  });

  it("grounds a perf dip in the trigger and the merchant's own numbers", () => {
    const m = ok(perfDip);
    assert.match(m.body, /^Dr\. Asha,/);
    assert.match(m.body, /40%/);
    assert.match(m.body, /2,000/);
    assert.equal(m.send_as, "vera");
    assert.equal(m.cta, "binary_yes_stop");
    assert.equal(m.suppression_key, perfDip.suppression_key);
  });

  it("sends customer recalls as the merchant, offering the real slots", () => {
    const m = ok(recallDue);
    assert.equal(m.send_as, "merchant_on_behalf");
    assert.equal(m.cta, "multi_choice_slot");
    assert.match(m.body, /Tue 28 Apr, 6pm/);
    assert.match(m.body, /Wed 29 Apr, 5pm/);
  });

  it("falls back to a grounded generic message for unknown trigger kinds", () => {
    const m = ok(unknownKind);
    assert.match(m.body, /searches nearby 140/);
    assert.doesNotMatch(m.body, /, [A-Z][a-z]+ new signal/, "no capital letter mid-sentence");
  });

  it("skips expired triggers", () => {
    const r = compose(category, merchant, expired, customer, now);
    assert.equal(r.ok, false);
  });

  it("skips customers who have not opted in", () => {
    const r = compose(category, merchant, recallDue, { ...customer, preferences: { reminder_opt_in: false } }, now);
    assert.deepEqual(r, { ok: false, reason: "customer has not opted in to outreach" });
  });

  it("blocks a draft that contains a category taboo word", () => {
    const strict = { ...category, voice: { ...category.voice, vocab_taboo: ["Smile Care"] } };
    const r = compose(strict, merchant, recallDue, customer, now);
    assert.equal(r.ok, false);
    assert.match(!r.ok ? r.reason : "", /taboo/);
  });

  it("never leaks undefined, NaN or internal jargon", () => {
    for (const t of [perfDip, recallDue, unknownKind]) {
      const { body } = ok(t);
      assert.doesNotMatch(body, /undefined|NaN|null|\bCTR\b|\bGBP\b/);
    }
  });
});

describe("compose() with malformed contexts", () => {
  it("never throws or leaks placeholders when fields are missing or mistyped", () => {
    const broken = [
      { ...merchant, performance: { views: "lots", calls: -3, ctr: null }, offers: {}, signals: "x", review_themes: [null, 5] },
      { ...merchant, identity: null, conversation_history: "none", subscription: [] },
      { merchant_id: "m_test_dentist" },
    ];
    for (const m of broken) for (const t of [perfDip, recallDue, unknownKind]) {
      const r = compose(category, m as any, t, customer, now);
      if (r.ok) assert.doesNotMatch(r.msg.body, /undefined|NaN|\[object|null|-3/);
    }
  });

  it("treats an invalid date as missing instead of printing it", () => {
    const fest = { ...perfDip, id: "f", kind: "festival_upcoming", payload: { festival: "Diwali", date: "2026-13-45" } };
    const r = compose(category, merchant, fest, null, now);
    if (r.ok) assert.doesNotMatch(r.msg.body, /2026-13-45/);
  });
});
