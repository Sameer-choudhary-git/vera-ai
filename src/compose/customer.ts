// Customer-facing templates (send_as = "merchant_on_behalf"): written as the
// merchant, in the customer's language preference, with no medical/result claims.

import type { Ctx, Draft } from "./context.ts";
import type { CustLang } from "./helpers.ts";
import {
  cap, customerFirstName, customerLang, daysBetween, dayMonth, greeting, humanize, isNum, list,
  ownerName, parentName, parseDate, preferredSlot,
} from "./helpers.ts";

type T = (x: Ctx) => Draft | null;

const EMOJI: Record<string, string> = { dentists: " 🦷", salons: " ✨", gyms: " 💪", restaurants: " 🍽️" };

interface Who { lang: CustLang; hi: boolean; hindi: boolean; addressee?: string; subject?: string; from: string; greet: string }

function who(x: Ctx): Who {
  const cu = x.cu!;
  const lang = customerLang(cu);
  const parent = parentName(cu);
  const name = customerFirstName(cu);
  const viaRelative = /via_(son|daughter|family)/.test(String(cu.preferences?.channel ?? ""));
  const addressee = parent ?? (viaRelative ? undefined : name);
  const subject = parent ? name : viaRelative ? cu.identity?.name : undefined;
  const owner = ownerName(x.m);
  const from = x.slug === "dentists" || x.slug === "pharmacies" || !owner
    ? `${x.biz}${x.slug === "pharmacies" && x.place ? `, ${x.place}` : ""}`
    : `${owner} from ${x.biz}`;
  const greet = viaRelative && lang === "hindi" ? "Namaste" : greeting(lang, addressee);
  return { lang, hi: lang === "hinglish" || lang === "hindi", hindi: lang === "hindi", addressee, subject, from, greet };
}

const emoji = (x: Ctx) => (/yoga|pilates/i.test(x.biz) ? " 🧘" : EMOJI[x.slug]);
const intro = (w: Who, x: Ctx) => `${w.greet}, ${w.from} ${w.hi ? "se" : "here"}${emoji(x) ?? "."}`;

function futureSlots(x: Ctx, key = "available_slots"): string[] {
  const slots = (x.p[key] ?? x.p.next_session_options ?? []) as { iso?: string; label?: string }[];
  return slots.filter((s) => { const d = parseDate(s.iso); return !d || d.getTime() > x.now.getTime(); })
    .map((s) => s.label ?? (s.iso ? dayMonth(s.iso, x.now) : "")).filter(Boolean);
}

/** What "the next visit" is called in each category, for triggers that don't name a service. */
const NEXT_VISIT: Record<string, string> = { dentists: "check-up", salons: "next appointment", gyms: "next session", pharmacies: "refill", restaurants: "next visit" };

/** The single low-effort ask that fits the category (a pharmacy doesn't "hold a slot"). */
function categoryAsk(slug: string, hi: boolean): string {
  const en: Record<string, string> = {
    pharmacies: "Want us to keep your usual items ready for pickup or delivery? Reply YES.",
    restaurants: "Want us to keep a table for you this weekend? Reply YES.",
  };
  const hin: Record<string, string> = {
    pharmacies: "Aapka regular saamaan pickup ya delivery ke liye ready rakh dein? Reply YES.",
    restaurants: "Is weekend aapke liye table rakh dein? Reply YES.",
  };
  return (hi ? hin[slug] : en[slug]) ?? (hi ? "Is hafte ke liye ek slot hold kar dein? Reply YES, koi commitment nahi." : "Want us to hold a slot for you this week? Reply YES, no commitment.");
}

