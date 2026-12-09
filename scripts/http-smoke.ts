// HTTP smoke test against a running bot, following the judge harness flow.
// Usage: node scripts/http-smoke.ts <bot-url> <expanded-dataset-dir>

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const BOT = (process.argv[2] ?? "http://localhost:8080").replace(/\/$/, "");
const DIR = process.argv[3] ?? "../pack/expanded";
let failures = 0;
const check = (ok: boolean, label: string) => { console.log(`${ok ? "PASS" : "FAIL"}  ${label}`); if (!ok) failures++; };

async function call(method: string, path: string, body?: unknown) {
  const t0 = performance.now();
  const r = await fetch(BOT + path, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json() as any, ms: Math.round(performance.now() - t0) };
}
const push = (scope: string, id: string, version: number, payload: unknown) =>
  call("POST", "/v1/context", { scope, context_id: id, version, payload, delivered_at: new Date().toISOString() });
const loadDir = (sub: string) => readdirSync(join(DIR, sub)).map((f) => JSON.parse(readFileSync(join(DIR, sub, f), "utf8")));

const h = await call("GET", "/v1/healthz");
check(h.status === 200 && h.json.status === "ok", `healthz (${h.ms}ms)`);
const md = await call("GET", "/v1/metadata");
check(md.status === 200 && !!md.json.team_name, "metadata");

// Warmup: base dataset
const cats = loadDir("categories"), merchants = loadDir("merchants"), customers = loadDir("customers"), triggers = loadDir("triggers");
let maxMs = 0;
for (const c of cats) maxMs = Math.max(maxMs, (await push("category", c.slug, 1, c)).ms);
for (const m of merchants) maxMs = Math.max(maxMs, (await push("merchant", m.merchant_id, 1, m)).ms);
for (const c of customers) maxMs = Math.max(maxMs, (await push("customer", c.customer_id, 1, c)).ms);
const h2 = await call("GET", "/v1/healthz");
check(h2.json.contexts_loaded.category === 5 && h2.json.contexts_loaded.merchant === 50 && h2.json.contexts_loaded.customer === 200, `255 base contexts loaded (slowest push ${maxMs}ms)`);

// Versioning
const same = await push("category", "dentists", 1, cats[0]);
check(same.status === 200 && same.json.accepted === true, "re-posting same version is a no-op 200");
const up = await push("merchant", merchants[0].merchant_id, 2, { ...merchants[0], performance: { ...merchants[0].performance, views: 9999 } });
check(up.status === 200, "higher version accepted");
const stale = await push("merchant", merchants[0].merchant_id, 1, merchants[0]);
check(stale.status === 409 && stale.json.reason === "stale_version" && stale.json.current_version === 2, "lower version -> 409 stale_version");
const bad = await call("POST", "/v1/context", { scope: "nope", context_id: "x", version: 1, payload: {} });
check(bad.status === 400 && bad.json.reason === "invalid_scope", "bad scope -> 400");

// Test window: push all triggers, tick in batches of 5
for (const t of triggers) await push("trigger", t.id, 1, t);
let total = 0, slowestTick = 0;
const convs: any[] = [];
for (let i = 0; i < triggers.length; i += 5) {
  const ids = triggers.slice(i, i + 5).map((t) => t.id);
  const r = await call("POST", "/v1/tick", { now: "2026-04-26T10:30:00Z", available_triggers: ids });
  slowestTick = Math.max(slowestTick, r.ms);
  if (r.status !== 200 || !Array.isArray(r.json.actions)) { check(false, `tick batch ${i / 5}`); continue; }
  for (const a of r.json.actions) {
    total++;
    const okShape = ["conversation_id", "merchant_id", "send_as", "trigger_id", "body", "cta", "suppression_key", "rationale"].every((k) => k in a) && a.body.length > 0;
    if (!okShape) check(false, `malformed action ${a.trigger_id}`);
    convs.push(a);
  }
}
check(total > 0, `ticks produced ${total} actions from ${triggers.length} triggers (slowest tick ${slowestTick}ms)`);
const again = await call("POST", "/v1/tick", { now: "2026-04-26T10:35:00Z", available_triggers: triggers.map((t) => t.id).slice(0, 20) });
// Triggers deferred by the one-message-per-merchant rule may go out now; nothing already sent may repeat.
const sentKeys = new Set(convs.map((a) => a.suppression_key));
const dupes = again.json.actions.filter((a: any) => sentKeys.has(a.suppression_key));
check(dupes.length === 0, `suppression: no repeat sends next tick (${again.json.actions.length} deferred triggers went out now)`);

// Replies
const mid = merchants[0].merchant_id;
const auto = "Thank you for contacting us! Our team will respond shortly.";
const seq: string[] = [];
for (let i = 1; i <= 4; i++) {
  const r = await call("POST", "/v1/reply", { conversation_id: `conv_auto_${i}`, merchant_id: mid, customer_id: null, from_role: "merchant", message: auto, received_at: new Date().toISOString(), turn_number: i + 1 });
  seq.push(r.json.action);
  if (r.json.action === "end") break;
}
check(seq.includes("end") && seq.length <= 3, `auto-reply hell -> ${seq.join(" > ")}`);

const intent = await call("POST", "/v1/reply", { conversation_id: "conv_intent_1", merchant_id: mid, customer_id: null, from_role: "merchant", message: "Ok lets do it. Whats next?", received_at: new Date().toISOString(), turn_number: 2 });
const b = String(intent.json.body ?? "").toLowerCase();
check(intent.json.action === "send" && /done|sending|draft|here|confirm|proceed|next/.test(b) && !/would you|do you|can you tell|what if|how about/.test(b), "intent transition -> action mode");

const hostile = await call("POST", "/v1/reply", { conversation_id: "conv_hostile", merchant_id: mid, customer_id: null, from_role: "merchant", message: "Stop messaging me. This is useless spam.", received_at: new Date().toISOString(), turn_number: 2 });
check(hostile.json.action === "end", "hostile + stop -> end");

const real = convs.find((a) => a.send_as === "vera");
if (real) {
  const r = await call("POST", "/v1/reply", { conversation_id: real.conversation_id, merchant_id: real.merchant_id, customer_id: null, from_role: "merchant", message: "Yes please go ahead", received_at: new Date().toISOString(), turn_number: 2 });
  check(r.json.action === "send" && r.json.body !== real.body, `follow-up on a real conversation (${real.trigger_id}) delivers next step`);
}

const malformed = await call("POST", "/v1/reply", { foo: 1 });
check(malformed.status === 400, "malformed reply -> 400, server stays up");
check((await call("GET", "/v1/healthz")).status === 200, "healthz still ok at the end");
console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
