import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Store } from "../src/store.ts";

describe("Store versioning", () => {
  it("accepts a new context and counts it", () => {
    const s = new Store();
    assert.deepEqual(s.put("merchant", "m1", 1, { a: 1 }), { ok: true });
    assert.equal(s.counts().merchant, 1);
    assert.deepEqual(s.merchant("m1"), { a: 1 });
  });

  it("treats the same version as an idempotent no-op", () => {
    const s = new Store();
    s.put("merchant", "m1", 1, { a: 1 });
    assert.deepEqual(s.put("merchant", "m1", 1, { a: 2 }), { ok: true });
    assert.deepEqual(s.merchant("m1"), { a: 1 });
  });

  it("replaces on a higher version and rejects a stale one", () => {
    const s = new Store();
    s.put("merchant", "m1", 1, { a: 1 });
    s.put("merchant", "m1", 3, { a: 3 });
    assert.deepEqual(s.put("merchant", "m1", 2, { a: 2 }), { ok: false, current: 3 });
    assert.deepEqual(s.merchant("m1"), { a: 3 });
  });

  it("clear() wipes contexts and conversation state", () => {
    const s = new Store();
    s.put("category", "dentists", 1, {});
    s.sentKeys.set("k", "t");
    s.optedOut.add("m:m1");
    s.clear();
    assert.deepEqual(s.counts(), { category: 0, merchant: 0, customer: 0, trigger: 0 });
    assert.equal(s.sentKeys.size, 0);
    assert.equal(s.optedOut.size, 0);
  });
});