/** The live offer sharing the most words with `words` ("hair spa" -> "Hair Spa @ ₹499", not "Haircut @ ₹99"). */
function matchingOffer(x: Ctx, words: string[]): string | undefined {
  const ws = words.map((w) => w.toLowerCase()).filter(Boolean);
  const score = (o: string) => {
    const toks = o.toLowerCase().split(/[^a-z0-9]+/);
    return ws.filter((w) => toks.includes(w)).length * 2 + ws.filter((w) => o.toLowerCase().includes(w)).length;
  };
  const best = [...x.offers].map((o, i) => ({ o, i, s: score(o) })).filter((z) => z.s > 0).sort((a, b) => b.s - a.s || a.i - b.i)[0];
  return best?.o;
}

// ---------------------------------------------------------------------------

const recallDue: T = (x) => {
  const w = who(x);
  const service = humanize(x.p.service_due ?? NEXT_VISIT[x.slug] ?? "next visit");
  const last = x.p.last_service_date ?? x.cu?.relationship?.last_visit;
  const lastD = parseDate(last);
  const months = lastD ? Math.round(daysBetween(lastD, x.now) / 30.4) : undefined;
  const slots = futureSlots(x);
  const offer = matchingOffer(x, service.split(/[\s-]+/).filter((s) => s.length > 3));
  const price = offer?.match(/₹\s?[\d,]+/)?.[0];
  const lastTxt = lastD ? (w.hi ? ` (last visit ${dayMonth(lastD, x.now)}${months && months > 0 ? `, lagbhag ${months} mahine pehle` : ""})` : ` (last visit ${dayMonth(lastD, x.now)}${months && months > 1 ? `, about ${months} months ago` : ""})`) : "";
  const forWhom = w.subject ? (w.hi ? `${w.subject} ki` : `${w.subject}'s`) : (w.hi ? "Aapki" : "Your");
  const dueBy = x.p.due_date ? dayMonth(x.p.due_date, x.now) : undefined;
  const due = w.hi ? `${forWhom} ${service} ${dueBy ? `${dueBy} ko` : ""} due hai${lastTxt}.` : `${forWhom} ${service} is due${dueBy ? ` on ${dueBy}` : ""}${lastTxt}.`;
  const svc = cap(service.split(" ").pop() ?? service);
  const priceTxt = price ? (w.hi ? ` ${svc} sirf ${price} mein.` : ` ${svc} is ${price}.`) : "";
  let ask: string;
  if (slots.length >= 2) {
    ask = w.hi
      ? ` Do slots khali hain: 1) ${slots[0]}, 2) ${slots[1]}.${priceTxt} Reply 1 ya 2, ya apna convenient time bata dijiye.`
      : ` Two slots are open: 1) ${slots[0]}, 2) ${slots[1]}.${priceTxt} Reply 1 or 2, or send a time that suits you.`;
  } else if (slots.length === 1) {
    ask = w.hi ? ` ${slots[0]} ka slot khali hai.${priceTxt} Book kar dein? Reply YES.` : ` ${slots[0]} is open.${priceTxt} Shall we book it? Reply YES.`;
  } else {
    const pref = preferredSlot(x.cu);
    ask = w.hi ? `${priceTxt} Aapke liye ${pref ?? "convenient"} slot dekh lein? Reply YES ya apna time bataiye.` : `${priceTxt} Want us to find you a ${pref ?? "convenient"} slot? Reply YES or send a time.`;
  }
  return {
    body: `${intro(w, x)} ${due}${ask}`, cta: slots.length >= 2 ? "multi_choice_slot" : "binary_yes_stop",
    anchor: `${service} due`, offer_action: "booking the slot",
    rationale: `Customer recall window open (${service}); sent as the merchant, in the customer's language (${w.lang}), with real slots${price ? " and catalog price" : ""}. Booking flows allow a slot choice.`,
  };
};

