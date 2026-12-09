import { compose } from "./compose/index.ts";
import { store } from "./store.ts";
import type { Trigger } from "./types.ts";

export interface TickAction {
  conversation_id: string;
  merchant_id: string;
  customer_id: string | null;
  send_as: string;
  trigger_id: string;
  template_name: string;
  template_params: string[];
  body: string;
  cta: string;
  suppression_key: string;
  rationale: string;
}

const MAX_ACTIONS = 20;
const PENDING_TICKS = 3;

export function handleTick(nowIso: string | undefined, available: string[]): { actions: TickAction[]; skipped: Record<string, string> } {
  const now = nowIso && !isNaN(new Date(nowIso).getTime()) ? new Date(nowIso) : new Date();
  const skipped: Record<string, string> = {};

  // Candidates: what the judge lists as active now, plus triggers we held back on a
  // recent tick because their recipient was already getting a message (retried for
  // up to PENDING_TICKS ticks, then dropped so nothing stale goes out).
  const listed = new Set(available);
  for (const [id, left] of store.pending) {
    if (listed.has(id)) continue;
    if (left <= 0) store.pending.delete(id); else store.pending.set(id, left - 1);
  }
  const ids = [...new Set([...available, ...store.pending.keys()])];

  // Highest urgency first, then judge-listed before held-back, then id: deterministic.
  const triggers = ids
    .map((id) => ({ id, t: store.trigger(id) }))
    .filter((z): z is { id: string; t: Trigger } => { if (!z.t) skipped[z.id] = "trigger context not loaded"; return !!z.t; })
    .sort((a, b) => (b.t.urgency ?? 0) - (a.t.urgency ?? 0)
      || Number(listed.has(b.id)) - Number(listed.has(a.id)) || a.id.localeCompare(b.id));

  const actions: TickAction[] = [];
  const busyMerchants = new Set<string>();  // one merchant-facing send per merchant per tick
  const busyCustomers = new Set<string>();

  for (const { id, t } of triggers) {
    if (actions.length >= MAX_ACTIONS) { skipped[id] = "tick action cap reached"; continue; }
    const merchantId = t.merchant_id ?? t.payload?.merchant_id;
    const merchant = store.merchant(merchantId);
    if (!merchant) { skipped[id] = `merchant ${merchantId} not loaded`; continue; }
    const category = store.category(merchant.category_slug ?? t.payload?.category);
    if (!category) { skipped[id] = `category ${merchant.category_slug} not loaded`; continue; }
    const customerId = t.customer_id ?? null;
    const customer = customerId ? store.customer(customerId) : undefined;

    const key = t.suppression_key ?? id;
    if (store.sentKeys.has(key)) { skipped[id] = `already sent (suppression ${key})`; store.pending.delete(id); continue; }
    if (store.optedOut.has(customerId ? `c:${customerId}` : `m:${merchantId}`)) {
      skipped[id] = "recipient opted out"; store.pending.delete(id); continue;
    }
    if (customerId ? busyCustomers.has(customerId) : busyMerchants.has(merchantId!)) {
      skipped[id] = "held for a later tick: recipient already messaged this tick";
      if (!store.pending.has(id)) store.pending.set(id, PENDING_TICKS);
      continue;
    }

    // One bad context must never break the whole tick: skip that trigger and carry on.
    let res: ReturnType<typeof compose>;
    try { res = compose(category, merchant, t, customer, now, { vouched: true }); }
    catch (e: any) { skipped[id] = `compose error: ${e?.message}`; console.error("[tick] compose error", id, e); continue; }
    store.pending.delete(id);
    if (!res.ok) { skipped[id] = res.reason; continue; }
    const msg = res.msg;

    const convId = `conv_${merchantId}${customerId ? `_${customerId}` : ""}_${id}`;
    if (store.conversations.has(convId)) { skipped[id] = "conversation already open"; continue; }

    store.sentKeys.set(key, now.toISOString());
    customerId ? busyCustomers.add(customerId) : busyMerchants.add(merchantId!);
    store.conversations.set(convId, {
      id: convId, merchant_id: merchantId!, customer_id: customerId, trigger_id: id, trigger_kind: t.kind ?? null,
      send_as: msg.send_as, turns: [{ from: "bot", body: msg.body, at: now.toISOString() }],
      offer_action: msg.offer_action ?? null, autoReplyCount: 0, hostileCount: 0, actionDone: false, ended: false,
    });

    actions.push({
      conversation_id: convId, merchant_id: merchantId!, customer_id: customerId, send_as: msg.send_as,
      trigger_id: id, template_name: msg.template_name, template_params: msg.template_params,
      body: msg.body, cta: msg.cta, suppression_key: msg.suppression_key, rationale: msg.rationale,
    });
  }
  return { actions, skipped };
}
