// Multi-turn handling. Rule-based and deterministic: classify the reply, then
// act. Priorities come from the brief's known failure modes: auto-replies,
// missed intent hand-offs, hostility, and not knowing when to stop.

import { activeOffers, dayMonth, findDigest, firstSentences, humanize, inr, isNum, ownerName, salutation, stripDot, useHinglish } from "./compose/helpers.ts";
import { store } from "./store.ts";
import type { Conversation } from "./store.ts";
import type { Merchant } from "./types.ts";

export type ReplyOut =
  | { action: "send"; body: string; cta: string; rationale: string }
  | { action: "wait"; wait_seconds: number; rationale: string }
  | { action: "end"; rationale: string };

export interface ReplyIn {
  conversation_id: string;
  merchant_id?: string | null;
  customer_id?: string | null;
  from_role?: string;
  message: string;
  received_at?: string;
  turn_number?: number;
}

type Intent = "auto_reply" | "opt_out" | "hostile" | "off_topic" | "not_interested" | "objection" | "later" | "thanks" | "commit" | "slot_pick" | "question" | "other";

const AUTO_REPLY = [
  /thank(s| you) for (contacting|reaching|your message|messaging)/i, /(will|shall) (get back|respond|revert|reply) (to you )?(shortly|soon|asap)/i,
  /our team will/i, /automated (assistant|message|reply|response)/i, /auto[- ]?reply/i, /out of (the )?office/i,
  /currently (unavailable|away|closed)/i, /(business|working) hours are/i, /we are (closed|away)/i,
  /aapki jaankari ke liye/i, /team tak pahuncha/i, /hum jald hi/i, /this is an automated/i,
];
const OPT_OUT = /\b(stop|unsubscribe|opt[- ]?out|don'?t (message|text|contact|send)|do not (message|text|contact|send)|stop (messaging|texting|sending)|remove me|band karo|mat bhejo|message mat|block)\b/i;
const HOSTILE = /(spam|useless|bakwas|bekaar|idiot|stupid|nonsense|fraud|scam|shut up|chup|pagal|bloody|f+u+c+k|harass|waste of time|irritat|annoying|bewakoof)/i;
const OFF_TOPIC = /\b(gst|income tax|itr|tax return|loan|insurance|electricity|bijli|aadhaar|aadhar|pan card|visa|passport|stock market|shares|crypto|lawyer|court case|rent agreement)\b/i;
const NOT_INTERESTED = /(not interested|no thanks|no thank you|nahi chahiye|no need|don'?t need|interested nahi|nahi karna|not for me|^no\.?$|^nahi\.?$|^nope\.?$)/i;
/** Pushback that isn't a no: worth one honest answer, not a second pitch. */
const OBJECTION = {
  price: /(too )?(expensive|costly|pricey)|mehe?nga|afford|budget (nahi|nahin|is tight|tight)|paise? nahi|kharcha|extra charge|how much (does it|will it) cost me/i,
  tried: /already (tried|did|done|doing)|tried (it|this|that|before)|did(n'?t| not) work|does(n'?t| not) work|kaam nahi (kiya|karta)|koi fayda nahi|no use|waste of money/i,
  time: /no time|time nahi|don'?t have (the )?time|too busy (for|to)|kaun karega|who will do/i,
  doubt: /not sure|doubt|will (this|it) (really |actually )?work|guarantee|pakka|really help|sach mein/i,
};
const LATER = /(later|busy|evening|shaam|tonight|in \d+\s*(min|mins|minutes|hour|hours|hrs?)|\d+\s*(ghante|ghanta)|call me|baad mein|baad me|kal baat|call you back|abhi nahi|in a meeting|not now|next week|tomorrow|kal\b)/i;
const THANKS = /^(thanks|thank you|thx|ty|shukriya|dhanyavad|dhanyawad|great|perfect|awesome|nice|cool|👍|🙏)[\s!.🙏👍]*$/i;
const COMMIT = /(^(yes|y|yeah|yep|yup|ok|okay|k|sure|haan|ha|han|ji|ji haan|done|confirm(ed)?|go|start|proceed|book( it)?|send( it)?|chalo|theek hai|thik hai|kar do|karo|bhejo|bhej do)\b)|let'?s do it|lets do it|go ahead|please do|do it|sounds good|i want to join|want to join|judna hai|join karna|yes please|please send|send me|i'?m in|count me in|publish|kar dijiye|bhej dijiye|whats next|what'?s next|next step/i;
const SLOT = /^\s*(1|2|3|option [123])\s*[.!]?\s*$/i;
const QUESTION = /\?|^(how|what|why|when|where|which|who|can|is|are|does|do|kya|kaise|kitna|kab|kahan|kyun|kaun)\b|price|cost|charges?|fees?|kitne/i;
const HINDI_HINT = /[ऀ-ॿ]|\b(hai|hain|nahi|nahin|karo|kya|haan|mujhe|aap|kar|chahiye|bhej|theek|accha|acha|ji|kaise|kitna|kab|mera|meri|hum|bhai|dijiye)\b/i;

export function classify(text: string, conv: Conversation, prevText?: string): Intent {
  const t = text.trim();
  const repeated = !!prevText && prevText.trim().toLowerCase() === t.toLowerCase() && t.length > 15;
  if (repeated || AUTO_REPLY.some((r) => r.test(t))) return "auto_reply";
  if (OPT_OUT.test(t)) return "opt_out";
  if (HOSTILE.test(t)) return "hostile";
  if (OFF_TOPIC.test(t)) return "off_topic";
  if (NOT_INTERESTED.test(t)) return "not_interested";
  if (Object.values(OBJECTION).some((r) => r.test(t)) && !/\b(yes|haan|ok|okay|do it|go ahead)\b/i.test(t)) return "objection";
  if (THANKS.test(t)) return "thanks";
  if (conv.customer_id && SLOT.test(t)) return "slot_pick";
  if (COMMIT.test(t) && !/\b(not|nahi|don'?t)\b/i.test(t)) return "commit";
  if (LATER.test(t)) return "later";
  if (QUESTION.test(t)) return "question";
  return "other";
}

function getConv(r: ReplyIn): Conversation {
  let c = store.conversations.get(r.conversation_id);
  if (!c) {
    c = {
      id: r.conversation_id, merchant_id: r.merchant_id ?? null, customer_id: r.customer_id ?? null, trigger_id: null, trigger_kind: null,
      send_as: r.customer_id ? "merchant_on_behalf" : "vera", turns: [], offer_action: null,
      autoReplyCount: 0, hostileCount: 0, actionDone: false, ended: false,
    };
    store.conversations.set(c.id, c);
  }
  return c;
}

/** The concrete thing to do next for this merchant when the conversation has no pitch yet. */
function defaultOffer(m?: Merchant): string {
  const offers = m ? activeOffers(m) : [];
  if (m?.identity?.verified === false) return "your Google profile verification";
  if (offers[0]) return `a Google post for "${offers[0]}"`;
  return "a refreshed Google profile post";
}

/** Opening word + closing instruction that fit the artifact being delivered. */
function framing(action: string, hi: boolean): { lead: string; close: string } {
  if (/verification/i.test(action)) return { lead: hi ? "Chaliye shuru karte hain" : "Let's do it", close: hi ? "Us screen pe pahunch ke DONE likh dijiye." : "Reply DONE once you're on that screen." };
  if (/renewal|slot|book|spot|refill|dispatch|appointment/i.test(action)) return { lead: "Done", close: hi ? "Kuch badalna ho to yahin bata dijiye." : "If anything needs changing, just reply here." };
  return { lead: "Done", close: hi ? "Reply CONFIRM to publish, ya batayein kya badalna hai." : "Reply CONFIRM to publish, or tell me what to change." };
}

/** A ready-to-use artifact for the thing the merchant just said yes to. */
function artifactFor(conv: Conversation, m: Merchant | undefined, hi: boolean): string {
  const action = conv.offer_action ?? defaultOffer(m);
  const biz = m?.identity?.name ?? "your business";
  const place = m?.identity?.locality ? `, ${m.identity.locality}` : "";
  const offers = m ? activeOffers(m) : [];
  const pos = (m?.review_themes ?? []).filter((r) => r.sentiment === "pos").sort((a, b) => (b.occurrences_30d ?? 0) - (a.occurrences_30d ?? 0))[0];
  const trig = store.trigger(conv.trigger_id);
  const cat = store.category(m?.category_slug);
  const item = findDigest(cat, trig?.payload?.top_item_id ?? trig?.payload?.digest_item_id ?? trig?.payload?.alert_id);

  if (/checklist/i.test(action) && item) {
    const lines = (item.summary ?? "").match(/[^.]+\./g)?.slice(0, 3).map((s) => `☐ ${s.trim()}`) ?? [];
    if (item.actionable) lines.push(`☐ ${stripDot(item.actionable)}.`);
    return `Here's the checklist (${item.source ?? "digest"}):\n${lines.join("\n")}`;
  }
  if (/summary/i.test(action) && item) {
    return `Here's the 2-min summary: ${firstSentences(item.summary, 2)}${item.actionable ? ` Suggested step: ${stripDot(item.actionable)}.` : ""} (${item.source ?? "digest"})\n\nPatient/customer WhatsApp draft: "Quick note from ${biz}: ${stripDot(item.title ?? "")}. Ask us at your next visit if this applies to you."`;
  }
  if (/list/i.test(action) && trig?.payload?.molecule) {
    return `Pulling now: every customer dispensed ${trig.payload.molecule} in the last 90 days, matched against batch${(trig.payload.affected_batches ?? []).length > 1 ? "es" : ""} ${(trig.payload.affected_batches ?? []).join(", ")}. Draft note: "${biz} here. A batch of ${trig.payload.molecule} you may have bought has a voluntary recall. Please bring the strip in for a free replacement; no need to stop your dose before checking with us."`;
  }
  if (/renewal/i.test(action)) {
    return `Renewal queued for your ${m?.subscription?.plan ?? ""} plan${isNum(trig?.payload?.renewal_amount) ? ` (₹${trig!.payload!.renewal_amount})` : ""}. Profile upkeep continues without a gap.`;
  }
  if (/verification/i.test(action)) {
    return `Step 1 of 3: open Google Business Profile → "Get verified". Pick ${humanize(trig?.payload?.verification_path ?? "phone call or postcard")}. Send me a screenshot of the screen you see and I'll guide the next tap.`;
  }
  if (/slot|book|spot|refill|dispatch|appointment/i.test(action)) {
    return hi ? "Ho gaya, aapke liye hold kar diya hai." : "Done, it's held for you.";
  }
  // Deliver exactly as many drafts as were offered ("3 fresh Google posts" -> 3), each built on a different real fact.
  const n = Math.min(Number(/\b(\d)\b[^.]*\bposts?\b/i.exec(action)?.[1] ?? 1), 3);
  const praised = pos ? ` Loved for ${humanize(pos.theme)} (${pos.occurrences_30d} reviews this month).` : "";
  const drafts = [
    `${offers[0] ? `${offers[0]} at ${biz}${place}.` : `${biz}${place}.`}${praised} Call or walk in today.`,
    pos?.common_quote ? `In our customers' words: ${cap(stripDot(pos.common_quote))}. Come see ${biz} for yourself; message us here to book.` : undefined,
    offers[1] ? `Also on at ${biz}: ${offers[1]}. Reply here and we'll hold a slot for you.` : undefined,
    `${biz}${place} is taking bookings this week. Reply here with a time that suits you and we'll confirm it.`,
  ].filter((d): d is string => !!d).slice(0, n);
  if (drafts.length === 1) return `Here's the draft for ${action}:\n\n"${drafts[0]}"`;
  return `Here are the drafts for ${action}:\n\n${drafts.map((d, i) => `${i + 1}) "${d}"`).join("\n\n")}`;
}

function differentFrom(conv: Conversation, body: string, alt: string): string {
  return conv.turns.some((t) => t.from === "bot" && t.body === body) ? alt : body;
}

export function handleReply(r: ReplyIn): ReplyOut {
  const conv = getConv(r);
  const m = store.merchant(conv.merchant_id ?? r.merchant_id);
  const cat = store.category(m?.category_slug);
  const isCustomer = (r.from_role ?? "merchant") === "customer" || !!conv.customer_id;
  // Real WhatsApp messages are short; cap what we read and keep so a huge body cannot bloat memory.
  const text = String(r.message ?? "").slice(0, 4000);
  const now = r.received_at ?? new Date().toISOString();

  // Auto-replies are often identical across conversations: track the last text per sender.
  const senderKey = `${conv.merchant_id ?? "?"}:${conv.customer_id ?? "m"}`;
  const prev = store.lastMerchantText.get(senderKey);
  const intent = classify(text, conv, prev?.text);
  store.lastMerchantText.set(senderKey, { text, count: prev && prev.text === text ? prev.count + 1 : 1 });
  conv.turns.push({ from: isCustomer ? "customer" : "merchant", body: text, at: now });

  // Language is detected per turn: answer in the language the merchant just used.
  const hi = HINDI_HINT.test(text);
  const name = m ? (isCustomer ? "" : salutation(m, cat)) : "";
  const action = conv.offer_action ?? defaultOffer(m);

  let out = decide();
  // Never send the same text twice in one conversation: if that's all that's left to say, stop.
  const sent = out.action === "send" ? out.body : undefined;
  if (sent !== undefined && conv.turns.some((t) => t.from === "bot" && t.body === sent)) {
    out = { action: "end", rationale: "The only useful reply would repeat an earlier message; closing politely instead." };
  }
  if (out.action === "send") conv.turns.push({ from: "bot", body: out.body, at: now });
  if (out.action === "end") conv.ended = true;
  return out;

  function decide(): ReplyOut {
    if (conv.ended && intent !== "commit") {
      return { action: "end", rationale: "Conversation already closed; not re-opening without a clear request." };
    }
    const botTurns = conv.turns.filter((t) => t.from === "bot").length;
    if (botTurns >= 6 && !["commit", "slot_pick", "opt_out"].includes(intent)) {
      return { action: "end", rationale: "Turn budget reached without a decision; closing rather than nagging." };
    }
    switch (intent) {
      case "auto_reply": {
        conv.autoReplyCount = Math.max(conv.autoReplyCount, (prev && prev.text === text ? prev.count : 0)) + 1;
        if (conv.autoReplyCount === 1) {
          const body = hi
            ? `Lagta hai yeh auto-reply hai 🙂 Owner jab dekhein: ${action} bas ek YES door hai. Main yahin hoon.`
            : `Looks like an auto-reply 🙂 For whenever the owner sees this: one YES and I'll get ${action} going. I'll be here.`;
          return { action: "send", body, cta: "binary_yes_stop", rationale: "Detected WhatsApp Business auto-reply; one short note addressed to the owner, then back off." };
        }
        if (conv.autoReplyCount === 2) {
          return { action: "wait", wait_seconds: 86400, rationale: "Second auto-reply in a row: no human on the line; waiting 24h instead of burning turns." };
        }
        return { action: "end", rationale: `Auto-reply repeated ${conv.autoReplyCount}x: ending gracefully; will retry only on a new trigger.` };
      }
      case "opt_out":
        if (conv.customer_id) store.optedOut.add(`c:${conv.customer_id}`);
        else if (conv.merchant_id) store.optedOut.add(`m:${conv.merchant_id}`);
        return { action: "end", rationale: "Asked to stop: honouring the opt-out immediately; no further proactive messages to this recipient." };
      case "hostile": {
        conv.hostileCount++;
        if (conv.hostileCount >= 2) return { action: "end", rationale: "Repeated hostility: exiting politely rather than pushing." };
        const body = hi
          ? `Sorry, aapko pareshan karna maksad nahi tha. Main sirf tab message karungi jab kuch kaam ka ho. Agar bilkul nahi chahiye to STOP likh dijiye, phir message nahi aayega.`
          : `Sorry, I didn't mean to bother you. I'll only message when there's something that moves your numbers. If you'd rather not hear from me, reply STOP and I won't message again.`;
        return { action: "send", body, cta: "none", rationale: "Hostile reply: apologise once, lower the frequency, give a clear opt-out; no pitch." };
      }
      case "off_topic": {
        conv.offTopicCount = (conv.offTopicCount ?? 0) + 1;
        if (conv.offTopicCount >= 2) return { action: "end", rationale: "Second off-topic ask: politely stepping back instead of redirecting again." };
        const topic = text.match(OFF_TOPIC)?.[0] ?? "that";
        const who = /gst|tax|itr/i.test(topic) ? "your CA is the right person for it" : "it's outside what I can do";
        const body = hi
          ? `${topic.toUpperCase() === "GST" ? "GST" : cap(topic)} mein main help nahi kar paungi, ${who}. Main ${humanizeMerchant(cat?.slug)} growth mein madad karti hoon: abhi ke liye ${action} ready kar sakti hoon. Shuru karun? Reply YES.`
          : `${topic.toUpperCase() === "GST" ? "GST" : cap(topic)} isn't something I can help with; ${who}. What I can do is your ${humanizeMerchant(cat?.slug)} growth on magicpin and Google: ${action} is ready to start. Go ahead? Reply YES.`;
        return { action: "send", body: differentFrom(conv, body, body.replace("ready to start", "still on the table")), cta: "binary_yes_stop", rationale: "Off-topic ask: decline honestly in one line, redirect to the one open action." };
      }
      case "not_interested":
        return { action: "end", rationale: "Merchant not interested: ending without a counter-pitch." };
      case "objection": {
        conv.objectionCount = (conv.objectionCount ?? 0) + 1;
        if (conv.objectionCount >= 2) return { action: "end", rationale: "Second pushback: respecting it and closing; no third pitch." };
        return { action: "send", body: objectionReply(), cta: "binary_yes_stop", rationale: "Objection (not a no): one honest, context-grounded answer and a smaller first step." };
      }
      case "later": {
        const secs = waitFor(text, now);
        return { action: "wait", wait_seconds: secs, rationale: `Merchant asked for time; backing off ${secs >= 3600 ? `${Math.round(secs / 3600)}h` : `${Math.round(secs / 60)} min`} to match what they said.` };
      }
      case "thanks":
        if (conv.actionDone) return { action: "end", rationale: "Action delivered and acknowledged; closing the loop." };
        return {
          action: "send", cta: "binary_yes_stop", rationale: "Polite acknowledgement without a decision; restate the single next step once.",
          body: differentFrom(conv, hi ? `Koi baat nahi! ${cap(action)} ke liye bas YES bhej dijiye, baaki main sambhal lungi.` : `Anytime! Say YES and I'll take care of ${action}; nothing goes live without your OK.`,
            hi ? `Jab ready hon, YES bhej dijiye.` : `Whenever you're ready, a YES is all it takes.`),
        };
      case "slot_pick":
      case "commit": {
        if (isCustomer) return customerConfirm();
        const first = !conv.actionDone;
        conv.actionDone = true;
        if (first) {
          const art = artifactFor(conv, m, hi);
          const f = framing(action, hi);
          const body = `${f.lead}${name ? `, ${name}` : ""}. ${art}\n\n${f.close}`;
          return { action: "send", body, cta: "binary_yes_stop", rationale: "Explicit commitment: switched to action mode and delivered the artifact; no further qualifying." };
        }
        const next = nextStep(m);
        const body = hi
          ? `Published ✅ 24-48 ghante mein Google pe dikhne lagega. Next: ${next}. Karun? Reply YES.`
          : `Published ✅ It usually shows on Google within 24-48 hours. Next up: ${next}. Shall I? Reply YES.`;
        conv.offer_action = next;
        conv.actionDone = false;
        return { action: "send", body: differentFrom(conv, body, body.replace("Next", "One more")), cta: "binary_yes_stop", rationale: "Confirmed: report completion with a realistic timeline, then offer one next-best step." };
      }
      case "question": {
        const body = answer();
        return { action: "send", body: differentFrom(conv, body, body + (hi ? " Shuru karun?" : " Want me to start?")), cta: "binary_yes_stop", rationale: "Merchant asked a question: answer from context only, then return to the single next step." };
      }
      default: {
        const bots = conv.turns.filter((t) => t.from === "bot").length;
        if (bots >= 4) return { action: "end", rationale: "Several turns without a decision; closing to avoid nagging." };
        const body = hi
          ? `Samajh gayi. Toh next step simple hai: ${action}. 10 minute mein ready, aapke OK ke bina kuch live nahi hoga. Reply YES.`
          : `Got it. Then the simplest next step is ${action}. Ready in 10 minutes, and nothing goes live without your OK. Reply YES.`;
        return { action: "send", body: differentFrom(conv, body, hi ? `Theek hai. Jab chahein, YES bhej dijiye: ${action}.` : `Noted. Whenever you want it, reply YES for ${action}.`), cta: "binary_yes_stop", rationale: "Engaged but undecided reply: acknowledge and move to one low-effort next step." };
      }
    }
  }

  function customerConfirm(): ReplyOut {
    const trig = store.trigger(conv.trigger_id);
    const slots = (trig?.payload?.available_slots ?? trig?.payload?.next_session_options ?? []) as { label?: string; iso?: string }[];
    const pick = text.trim().match(/[123]/)?.[0];
    const slot = pick && slots[Number(pick) - 1] ? slots[Number(pick) - 1].label ?? dayMonth(slots[Number(pick) - 1].iso!) : slots.length === 1 ? slots[0].label : undefined;
    const biz = m?.identity?.name ?? "us";
    // Already booked: a new slot is a change; anything else gets one short "all set", then silence.
    if (conv.actionDone) {
      if (slot && slot !== conv.confirmedSlot) {
        conv.confirmedSlot = slot;
        const body = hi ? `Badal diya: ${slot} ✅ ${biz} mein milte hain.` : `Changed to ${slot} ✅ See you at ${biz}.`;
        return { action: "send", body, cta: "none", rationale: "Customer picked a different slot after confirming: update the booking, no upsell." };
      }
      const allSet = hi ? `Sab set hai${conv.confirmedSlot ? ` (${conv.confirmedSlot})` : ""} 👍 Aur kuch karne ki zaroorat nahi.` : `You're all set${conv.confirmedSlot ? ` for ${conv.confirmedSlot}` : ""} 👍 Nothing else needed.`;
      if (conv.turns.some((t) => t.from === "bot" && t.body === allSet)) return { action: "end", rationale: "Booking already confirmed twice; nothing left to add." };
      return { action: "send", body: allSet, cta: "none", rationale: "Booking already confirmed: short acknowledgement instead of repeating the confirmation." };
    }
    conv.actionDone = true;
    conv.confirmedSlot = slot;
    const body = hi
      ? `Confirm ho gaya${slot ? `: ${slot}` : ""} ✅ ${biz} mein milte hain. Kuch badalna ho to yahin reply kar dijiye.`
      : `Confirmed${slot ? ` for ${slot}` : ""} ✅ See you at ${biz}. If anything changes, just reply here.`;
    return { action: "send", body, cta: "none", rationale: "Customer accepted: confirm the booking/order with specifics; no upsell." };
  }

  /** One honest answer to a pushback, grounded in this merchant's data, then a smaller ask. */
  function objectionReply(): string {
    const to = name ? `, ${name}` : "";
    const p = m?.performance;
    const numbers = isNum(p?.views) && isNum(p?.calls) ? `${inr(p!.views!)} people saw your listing in the last 30 days and ${inr(p!.calls!)} called` : "";
    if (OBJECTION.price.test(text)) {
      // Never claim it's free or included: nothing in the contexts says so.
      return hi ? `Samajh sakti hoon${to}. Chhota shuru karte hain: pehle ${action} ka draft dekh lijiye, aapke OK ke bina kuch live nahi hoga.${numbers ? ` Abhi: ${numbers}.` : ""} Bhej doon? Reply YES.`
        : `Fair${to}. Let's start small: see the draft of ${action} first, and nothing goes live without your OK.${numbers ? ` Right now: ${numbers}.` : ""} Send it? Reply YES.`;
    }
    if (OBJECTION.tried.test(text)) {
      return hi ? `Theek baat hai${to}, pichli baar jo nahi chala woh dobara nahi karenge.${numbers ? ` Is baar base aapke apne numbers hain: ${numbers}.` : ""} Sirf ek chhota test: ${action}, 2 hafte, phir numbers dekhte hain. Karein? Reply YES.`
        : `Fair point${to}; no point repeating what didn't work.${numbers ? ` This time it's built on your own numbers: ${numbers}.` : ""} One small test: ${action}, two weeks, then we look at the numbers. Try it? Reply YES.`;
    }
    if (OBJECTION.time.test(text)) {
      return hi ? `Aapka time nahi lagega${to}: ${action} main poora karti hoon, aapko bas ek baar YES bolna hai. Reply YES.`
        : `It won't take your time${to}: I do all of ${action}; your part is one YES. Reply YES.`;
    }
    return hi ? `Guarantee nahi dungi${to}, par andaza nahi, data dekh ke chalenge.${numbers ? ` Abhi: ${numbers}.` : ""} 2 hafte ka chhota test karke numbers compare karte hain. Karein? Reply YES.`
      : `No guarantees${to}, but we'll go by data, not hope.${numbers ? ` Right now: ${numbers}.` : ""} A two-week test of ${action}, then we compare the numbers. Try it? Reply YES.`;
  }

  /** Answer a content question from the digest item behind this conversation, never from thin air. */
  function groundedAnswer(owner?: string): string | undefined {
    const p = store.trigger(conv.trigger_id)?.payload ?? {};
    const item = findDigest(cat, p.top_item_id ?? p.digest_item_id ?? p.alert_id);
    if (!item) return undefined;
    const q = text.toLowerCase();
    const to = owner ? `, ${owner}` : "";
    const sentences = [item.summary, item.actionable].filter(Boolean).flatMap((s) => firstSentences(s, 9).split(/(?<=[.!?])\s+(?=[A-Z])/));
    // "Does this apply to all my patients?" -> who it applies to, and who it doesn't.
    if (/\b(all|every|everyone|sab|sabhi|relevant|apply|applies)\b/.test(q) && item.patient_segment) {
      const seg = item.patient_segment.toLowerCase().replace(/s$/, "");
      const agg = m?.customer_aggregate ?? {};
      const key = Object.keys(agg).find((k) => k.startsWith(seg));
      const label = humanize(item.patient_segment).replace(/high risk/, "high-risk");
      const count = key && isNum(agg[key]) ? ` (${agg[key]} on your records)` : "";
      const limit = sentences.find((s) => /\b(no effect|not|only|unaffected|except)\b/i.test(s));
      return hi
        ? `Sab ke liye nahi${to}. Yeh ${label}${count} ke liye hai.${limit ? ` ${limit}` : ""}`
        : `Not all of them${to}. It applies to ${label}${count}.${limit ? ` ${limit}` : ""}`;
    }
    // Otherwise: the sentence from the item that shares the most words with the question.
    const words = q.match(/[a-z0-9]{4,}/g)?.filter((w) => !/^(this|that|what|which|does|will|have|your|with|about|there|they|from|would|should|could)$/.test(w)) ?? [];
    let best: string | undefined, score = 0;
    for (const s of sentences) {
      const sc = words.filter((w) => s.toLowerCase().includes(w)).length;
      if (sc > score) { best = s; score = sc; }
    }
    if (!best) return undefined;
    return hi ? `Seedha jawab${to}: ${best}${item.source ? ` (${item.source})` : ""}` : `Straight answer${to}: ${best}${item.source ? ` (${item.source})` : ""}`;
  }

  function answer(): string {
    const q = text.toLowerCase();
    if (/price|cost|charge|fee|kitna|kitne|paisa|paise/.test(q)) {
      const sub = m?.subscription;
      const plan = sub?.plan && sub.status === "active" ? (hi ? `Aapka ${sub.plan} plan active hai${isNum(sub.days_remaining) ? ` (${sub.days_remaining} din baaki)` : ""}` : `Your ${sub.plan} plan is active${isNum(sub.days_remaining) ? ` (${sub.days_remaining} days left)` : ""}`) : "";
      return hi ? `${plan ? plan + ". " : ""}Pehle ${action} ka draft dekh lijiye; aapke OK ke bina kuch live nahi hota. Shuru karun? Reply YES.`
        : `${plan ? plan + ". " : ""}You see the draft of ${action} first; nothing goes live without your OK. Shall I start? Reply YES.`;
    }
    if (/how|kaise|process|steps/.test(q)) {
      return hi ? `Simple hai: main ${action} draft karti hoon, aap YES bolte hain, main publish karti hoon. Aapke OK ke bina kuch live nahi hota. Shuru karun?`
        : `Simple: I draft ${action}, you approve with a YES, I publish. Nothing goes live without your OK. Shall I start?`;
    }
    if (/who|kaun|what is vera|bot/.test(q)) {
      return hi ? `Main Vera hoon, magicpin ki assistant, aapke Google profile aur campaigns sambhalti hoon. Abhi ke liye: ${action}. Karun?`
        : `I'm Vera, magicpin's assistant for your Google profile and campaigns. Right now that means ${action}. Want it?`;
    }
    const owner = m && !isCustomer ? salutation(m, cat) : undefined;
    const grounded = groundedAnswer(owner);
    if (grounded) return hi ? `${grounded} ${cap(action)} bhej doon? Reply YES.` : `${grounded} Want ${action}? Reply YES.`;
    return hi ? `Achha sawaal${owner ? `, ${owner}` : ""}. Short answer: ${action} 10 minute ka kaam hai aur aap pehle dekh ke approve karte hain. Karun?`
      : `Fair question${owner ? `, ${owner}` : ""}. Short answer: ${action} takes me about 10 minutes and you see it before anything goes live. Go ahead?`;
  }
}

/** How long to back off, from what the merchant actually said (IST clock). */
function waitFor(text: string, nowIso: string): number {
  const now = new Date(nowIso);
  const t = isNaN(now.getTime()) ? new Date() : now;
  const istHour = (t.getUTCHours() + 5.5) % 24;
  const until = (hour: number, dayOffset: number) => Math.round(((dayOffset * 24 + hour - istHour) * 3600));
  const n = text.match(/(\d+)\s*(min|minute|mins|hour|hr|hrs|ghante|ghanta)/i);
  if (n) return Math.min(Math.max(Number(n[1]) * (/min/i.test(n[2]) ? 60 : 3600), 900), 86400);
  if (/next week|agle hafte/i.test(text)) return 7 * 86400;
  if (/tomorrow|kal\b/i.test(text)) return Math.max(until(10, 1), 3600);   // tomorrow ~10am IST
  if (/evening|shaam|tonight|raat/i.test(text)) { const s = until(18, 0); return s > 900 ? s : 3600; }
  return 1800;                                                               // "busy" / "later": 30 min
}

function nextStep(m?: Merchant): string {
  const sig = new Set((m?.signals ?? []).map((s) => s.split(":")[0]));
  if (m?.identity?.verified === false || sig.has("unverified_gbp")) return "getting your Google profile verified";
  if (sig.has("stale_posts")) return "2 more posts to keep the profile fresh this month";
  if ((m?.review_themes ?? []).some((r) => r.sentiment === "neg")) return "public replies to your recent critical reviews";
  return "a weekly post schedule so the profile stays active";
}

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
function humanizeMerchant(slug?: string): string {
  return ({ dentists: "clinic's", salons: "salon's", restaurants: "restaurant's", gyms: "gym's", pharmacies: "pharmacy's" } as Record<string, string>)[slug ?? ""] ?? "business";
}