const lapsed: T = (x) => {
  const w = who(x);
  const last = parseDate(x.cu?.relationship?.last_visit);
  const days = isNum(x.p.days_since_last_visit) ? x.p.days_since_last_visit : last ? daysBetween(last, x.now) : undefined;
  const weeks = isNum(days) ? Math.round(days / 7) : undefined;
  const focus = x.p.previous_focus ?? x.cu?.preferences?.training_focus ?? x.cu?.preferences?.health_focus;
  const fav = x.cu?.relationship?.favourite_dish;
  const offer = matchingOffer(x, ["free", "trial", "first"]) ?? x.offers[0];
  const gap = isNum(weeks) && weeks > 0
    ? (w.hi ? `Aapko aakhri baar aaye ${weeks} hafte ho gaye.` : `It's been about ${weeks} weeks since your last visit.`)
    : (w.hi ? "Kaafi time ho gaya!" : "It's been a while!");
  const warm = x.slug === "gyms" ? (w.hi ? " Breaks sabko lagte hain, koi baat nahi." : " Breaks happen to everyone, no judgment.") : "";
  const hook = focus ? (w.hi ? ` Aapka ${humanize(focus)} goal abhi bhi pakka ho sakta hai.` : ` Your ${humanize(focus)} goal is still very doable from here.`)
    : fav ? (w.hi ? ` Aapka favourite ${fav} wait kar raha hai.` : ` Your usual ${fav} is waiting.`) : "";
  const offerTxt = offer ? (w.hi ? ` Abhi "${offer}" chal raha hai.` : ` "${offer}" is on right now.`) : "";
  const visits = x.cu?.relationship?.visits_total;
  const loyal = !hook && isNum(visits) && visits >= 3
    ? (w.hi ? ` Aap ${visits} baar aa chuke hain, isliye yaad aaya.` : ` You've been in ${visits} times, so we noticed you've been away.`) : "";
  const ask = " " + categoryAsk(x.slug, w.hi);
  return {
    body: `${intro(w, x)} ${gap}${warm}${hook}${loyal}${offerTxt}${ask}`, cta: "binary_yes_stop",
    anchor: isNum(weeks) ? `${weeks} weeks since last visit` : "lapsed customer", offer_action: "holding a slot",
    rationale: `Lapsed customer (${x.cu?.state ?? "lapsed"}): warm, no-guilt tone, ties back to their own goal/favourite${offer ? ` and a live offer ("${offer}")` : ""}; zero-commitment YES.`,
  };
};

const weddingFollowup: T = (x) => {
  const w = who(x);
  const wd = parseDate(x.p.wedding_date ?? x.cu?.preferences?.wedding_date);
  const days = wd ? daysBetween(x.now, wd) : x.p.days_to_wedding;
  if (isNum(days) && days < 0) return null;
  const trial = x.p.trial_completed ? ` since your bridal trial on ${dayMonth(x.p.trial_completed, x.now)}` : "";
  // "skin_prep_program_30day" -> "30-day skin prep program"
  const rawStep = String(x.p.next_step_window_open ?? "");
  const dur = rawStep.match(/_?(\d+)_?day$/)?.[1];
  const step = rawStep ? `${dur ? `${dur}-day ` : ""}${humanize(rawStep.replace(/_?\d+_?day$/, ""))}` : "your pre-wedding prep";
  const pref = preferredSlot(x.cu);
  const body = `${w.greet} 💍 ${w.from} here. Your wedding is on ${wd ? dayMonth(wd, x.now) : "the big day"}${isNum(days) ? `, ${days} days away` : ""}, and${trial} this is the right window to plan the ${step}. Want me to hold a ${pref ?? "convenient"} slot to map it out with you? Reply YES.`;
  return {
    body, cta: "binary_yes_stop", anchor: `${days} days to wedding`, offer_action: "holding the planning slot",
    rationale: "Bridal follow-up timed to the next prep window; uses wedding date, trial date and slot preference; no prices that aren't in the merchant's offers.",
  };
};

