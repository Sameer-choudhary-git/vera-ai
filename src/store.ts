import type { Category, Customer, Json, Merchant, Scope, Trigger } from "./types.ts";
import { SCOPES } from "./types.ts";
import { sanitizeCategory, sanitizeCustomer, sanitizeMerchant, sanitizeTrigger } from "./compose/sanitize.ts";

/** Every context is cleaned on the way in, so tick, reply and compose all read well-typed data. */
const SANITIZE: Record<Scope, (v: Json) => Json> = {
  category: sanitizeCategory, merchant: sanitizeMerchant, trigger: sanitizeTrigger, customer: (v) => sanitizeCustomer(v) ?? {},
};

interface Entry { version: number; payload: Json }

export interface Turn { from: "bot" | "merchant" | "customer"; body: string; at: string }

export interface Conversation {
  id: string;
  merchant_id: string | null;
  customer_id: string | null;
  trigger_id: string | null;
  trigger_kind: string | null;
  send_as: "vera" | "merchant_on_behalf";
  turns: Turn[];
  /** The concrete thing Vera offered to do in its last pitch. */
  offer_action: string | null;
  autoReplyCount: number;
  hostileCount: number;
  /** pushbacks (price, tried-before, no time) and off-topic asks so far; the second of either ends politely */
  objectionCount?: number;
  offTopicCount?: number;
  actionDone: boolean;
  /** customer bookings: the slot that was confirmed, so a repeat "yes" isn't confirmed twice */
  confirmedSlot?: string;
  ended: boolean;
}

/** In-memory state. The challenge allows memory as long as the process stays up. */
export class Store {
  private contexts = new Map<Scope, Map<string, Entry>>(SCOPES.map((s) => [s, new Map()]));
  conversations = new Map<string, Conversation>();
  /** suppression_key -> ISO time it was sent */
  sentKeys = new Map<string, string>();
  /** merchant_id -> last canned auto-reply text seen, to catch repeats across conversations */
  lastMerchantText = new Map<string, { text: string; count: number }>();
  /** trigger_id -> ticks left to retry a trigger held back because its recipient was busy */
  pending = new Map<string, number>();
  /** "m:<merchant_id>" / "c:<customer_id>" that asked us to stop: no more proactive sends */
  optedOut = new Set<string>();

  put(scope: Scope, id: string, version: number, payload: Json):
    { ok: true } | { ok: false; current: number } {
    const bucket = this.contexts.get(scope)!;
    const cur = bucket.get(id);
    if (cur && cur.version > version) return { ok: false, current: cur.version };
    if (cur && cur.version === version) return { ok: true }; // idempotent no-op
    bucket.set(id, { version, payload: SANITIZE[scope](payload) });
    return { ok: true };
  }

  get<T = Json>(scope: Scope, id: string | null | undefined): T | undefined {
    if (!id) return undefined;
    return this.contexts.get(scope)!.get(id)?.payload as T | undefined;
  }

  category(slug?: string | null) { return this.get<Category>("category", slug); }
  merchant(id?: string | null) { return this.get<Merchant>("merchant", id); }
  customer(id?: string | null) { return this.get<Customer>("customer", id); }
  trigger(id?: string | null) { return this.get<Trigger>("trigger", id); }

  counts() {
    const out: Record<string, number> = {};
    for (const s of SCOPES) out[s] = this.contexts.get(s)!.size;
    return out;
  }

  clear() {
    for (const s of SCOPES) this.contexts.get(s)!.clear();
    this.conversations.clear();
    this.sentKeys.clear();
    this.lastMerchantText.clear();
    this.pending.clear();
    this.optedOut.clear();
  }
}

export const store = new Store();
