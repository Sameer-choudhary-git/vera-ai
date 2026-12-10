// Input hygiene for compose(). The judge may inject contexts after submission, and a
// field can arrive missing, null or with an unexpected type. Templates read fields
// loosely, so a known field of the wrong type is dropped here (as if absent) and
// arrays keep only elements of the right shape. Unknown fields pass through untouched,
// and well-formed contexts come out unchanged (same content, new objects).

import type { Category, Customer, Merchant, Trigger } from "../types.ts";

type Spec = "str" | "num" | "count" | "date" | "bool" | "strOrNull" | "any" | { obj: Record<string, Spec> } | { arr: Spec } | { rec: Spec };

/** "2026-13-45" looks like a date but isn't one: treat it as missing rather than print it. */
const DATE_LIKE = /^\d{4}-\d{2}-\d{2}/;
const badDate = (v: unknown) => typeof v === "string" && DATE_LIKE.test(v) && isNaN(new Date(v).getTime());

/** Free-form payloads: drop invalid dates at any depth, keep everything else. */
function cleanFree(v: unknown, depth = 0): unknown {
  if (badDate(v)) return undefined;
  if (depth > 4 || !v || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map((x) => cleanFree(x, depth + 1)).filter((x) => x !== undefined);
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) { const c = cleanFree(x, depth + 1); if (c !== undefined) out[k] = c; }
  return out;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Returns the cleaned value, or undefined to drop it. */
function clean(spec: Spec, v: unknown): unknown {
  if (v === undefined) return undefined;
  switch (spec) {
    case "any": return cleanFree(v);
    case "date": return typeof v === "string" && !isNaN(new Date(v).getTime()) ? v : undefined;
    case "count": return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined;
    case "str": return typeof v === "string" && !badDate(v) ? v : undefined;
    case "strOrNull": return v === null || (typeof v === "string" && !badDate(v)) ? v : undefined;
    case "num": return typeof v === "number" && Number.isFinite(v) ? v : undefined;
    case "bool": return typeof v === "boolean" ? v : undefined;
  }
  if ("arr" in spec) {
    if (!Array.isArray(v)) return undefined;
    return v.map((x) => clean(spec.arr, x)).filter((x) => x !== undefined && !(isObj(x) && Object.keys(x).length === 0));
  }
  if (!isObj(v)) return undefined;
  if ("rec" in spec) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) { const c = clean(spec.rec, x); if (c !== undefined) out[k] = c; }
    return out;
  }
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) {
    if (!(k in spec.obj)) { out[k] = x; continue; } // unknown field: keep as-is
    const c = clean(spec.obj[k], x);
    if (c !== undefined) out[k] = c;
  }
  return out;
}

const S = "str" as const, N = "num" as const, B = "bool" as const, C = "count" as const, D = "date" as const;
const strs = { arr: S } as const;
const obj = (o: Record<string, Spec>): Spec => ({ obj: o });
const arrOf = (o: Record<string, Spec>): Spec => ({ arr: obj(o) });

const MERCHANT = obj({
  merchant_id: S, category_slug: S,
  identity: obj({ name: S, city: S, locality: S, verified: B, languages: strs, owner_first_name: S, place_id: S, established_year: N }),
  subscription: obj({ status: S, plan: S, days_remaining: C, days_since_expiry: C, renewed_at: D }),
  performance: obj({ window_days: C, views: C, calls: C, directions: C, ctr: C, leads: C, delta_7d: { rec: N } }),
  offers: arrOf({ id: S, title: S, status: S, started: D, ended: D }),
  conversation_history: arrOf({ ts: D, from: S, body: S, engagement: S }),
  customer_aggregate: { rec: C },
  signals: strs,
  review_themes: arrOf({ theme: S, sentiment: S, occurrences_30d: C, common_quote: S }),
});

const CATEGORY = obj({
  slug: S, display_name: S,
  voice: obj({ tone: S, register: S, code_mix: S, vocab_allowed: strs, vocab_taboo: strs, salutation_examples: strs, tone_examples: strs }),
  offer_catalog: arrOf({ id: S, title: S, value: S, audience: S, type: S }),
  peer_stats: { rec: "any" },
  digest: arrOf({ id: S, kind: S, title: S, source: S, summary: S, actionable: S, patient_segment: S, date: D, trial_n: C, credits: C }),
  patient_content_library: arrOf({ id: S, title: S, body: S }),
  seasonal_beats: arrOf({ month_range: S, note: S }),
  trend_signals: arrOf({ query: S, delta_yoy: N, segment_age: S }),
});

const CUSTOMER = obj({
  customer_id: S, merchant_id: S, state: S,
  identity: obj({ name: S, language_pref: S, age_band: S, senior_citizen: B }),
  relationship: obj({ first_visit: D, last_visit: D, visits_total: C, services_received: strs, favourite_dish: S, lifetime_value: C }),
  preferences: obj({ preferred_slots: S, reminder_opt_in: B, channel: S }),
  consent: obj({ opted_in_at: "strOrNull", scope: strs }),
});

const TRIGGER = obj({
  id: S, scope: S, kind: S, source: S, merchant_id: S, customer_id: "strOrNull",
  urgency: N, suppression_key: S, expires_at: D,
  payload: { rec: "any" }, // kind-specific; templates guard their own reads and the output is checked
});

export const sanitizeMerchant = (m: unknown) => (clean(MERCHANT, m) ?? {}) as Merchant;
export const sanitizeCategory = (c: unknown) => (clean(CATEGORY, c) ?? {}) as Category;
export const sanitizeTrigger = (t: unknown) => (clean(TRIGGER, t) ?? {}) as Trigger;
export const sanitizeCustomer = (c: unknown) => (c == null ? undefined : (clean(CUSTOMER, c) as Customer | undefined));