const trialFollowup: T = (x) => {
  const w = who(x);
  const slots = futureSlots(x, "next_session_options");
  const trialD = x.p.trial_date ? dayMonth(x.p.trial_date, x.now) : undefined;
  const service = humanize((x.cu?.relationship?.services_received ?? []).slice(-1)[0] ?? "trial");
  const subj = w.subject ?? (w.hi ? "Aap" : "you");
  const enjoyed = w.subject ? `Hope ${w.subject} enjoyed the ${service}${trialD ? ` on ${trialD}` : ""}.` : `Hope you enjoyed the ${service}${trialD ? ` on ${trialD}` : ""}.`;
  const next = slots[0]
    ? ` The next session is ${slots[0]}. Shall we save ${w.subject ? `${w.subject}'s` : "your"} spot? Reply YES.`
    : ` Want us to book the next session? Reply YES and tell us a time.`;
  return {
    body: `${intro(w, x)} ${enjoyed}${next}`, cta: "binary_yes_stop", anchor: `trial on ${trialD ?? "recent date"}`, offer_action: "saving the spot",
    rationale: `Trial follow-up while interest is fresh; addresses ${w.addressee ?? "the customer"}${w.subject ? ` about ${subj}` : ""}, offers the actual next session.`,
  };
};

const chronicRefill: T = (x) => {
  const w = who(x);
  const mols: string[] = Array.isArray(x.p.molecule_list) ? x.p.molecule_list : [];
  if (!mols.length) return null; // never guess someone's medicines
  const out =x.p.stock_runs_out_iso ? dayMonth(x.p.stock_runs_out_iso, x.now) : undefined;
  const senior = x.cu?.identity?.senior_citizen ? matchingOffer(x, ["senior"]) : undefined;
  const delivery = matchingOffer(x, ["deliver"]);
  const saved = x.p.delivery_address_saved ? (w.hi ? " saved address pe" : " to your saved address") : "";
  const recall = (x.cat.digest ?? []).find((d) => d.kind === "alert" && mols.some((m) => (d.title ?? "").toLowerCase().includes(m.toLowerCase())));
  const recallMol = recall ? mols.find((m) => (recall.title ?? "").toLowerCase().includes(m.toLowerCase())) : undefined;
  const subj = w.subject ? w.subject.replace(/^Mr\.?\s*/i, "") + " ji" : undefined;
  let body: string;
  if (w.hi) {
    body = `${w.greet}, ${w.from} se. ${subj ? `${subj} ki` : "Aapki"} ${mols.length} monthly dawaiyan (${list(mols, "aur")})${out ? ` ${out} tak khatam ho jayengi` : " refill due hain"}. ` +
      `Same medicines ready kar dein?${senior ? ` ${senior} lagega.` : ""}${delivery ? ` ${saved ? "Saved address pe delivery" : "Delivery"} free hai (${delivery}).` : ""}` +
      `${recallMol ? ` ${cap(recallMol)} ka batch is mahine ke recall list se check karke hi bhejenge.` : ""} Reply YES to confirm, ya dose mein koi badlav ho to bata dijiye.`;
  } else {
    body = `${w.greet}, ${w.from} here. ${subj ? `${subj}'s` : "Your"} ${mols.length} regular medicines (${list(mols)})${out ? ` run out on ${out}` : " are due for refill"}. ` +
      `Shall we keep the same pack ready?${senior ? ` ${senior} applies.` : ""}${delivery ? ` Delivery${saved} is free (${delivery}).` : ""}` +
      `${recallMol ? ` We'll check the ${recallMol} batch against this month's recall before dispatch.` : ""} Reply YES to confirm, or tell us if the dosage changed.`;
  }
  return {
    body, cta: "binary_yes_stop", anchor: `refill due ${out ?? ""}`, offer_action: "dispatching the refill",
    rationale: `Chronic refill before stock-out${out ? ` (${out})` : ""}; exact molecules, merchant's real offers${recallMol ? `, and a safety check against the active ${recallMol} recall` : ""}; respectful, in ${w.lang}.`,
  };
};

