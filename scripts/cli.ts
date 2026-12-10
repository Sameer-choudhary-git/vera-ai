// JSON-in/JSON-out bridge to the engine, used by bot.py and conversation_handlers.py
// (challenge brief §7.1 and §7.4). Reads one request from stdin, writes one result to stdout.
//
//   {"op": "compose", "category": {...}, "merchant": {...}, "trigger": {...}, "customer": {...}|null, "now"?: ISO}
//     -> {"body", "cta", "send_as", "suppression_key", "rationale"}
//   {"op": "respond", "state": {...}, "merchant_message": "..."}
//     -> {"action": "send"|"wait"|"end", "body"?, "cta"?, "wait_seconds"?, "rationale"}
//
// Deterministic: compose uses the same fixed clock as scripts/build-submission.ts, so
// bot.py reproduces submission.jsonl byte for byte.

import { compose } from "../src/compose/index.ts";
import { handleReply } from "../src/reply.ts";
import { store } from "../src/store.ts";

export const SUBMISSION_NOW = "2026-12-09T10:00:00Z";

const chunks: Buffer[] = [];
for await (const c of process.stdin) chunks.push(c as Buffer);
const req = JSON.parse(Buffer.concat(chunks).toString("utf8"));

function composeOp(r: any) {
  const res = compose(r.category, r.merchant, r.trigger, r.customer ?? undefined, new Date(r.now ?? SUBMISSION_NOW), { vouched: true });
  if (res.ok) {
    const { body, cta, send_as, suppression_key, rationale } = res.msg;
    return { body, cta, send_as, suppression_key, rationale };
  }
  // Restraint is a valid answer (no consent, nothing grounded to say): say so rather than invent.
  return { body: "", cta: "none", send_as: r.customer ? "merchant_on_behalf" : "vera",
    suppression_key: r.trigger?.suppression_key ?? r.trigger?.id ?? "", rationale: `Deliberately not sent: ${res.reason}` };
}

/**
 * Stateless entry for a stateful engine: load the contexts, open the conversation with
 * Vera's first message, then replay every earlier merchant turn in order before the new
 * one, so counters (auto-replies, objections, turn budget) are exactly as in a live chat.
 */
function respondOp(r: any) {
  const s = r.state ?? {};
  const m = s.merchant ?? {};
  if (s.category?.slug) store.put("category", s.category.slug, 1, s.category);
  if (m.merchant_id) store.put("merchant", m.merchant_id, 1, m);
  if (s.customer?.customer_id) store.put("customer", s.customer.customer_id, 1, s.customer);
  if (s.trigger?.id) store.put("trigger", s.trigger.id, 1, s.trigger);

  const turns: { from: string; body: string }[] = s.turns ?? [];
  const id = s.conversation_id ?? `conv_${m.merchant_id ?? "m"}_${s.trigger?.id ?? "t"}`;
  const firstReply = turns.findIndex((t) => t.from !== "bot" && t.from !== "vera");
  const opening = (firstReply < 0 ? turns : turns.slice(0, firstReply)).map((t) => ({ from: "bot" as const, body: t.body, at: s.started_at ?? SUBMISSION_NOW }));
  store.conversations.set(id, {
    id, merchant_id: m.merchant_id ?? null, customer_id: s.customer?.customer_id ?? null,
    trigger_id: s.trigger?.id ?? null, trigger_kind: s.trigger?.kind ?? null,
    send_as: s.customer ? "merchant_on_behalf" : "vera", turns: opening, offer_action: s.offer_action ?? null,
    autoReplyCount: 0, hostileCount: 0, actionDone: false, ended: false,
  });

  // What Vera offered in its opening message, so a "yes" delivers that exact thing.
  if (!s.offer_action && s.category && s.trigger) {
    const c = compose(s.category, m, s.trigger, s.customer ?? undefined, new Date(s.now ?? SUBMISSION_NOW), { vouched: true });
    if (c.ok) store.conversations.get(id)!.offer_action = c.msg.offer_action ?? null;
  }

  const from_role = s.customer ? "customer" : "merchant";
  const say = (message: string) => handleReply({ conversation_id: id, merchant_id: m.merchant_id, customer_id: s.customer?.customer_id ?? null,
    from_role, message, received_at: s.received_at });
  if (firstReply >= 0) for (const t of turns.slice(firstReply)) if (t.from !== "bot" && t.from !== "vera") say(t.body);
  return say(String(r.merchant_message ?? ""));
}

const out = req.op === "respond" ? respondOp(req) : composeOp(req);
process.stdout.write(JSON.stringify(out));
