// Exercises the five /v1 endpoints the way the judge harness calls them.
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { createApp } from "../src/app.ts";
import { NOW, category, customer, merchant, perfDip, recallDue } from "./fixtures.ts";

const server = createApp();
let base = "";
const call = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, json: (await r.json()) as any };
};
const push = (scope: string, context_id: string, version: number, payload: unknown) =>
  call("POST", "/v1/context", { scope, context_id, version, payload, delivered_at: NOW });

describe("HTTP API", () => {
  before(async () => {
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    await call("POST", "/v1/teardown");
  });
  after(() => new Promise<void>((ok) => { server.closeAllConnections(); server.close(() => ok()); }));

  it("GET /v1/healthz reports ok and empty contexts", async () => {
    const r = await call("GET", "/v1/healthz");
    assert.equal(r.status, 200);
    assert.equal(r.json.status, "ok");
    assert.deepEqual(r.json.contexts_loaded, { category: 0, merchant: 0, customer: 0, trigger: 0 });
  });

  it("GET /v1/metadata describes the bot", async () => {
    const r = await call("GET", "/v1/metadata");
    assert.equal(r.status, 200);
    assert.ok(r.json.team_name);
    assert.ok(r.json.approach);
  });

  it("POST /v1/context validates input and versions", async () => {
    assert.equal((await push("planet", "x", 1, {})).status, 400);
    assert.equal((await push("merchant", "x", 1.5, {})).status, 400);
    assert.equal((await push("category", "dentists", 1, category)).json.accepted, true);
    assert.equal((await push("merchant", merchant.merchant_id!, 2, merchant)).status, 200);
    const stale = await push("merchant", merchant.merchant_id!, 1, merchant);
    assert.equal(stale.status, 409);
    assert.equal(stale.json.current_version, 2);
  });

  it("POST /v1/tick sends each trigger once (suppression)", async () => {
    await push("customer", customer.customer_id!, 1, customer);
    await push("trigger", perfDip.id!, 1, perfDip);
    await push("trigger", recallDue.id!, 1, recallDue);
    const first = await call("POST", "/v1/tick", { now: NOW, available_triggers: [perfDip.id, recallDue.id] });
    assert.equal(first.status, 200);
    assert.equal(first.json.actions.length, 2);
    for (const a of first.json.actions) {
      for (const k of ["conversation_id", "merchant_id", "send_as", "trigger_id", "body", "cta", "suppression_key", "rationale"]) assert.ok(k in a, `action has ${k}`);
    }
    const again = await call("POST", "/v1/tick", { now: NOW, available_triggers: [perfDip.id, recallDue.id] });
    assert.equal(again.json.actions.length, 0);
  });

  it("POST /v1/reply requires conversation_id and message", async () => {
    assert.equal((await call("POST", "/v1/reply", { message: "hi" })).status, 400);
    const r = await call("POST", "/v1/reply", { conversation_id: "conv_1", merchant_id: merchant.merchant_id, message: "STOP", turn_number: 2 });
    assert.equal(r.json.action, "end");
  });

  it("rejects malformed JSON with 400 and unknown routes with 404", async () => {
    const bad = await fetch(base + "/v1/tick", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{not json" });
    assert.equal(bad.status, 400);
    assert.equal((await call("GET", "/v1/nope")).status, 404);
  });

  it("POST /v1/teardown resets all state", async () => {
    await call("POST", "/v1/teardown");
    const r = await call("GET", "/v1/healthz");
    assert.deepEqual(r.json.contexts_loaded, { category: 0, merchant: 0, customer: 0, trigger: 0 });
  });
});
