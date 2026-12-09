// Small synthetic contexts for the unit tests. Invented data in the same shape as
// the challenge's contexts, so the tests run in CI without the challenge pack.

import type { Category, Customer, Merchant, Trigger } from "../src/types.ts";

export const NOW = "2026-04-26T10:30:00Z";

export const category: Category = {
  slug: "dentists",
  voice: { tone: "peer_clinical", code_mix: "hindi_english_natural", vocab_taboo: ["guaranteed", "miracle"] },
  offer_catalog: [{ id: "cat_1", title: "Dental Cleaning @ ₹299", audience: "new_patients" }],
  peer_stats: { avg_views_30d: 1800, avg_calls_30d: 12, avg_ctr: 0.03, retention_6mo_pct: 0.42 },
  digest: [{ id: "d_1", kind: "research", title: "Fluoride varnish cuts caries in adults", source: "Test Journal 2026", trial_n: 1200, summary: "A trial found a 30% drop in new caries.", actionable: "Offer varnish to high-risk adults." }],
  seasonal_beats: [{ month_range: "Apr-Jun", note: "summer sensitivity complaints rise" }],
};

export const merchant: Merchant = {
  merchant_id: "m_test_dentist",
  category_slug: "dentists",
  identity: { name: "Smile Care Clinic", city: "Pune", locality: "Baner", verified: true, languages: ["en"], owner_first_name: "Asha" },
  subscription: { status: "active", plan: "Pro", days_remaining: 40 },
  performance: { views: 2000, calls: 10, directions: 30, ctr: 0.02, leads: 6, delta_7d: { views_pct: -0.1, calls_pct: -0.4 } },
  offers: [{ id: "o_1", title: "Dental Cleaning @ ₹299", status: "active" }],
  conversation_history: [{ ts: "2026-04-20T09:00:00Z", from: "vera", body: "Profile audit done.", engagement: "merchant_replied" }],
  signals: ["ctr_below_peer_median", "stale_posts:20d"],
  review_themes: [{ theme: "gentle_treatment", sentiment: "pos", occurrences_30d: 5, common_quote: "very gentle" }],
};

export const customer: Customer = {
  customer_id: "c_test_ravi",
  merchant_id: "m_test_dentist",
  identity: { name: "Ravi", language_pref: "en" },
  relationship: { last_visit: "2025-10-20", visits_total: 3, services_received: ["cleaning"] },
  preferences: { reminder_opt_in: true },
  consent: { opted_in_at: "2025-10-20", scope: ["recall_reminders"] },
};

export const perfDip: Trigger = {
  id: "trg_perf_dip", scope: "merchant", kind: "perf_dip", merchant_id: "m_test_dentist", customer_id: null,
  payload: { metric: "calls", delta_pct: -0.4, window: "7d", vs_baseline: 10 },
  urgency: 4, suppression_key: "perf_dip:m_test_dentist:w17", expires_at: "2026-05-10T00:00:00Z",
};

export const recallDue: Trigger = {
  id: "trg_recall", scope: "customer", kind: "recall_due", merchant_id: "m_test_dentist", customer_id: "c_test_ravi",
  payload: { service_due: "6_month_cleaning", last_service_date: "2025-10-20", due_date: "2026-04-20",
    available_slots: [{ iso: "2026-04-28T18:00:00+05:30", label: "Tue 28 Apr, 6pm" }, { iso: "2026-04-29T17:00:00+05:30", label: "Wed 29 Apr, 5pm" }] },
  urgency: 3, suppression_key: "recall:c_test_ravi:6mo", expires_at: "2026-05-30T00:00:00Z",
};

/** A kind no template knows, to exercise the generic fallback. */
export const unknownKind: Trigger = {
  id: "trg_unknown", scope: "merchant", kind: "brand_new_signal", merchant_id: "m_test_dentist", customer_id: null,
  payload: { searches_nearby: 140 }, urgency: 2, suppression_key: "new:m_test_dentist", expires_at: "2026-05-10T00:00:00Z",
};

export const expired: Trigger = { ...perfDip, id: "trg_expired", suppression_key: "expired:1", expires_at: "2026-04-01T00:00:00Z" };
