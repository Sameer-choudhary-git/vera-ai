// Loose shapes for the four context layers. The judge may add or drop fields,
// so everything is optional and every reader must tolerate missing data.

export type Json = Record<string, any>;

export type Scope = "category" | "merchant" | "customer" | "trigger";
export const SCOPES: readonly Scope[] = ["category", "merchant", "customer", "trigger"];

export type Cta = "binary_yes_stop" | "open_ended" | "multi_choice_slot" | "none";
export type SendAs = "vera" | "merchant_on_behalf";

export interface Category extends Json {
  slug?: string;
  voice?: { tone?: string; code_mix?: string; vocab_taboo?: string[]; vocab_allowed?: string[] };
  offer_catalog?: { id?: string; title?: string; value?: string; audience?: string; type?: string }[];
  peer_stats?: Json;
  digest?: DigestItem[];
  patient_content_library?: { id?: string; title?: string; body?: string }[];
  seasonal_beats?: { month_range?: string; note?: string }[];
  trend_signals?: { query?: string; delta_yoy?: number; segment_age?: string }[];
}

export interface DigestItem extends Json {
  id?: string;
  kind?: string;
  title?: string;
  source?: string;
  summary?: string;
  actionable?: string;
  trial_n?: number;
  patient_segment?: string;
  date?: string;
  credits?: number;
}

export interface Merchant extends Json {
  merchant_id?: string;
  category_slug?: string;
  identity?: { name?: string; city?: string; locality?: string; verified?: boolean; languages?: string[]; owner_first_name?: string };
  subscription?: { status?: string; plan?: string; days_remaining?: number | null; days_since_expiry?: number | null };
  performance?: { views?: number; calls?: number; directions?: number; ctr?: number; leads?: number; delta_7d?: Record<string, number> };
  offers?: { id?: string; title?: string; status?: string }[];
  conversation_history?: { ts?: string; from?: string; body?: string; engagement?: string }[];
  customer_aggregate?: Record<string, number>;
  signals?: string[];
  review_themes?: { theme?: string; sentiment?: string; occurrences_30d?: number; common_quote?: string }[];
}

export interface Customer extends Json {
  customer_id?: string;
  merchant_id?: string;
  identity?: { name?: string; language_pref?: string; age_band?: string; senior_citizen?: boolean };
  relationship?: { first_visit?: string; last_visit?: string; visits_total?: number; services_received?: string[]; favourite_dish?: string };
  state?: string;
  preferences?: Json;
  consent?: { opted_in_at?: string | null; scope?: string[] };
}

export interface Trigger extends Json {
  id?: string;
  scope?: "merchant" | "customer";
  kind?: string;
  source?: string;
  merchant_id?: string;
  customer_id?: string | null;
  payload?: Json;
  urgency?: number;
  suppression_key?: string;
  expires_at?: string;
}

export interface Composed {
  body: string;
  cta: Cta;
  send_as: SendAs;
  suppression_key: string;
  rationale: string;
  template_name: string;
  template_params: string[];
  /** What Vera offered to do; used to act immediately when the merchant says yes. */
  offer_action?: string;
}
