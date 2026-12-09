// Builds submission.jsonl (challenge brief §7.2): one line per canonical test pair,
// {test_id, body, cta, send_as, suppression_key, rationale}, straight from compose().
// Usage: node scripts/build-submission.ts <expanded-dir> [out.jsonl] [now-iso]
//   e.g. node scripts/build-submission.ts ../pack/expanded submission.jsonl
// Deterministic: same inputs and clock -> byte-identical file.

import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compose } from "../src/compose/index.ts";

const dir = process.argv[2] ?? "../pack/expanded";
const out = process.argv[3] ?? "submission.jsonl";
const NOW = new Date(process.argv[4] ?? "2026-12-09T10:00:00Z"); // fixed, so the file is reproducible; expired triggers use the dataset timeline

const load = (f: string) => JSON.parse(readFileSync(join(dir, f), "utf8"));
const byId = <T>(sub: string, key: string) => new Map<string, T>(
  readdirSync(join(dir, sub)).map((f) => { const x = load(join(sub, f)); return [x[key], x]; }));

const categories = byId<any>("categories", "slug");
const merchants = byId<any>("merchants", "merchant_id");
const customers = byId<any>("customers", "customer_id");
const triggers = byId<any>("triggers", "id");
const pairs: { test_id: string; trigger_id: string; merchant_id: string; customer_id: string | null }[] = load("test_pairs.json").pairs;

const lines: string[] = [];
let skipped = 0;
for (const p of pairs) {
  const t = triggers.get(p.trigger_id), m = merchants.get(p.merchant_id);
  const c = categories.get(m?.category_slug);
  const cu = p.customer_id ? customers.get(p.customer_id) : undefined;
  if (!t || !m || !c) throw new Error(`${p.test_id}: missing context (${p.trigger_id} / ${p.merchant_id})`);
  const r = compose(c, m, t, cu, NOW, { vouched: true });
  if (r.ok) {
    const { body, cta, send_as, suppression_key, rationale } = r.msg;
    lines.push(JSON.stringify({ test_id: p.test_id, body, cta, send_as, suppression_key, rationale }));
  } else {
    // Restraint is a valid answer (e.g. no customer consent): say so instead of inventing a message.
    skipped++;
    lines.push(JSON.stringify({ test_id: p.test_id, body: "", cta: "none", send_as: cu ? "merchant_on_behalf" : "vera",
      suppression_key: t.suppression_key ?? t.id, rationale: `Deliberately not sent: ${r.reason}` }));
  }
}
writeFileSync(out, lines.join("\n") + "\n", "utf8");
console.log(`wrote ${lines.length} lines to ${out} (${skipped} deliberately not sent)`);
