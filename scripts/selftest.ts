// Offline self-test: loads the seed dataset into the store, runs one tick over
// every seed trigger, prints each message, checks determinism, then replays
// the judge's conversation scenarios. Usage: node scripts/selftest.ts <dataset-dir> [now-iso]

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { compose } from "../src/compose/index.ts";
import { handleReply } from "../src/reply.ts";
import { store } from "../src/store.ts";
import { handleTick } from "../src/tick.ts";

const dir = process.argv[2] ?? "../pack/dataset";
const NOW = process.argv[3] ?? "2026-04-26T10:30:00Z"; // the dataset's "today"
const QUIET = process.argv.includes("--quiet");
const load = (f: string) => JSON.parse(readFileSync(join(dir, f), "utf8"));
const loadDir = (sub: string) => readdirSync(join(dir, sub)).map((f) => load(join(sub, f)));

for (const c of loadDir("categories")) store.put("category", c.slug, 1, c);
let triggers: any[];
if (existsSync(join(dir, "merchants"))) { // expanded layout from generate_dataset.py
  for (const m of loadDir("merchants")) store.put("merchant", m.merchant_id, 1, m);
  for (const c of loadDir("customers")) store.put("customer", c.customer_id, 1, c);
  triggers = loadDir("triggers");
  if (existsSync(join(dir, "test_pairs.json"))) {
    const ids = new Set(load("test_pairs.json").pairs.map((p: any) => p.trigger_id));
    triggers = triggers.filter((t) => ids.has(t.id));
    console.log(`using the ${triggers.length} canonical test pairs`);
  }
} else {
  for (const m of load("merchants_seed.json").merchants) store.put("merchant", m.merchant_id, 1, m);
  for (const c of load("customers_seed.json").customers) store.put("customer", c.customer_id, 1, c);
  triggers = load("triggers_seed.json").triggers;
}
for (const t of triggers) store.put("trigger", t.id, 1, t);
console.log("loaded", store.counts(), "now =", NOW, "\n");

// Determinism: compose twice, compare.
let nondet = 0;
for (const t of triggers) {
  const m = store.merchant(t.merchant_id)!, c = store.category(m?.category_slug)!;
  if (!m || !c) continue;
  const a = JSON.stringify(compose(c, m, t, store.customer(t.customer_id), new Date(NOW)));
  const b = JSON.stringify(compose(c, m, t, store.customer(t.customer_id), new Date(NOW)));
  if (a !== b) { nondet++; console.log("NON-DETERMINISTIC:", t.id); }
}

// One trigger per tick so per-merchant limits don't hide anything.
let sent = 0;
for (const t of triggers) {
  const { actions, skipped } = handleTick(NOW, [t.id]);
  for (const a of actions) {
    sent++;
    console.log(`── ${t.id}  [${t.kind}] → ${a.send_as} · cta=${a.cta}`);
    console.log(a.body);
    console.log(`   rationale: ${a.rationale}\n`);
  }
  for (const [id, why] of Object.entries(skipped)) console.log(`── ${id}  SKIPPED: ${why}\n`);
}
console.log(`sent ${sent}/${triggers.length}, non-deterministic: ${nondet}`);
if (QUIET) process.exit(0);

// Conversation scenarios, mirroring judge_simulator.py
const mid = "m_001_drmeera_dentist_delhi";
console.log("\n== auto-reply hell");
for (let i = 1; i <= 4; i++) {
  const r = handleReply({ conversation_id: `conv_auto_${i}`, merchant_id: mid, message: "Thank you for contacting us! Our team will respond shortly.", turn_number: i + 1 });
  console.log(i, r.action, "body" in r ? r.body : "", "|", r.rationale);
  if (r.action === "end") break;
}
const say = (conv: string, msg: string, m = mid) => {
  const r = handleReply({ conversation_id: conv, merchant_id: m, message: msg, turn_number: 2 });
  console.log(`> ${msg}\n< [${r.action}] ${"body" in r ? r.body : ""}${"wait_seconds" in r ? r.wait_seconds + "s" : ""}\n`);
};
console.log("\n== intent transition (existing research conversation)");
const researchConv = `conv_${mid}_trg_001_research_digest_dentists`;
say(researchConv, "Interesting. Is this relevant for all my patients?");
say(researchConv, "Ok lets do it. Whats next?");
say(researchConv, "confirm");
console.log("== hostile then off-topic");
say("conv_hostile", "Stop messaging me. This is useless spam.");
say("conv_hostile2", "this is bakwas, total waste of time");
say("conv_hostile2", "can you also help me file my GST?");
console.log("== hinglish + later");
say("conv_hi", "Haan theek hai, kar do", "m_005_pizzajunction_restaurant_delhi");
say("conv_later", "busy right now, talk tomorrow");
console.log("== customer slot pick");
say("conv_m_001_drmeera_dentist_delhi_c_001_priya_for_m001_trg_003_recall_due_priya", "2");
