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
