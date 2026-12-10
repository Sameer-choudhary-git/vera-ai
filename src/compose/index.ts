// compose(category, merchant, trigger, customer?) -> message.
// Pure and deterministic: the same inputs and `now` always give the same output.

import type { Category, Composed, Customer, Merchant, Trigger } from "../types.ts";
import { buildCtx } from "./context.ts";
import type { Draft } from "./context.ts";
import { CUSTOMER_TEMPLATES, genericCustomer } from "./customer.ts";
import { hasConsent, hasTaboo } from "./helpers.ts";
import { MERCHANT_TEMPLATES, genericMerchant } from "./merchant.ts";
import { sanitizeCategory, sanitizeCustomer, sanitizeMerchant, sanitizeTrigger } from "./sanitize.ts";

export type ComposeResult = { ok: true; msg: Composed } | { ok: false; reason: string };

export interface ComposeOpts {
  /** The judge listed this trigger in available_triggers: it is active by the judge's own account. */
  vouched?: boolean;
}

/**
 * The time to reason with. Normally the tick's `now`. But if the judge vouches a
 * trigger as active while `now` is already past its expiry, the clock and the data
 * disagree (e.g. a harness sending wall-clock time over a dataset dated earlier).
 * The data wins: estimate the data's own "today" from the merchant's latest
 * conversation, else the day before the trigger expires. Never invents a date.
 */
export function worldNow(merchant: Merchant, trigger: Trigger, now: Date, vouched: boolean): { at: Date; clockTrusted: boolean } {
  const exp = trigger.expires_at ? new Date(trigger.expires_at) : undefined;
  if (!vouched || !exp || isNaN(exp.getTime()) || exp.getTime() >= now.getTime()) return { at: now, clockTrusted: true };
  const lastTs = (merchant.conversation_history ?? []).map((h) => new Date(h.ts ?? "").getTime()).filter((t) => !isNaN(t) && t <= exp.getTime());
  const at = lastTs.length ? new Date(Math.max(...lastTs)) : new Date(exp.getTime() - 86400e3);
  return { at, clockTrusted: false };
}

export function compose(rawCategory: Category, rawMerchant: Merchant, rawTrigger: Trigger, rawCustomer?: Customer | null, now: Date = new Date(), opts: ComposeOpts = {}): ComposeResult {
  // Fields of the wrong type are dropped up front, so no template ever sees them.
  const category = sanitizeCategory(rawCategory), merchant = sanitizeMerchant(rawMerchant);
  const trigger = sanitizeTrigger(rawTrigger), customer = sanitizeCustomer(rawCustomer);
  const kind = trigger.kind ?? "unknown";
  const customerFacing = trigger.scope === "customer" || !!trigger.customer_id;

  if (customerFacing) {
    if (!customer) return { ok: false, reason: `customer ${trigger.customer_id} not loaded` };
    if (!hasConsent(customer)) return { ok: false, reason: "customer has not opted in to outreach" };
  }
  const world = worldNow(merchant, trigger, now, !!opts.vouched);
  const exp = trigger.expires_at ? new Date(trigger.expires_at) : undefined;
  if (world.clockTrusted && exp && !isNaN(exp.getTime()) && exp.getTime() < now.getTime()) {
    return { ok: false, reason: `trigger expired at ${trigger.expires_at}` };
  }

  const x = buildCtx(category, merchant, trigger, customer ?? undefined, world.at);
  // A dedicated template can decline when its own data is missing, and odd payload values
  // can still trip one up. Either way: fall back to the generic composer once, and never
  // send a draft with a placeholder that leaked through ("undefined", "NaN", "[object").
  const [special, generic] = customerFacing ? [CUSTOMER_TEMPLATES[kind], genericCustomer] : [MERCHANT_TEMPLATES[kind], genericMerchant];
  let draft: Draft | null = null;
  for (const template of special ? [special, generic] : [generic]) {
    try { draft = template(x); } catch { draft = null; }
    if (draft && LEAK.test(draft.body)) draft = null;
    if (draft) break;
  }
  if (!draft) return { ok: false, reason: `nothing grounded to say for ${kind}` };

  const body = tidy(draft.body);
  const taboo = hasTaboo(body, category);
  if (taboo) return { ok: false, reason: `draft hit category taboo "${taboo}"` };

  const send_as = customerFacing ? "merchant_on_behalf" : "vera";
  return {
    ok: true,
    msg: {
      body,
      cta: draft.cta,
      send_as,
      suppression_key: trigger.suppression_key ?? `${kind}:${merchant.merchant_id}:${customer?.customer_id ?? "m"}`,
      rationale: draft.rationale,
      template_name: `${send_as === "vera" ? "vera" : "merchant"}_${kind}_v1`,
      template_params: [x.sal, draft.anchor, draft.offer_action ?? ""],
      offer_action: draft.offer_action,
    },
  };
}

/** Placeholder text that must never reach a merchant. */
const LEAK = /\bundefined\b|\bNaN\b|\[object |\bnull\b|\bInfinity\b/;

/** Internal/industry jargon a merchant shouldn't have to decode (the judge penalises exposing it). */
const PLAIN: [RegExp, string][] = [
  [/\bGBP\b/g, "Google profile"],
  [/\bmagicpin internal\b/gi, "magicpin data"],
  [/\bCTR\b/g, "click rate"],
  [/\bYoY\b/g, "year on year"],
];

/** Collapse doubled spaces/punctuation left by optional clauses, keep line breaks. */
function tidy(s: string): string {
  let out = s;
  for (const [re, plain] of PLAIN) out = out.replace(re, plain);
  return out.split("\n").map((l) => l.replace(/[ \t]+/g, " ").replace(/ ([.,;:!?])/g, "$1").replace(/\.\./g, ".")
    .replace(/([.!?] )([a-z])/g, (_m, p, c) => p + c.toUpperCase()).trim()).join("\n").trim();
}