const appointmentTomorrow: T = (x) => {
  const w = who(x);
  const when = x.p.appointment_iso ? ` at ${dayMonth(x.p.appointment_iso, x.now)}` : x.p.slot_label ? ` (${x.p.slot_label})` : "";
  const body = w.hi
    ? `${intro(w, x)} Reminder: ${w.subject ? `${w.subject} ka` : "aapka"} appointment kal hai${when}. Reply YES to confirm, ya reschedule karna ho to bata dijiye.`
    : `${intro(w, x)} Reminder: ${w.subject ? `${w.subject}'s` : "your"} appointment is tomorrow${when}. Reply YES to confirm, or tell us if you need to reschedule.`;
  return {
    body, cta: "binary_yes_stop", anchor: "appointment tomorrow", offer_action: "confirming the appointment",
    rationale: "Day-before appointment reminder; confirm-or-reschedule in one reply reduces no-shows.",
  };
};

export const genericCustomer: T = (x) => {
  const w = who(x);
  const offer = x.offers[0];
  const kind = humanize(x.t.kind ?? "update");
  const last = parseDate(x.cu?.relationship?.last_visit);
  const seen = last ? (w.hi ? `Aapki last visit ${dayMonth(last, x.now)} ko thi.` : `Your last visit was on ${dayMonth(last, x.now)}.`) : "";
  const body = w.hi
    ? `${intro(w, x)} ${seen}${offer ? ` Aapke liye "${offer}" abhi available hai.` : ""} ${categoryAsk(x.slug, true)}`
    : `${intro(w, x)} ${seen}${offer ? ` "${offer}" is available for you right now.` : ""} ${categoryAsk(x.slug, false)}`;
  return {
    body, cta: "binary_yes_stop", anchor: offer ?? kind, offer_action: "holding a slot",
    rationale: `No dedicated customer template for '${x.t.kind}': kept to the merchant's live offer and a single YES.`,
  };
};

/** A cancellation freed a slot: offer it first to someone likely to want it. */
const unplannedSlotOpen: T = (x) => {
  const w = who(x);
  const raw = x.p.slot ?? x.p.available_slot ?? (Array.isArray(x.p.available_slots) ? x.p.available_slots[0] : undefined);
  const slot: string | undefined = typeof raw === "string" ? raw : raw?.label ?? (raw?.iso ? `${dayMonth(raw.iso, x.now)}` : undefined)
    ?? x.p.slot_label ?? (x.p.slot_iso ? dayMonth(x.p.slot_iso, x.now) : undefined);
  if (!slot) return null; // no concrete slot: nothing honest to offer
  const service = x.p.service ?? x.p.service_name;
  const offer = service ? matchingOffer(x, String(service).split(/[\s-]+/).filter((s) => s.length > 2)) : undefined;
  const price = offer?.match(/₹\s?[\d,]+/)?.[0];
  const what = service ? humanize(String(service)) : (w.hi ? "ek slot" : "a slot");
  const body = w.hi
    ? `${intro(w, x)} ${slot} ka ${what} abhi khali hua hai${price ? ` (${price})` : ""}. Aapko pehle bata rahe hain. Chahiye? Reply YES, slot aapka.`
    : `${intro(w, x)} A ${what} just opened up: ${slot}${price ? ` (${price})` : ""}. We're offering it to you first. Want it? Reply YES and it's yours.`;
  return {
    body, cta: "binary_yes_stop", anchor: `${what} at ${slot}`, offer_action: "booking the slot",
    rationale: "Unplanned slot opened: offered first to this customer with the exact time, so the reply is a one-word YES; scarcity without pressure.",
  };
};

export const CUSTOMER_TEMPLATES: Record<string, T> = {
  unplanned_slot_open: unplannedSlotOpen,
  recall_due: recallDue,
  customer_lapsed_soft: lapsed,
  customer_lapsed_hard: lapsed,
  wedding_package_followup: weddingFollowup,
  trial_followup: trialFollowup,
  chronic_refill_due: chronicRefill,
  appointment_tomorrow: appointmentTomorrow,
};
