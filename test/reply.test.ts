import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { handleReply } from "../src/reply.ts";
import { store } from "../src/store.ts";
import { category, merchant } from "./fixtures.ts";

const mid = merchant.merchant_id!;
const reply = (conversation_id: string, message: string) => handleReply({ conversation_id, merchant_id: mid, message, turn_number: 2 });

describe("handleReply()", () => {
  beforeEach(() => {
    store.clear();
    store.put("category", "dentists", 1, category);
    store.put("merchant", mid, 1, merchant);
  });

  it("ends the conversation on opt-out", () => {
    assert.equal(reply("c1", "Please stop messaging me").action, "end");
  });

  it("answers a WhatsApp auto-reply once, then backs off", () => {
    const auto = "Thank you for contacting us! Our team will respond shortly.";
    assert.equal(reply("c2", auto).action, "send");
    assert.notEqual(reply("c2", auto).action, "send");
  });

  it("apologises once to hostility and offers STOP", () => {
    const r = reply("c3", "this is useless spam");
    assert.equal(r.action, "send");
    assert.match("body" in r ? r.body : "", /STOP/);
  });

  it("declines off-topic requests", () => {
    const r = reply("c4", "can you help me file my GST?");
    assert.equal(r.action, "send");
  });

  it("acts immediately when the merchant commits", () => {
    const r = reply("c5", "Ok lets do it");
    assert.equal(r.action, "send");
  });

  it("waits when the merchant is busy", () => {
    const r = reply("c6", "busy right now, talk later");
    assert.equal(r.action, "wait");
    assert.ok("wait_seconds" in r && r.wait_seconds > 0);
  });

  it("never repeats the same body in one conversation", () => {
    const bodies = ["what is this about?", "how does it work?", "and the cost?"]
      .map((q) => reply("c7", q)).flatMap((r) => ("body" in r ? [r.body] : []));
    assert.equal(new Set(bodies).size, bodies.length);
  });
});

describe("handleReply() deliverables", () => {
  beforeEach(() => {
    store.clear();
    store.put("category", "dentists", 1, category);
    store.put("merchant", mid, 1, { ...merchant, review_themes: [{ theme: "gentle_treatment", sentiment: "pos", occurrences_30d: 5, common_quote: "very gentle with kids" }] });
    store.conversations.set("c8", { id: "c8", merchant_id: mid, customer_id: null, trigger_id: null, trigger_kind: "perf_dip", send_as: "vera",
      turns: [], offer_action: "3 fresh Google posts", autoReplyCount: 0, hostileCount: 0, actionDone: false, ended: false });
  });

  it("delivers as many post drafts as it offered", () => {
    const r = reply("c8", "ok lets do it");
    assert.equal(r.action, "send");
    const body = "body" in r ? r.body : "";
    assert.match(body, /1\) .*\n\n2\) .*\n\n3\) /s);
  });

  it("does not claim the work is free when the merchant objects to price", () => {
    const r = reply("c8", "too expensive for me");
    assert.doesNotMatch("body" in r ? r.body : "", /free|no extra charge|included/i);
  });
});

describe("handleReply() customer bookings", () => {
  beforeEach(() => {
    store.clear();
    store.put("category", "dentists", 1, category);
    store.put("merchant", mid, 1, merchant);
    store.put("trigger", "trg_recall", 1, { id: "trg_recall", kind: "recall_due", payload: { available_slots: [{ label: "Tue 28 Apr, 6pm" }, { label: "Wed 29 Apr, 5pm" }] } });
    store.conversations.set("cb", { id: "cb", merchant_id: mid, customer_id: "c1", trigger_id: "trg_recall", trigger_kind: "recall_due",
      send_as: "merchant_on_behalf", turns: [], offer_action: "booking the slot", autoReplyCount: 0, hostileCount: 0, actionDone: false, ended: false });
  });
  const say = (message: string) => handleReply({ conversation_id: "cb", merchant_id: mid, customer_id: "c1", from_role: "customer", message });

  it("confirms once, handles a slot change, and never repeats itself", () => {
    const first = say("2");
    assert.match("body" in first ? first.body : "", /Confirmed for Wed 29 Apr, 5pm/);
    const change = say("1");
    assert.match("body" in change ? change.body : "", /Changed to Tue 28 Apr, 6pm/);
    const again = say("yes");
    assert.match("body" in again ? again.body : "", /all set for Tue 28 Apr, 6pm/);
    assert.equal(say("yes").action, "end");
  });
});
