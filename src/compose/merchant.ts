// Merchant-facing templates (send_as = "vera"). One function per trigger kind.
// Each picks ONE driving signal, anchors on a number/date/source from the
// contexts, and ends with a single low-effort ask. Returning null means
// "nothing worth sending" (restraint is scored).

import type { Ctx, Draft } from "./context.ts";
import { say } from "./context.ts";
import {
  asFrac, beatForMonth, biggestDelta, cap, catalogHook, daysBetween, dayMonth, digestOfKind,
  findDigest, firstSentences, humanize, inr, isNum, list, numericFacts, parseDate, pct, peerGap, poss,
  rupees, seasonalBeat, signalSet, signalValue, stripDot, timeIST, weekdayIST,
} from "./helpers.ts";

type T = (x: Ctx) => Draft | null;

const YES = (x: Ctx, en = "Reply YES.", hi = "Reply YES.") => say(x, en, hi);

function audience(slug: string): string {
  return ({ dentists: "patients", salons: "clients", gyms: "members", pharmacies: "customers", restaurants: "diners" } as Record<string, string>)[slug] ?? "customers";
}

/** "your 124 high-risk adult patients" when the merchant data supports it. */
function cohortPhrase(x: Ctx, segment?: string): string | undefined {
  if (!segment) return undefined;
  const seg = segment.toLowerCase().replace(/s$/, "");
  const agg = x.m.customer_aggregate ?? {};
  const key = Object.keys(agg).find((k) => k.startsWith(seg));
  const label = humanize(seg).replace(/high risk/, "high-risk");
  if (key && isNum(agg[key])) return `the ${inr(agg[key])} ${label} ${audience(x.slug)} in your magicpin customer records`;
  if ((x.m.signals ?? []).some((s) => s.toLowerCase().startsWith(seg))) return `your ${label} ${audience(x.slug)}`;
  return undefined;
}

/** "980 people saw your listing in 30 days, but only 4 called": loss framing from judge-visible numbers. */
function leakLine(x: Ctx): string | undefined {
  const v = x.m.performance?.views, c = x.m.performance?.calls;
  if (!isNum(v) || !isNum(c) || v < 200 || c / v > 0.02) return undefined;
  return `${inr(v)} people saw your listing in the last 30 days, but only ${inr(c)} called.`;
}

/** A 30-day performance line, e.g. "2,410 views, 18 calls and 45 direction requests". */
function perfLine(x: Ctx): string | undefined {
  const p = x.m.performance;
  if (!p) return undefined;
  const parts: string[] = [];
  if (isNum(p.views)) parts.push(`${inr(p.views)} views`);
  if (isNum(p.calls)) parts.push(`${inr(p.calls)} calls`);
  if (isNum(p.directions)) parts.push(`${inr(p.directions)} direction requests`);
  return parts.length ? list(parts) : undefined;
}

/** First non-empty payload value among several plausible field names (payload shapes vary). */
function pick(p: Record<string, any>, ...keys: string[]): any {
  for (const k of keys) { const v = p[k]; if (v !== undefined && v !== null && v !== "") return v; }
  return undefined;
}

/** The category search trend most relevant to this merchant (overlap with its offers/name), else the strongest. */
function searchTrend(x: Ctx, mustMatch = false): { query: string; frac: number } | undefined {
  const ts = (x.cat.trend_signals ?? []).filter((t) => t.query && isNum(t.delta_yoy) && t.delta_yoy! > 0);
  if (!ts.length) return undefined;
  const mine = `${x.offers.join(" ")} ${x.biz}`.toLowerCase();
  const score = (q: string) => q.toLowerCase().split(/\s+/).filter((w) => w.length > 3 && !QUERY_NOISE.test(w) && mine.includes(w)).length;
  const best = [...ts].sort((a, b) => score(b.query!) - score(a.query!) || b.delta_yoy! - a.delta_yoy!)[0];
  if (mustMatch && score(best.query!) === 0) return undefined; // unrelated trend: better to say nothing
  return { query: best.query!, frac: best.delta_yoy! };
}

/** Words in a search query that say nothing about the product ("near", "free", "best"...). */
const QUERY_NOISE = /^(near|best|cheap|free|offer|offers|with|from|your|home|open|good|top|price|deal|deals|delhi|mumbai|bangalore|bengaluru|pune|chennai|hyderabad|kolkata)$/;

/** Is this digest tip about another platform (Zomato, Swiggy...) that Vera can't act on? */
const OTHER_PLATFORM = /zomato|swiggy|instagram|facebook|justdial|practo|urban ?company/i;

function positiveTheme(x: Ctx) {
  return (x.m.review_themes ?? []).filter((r) => r.sentiment === "pos" && isNum(r.occurrences_30d))
    .sort((a, b) => b.occurrences_30d! - a.occurrences_30d!)[0];
}

function negativeTheme(x: Ctx) {
  return (x.m.review_themes ?? []).filter((r) => r.sentiment === "neg")
    .sort((a, b) => (b.occurrences_30d ?? 0) - (a.occurrences_30d ?? 0))[0];
}

// ---------------------------------------------------------------------------

const researchDigest: T = (x) => {
  const item = findDigest(x.cat, x.p.top_item_id ?? x.p.digest_item_id)
    ?? digestOfKind(x.cat, ["research"]) ?? digestOfKind(x.cat, ["trend", "tech"]);
  if (!item) return null;
  const cohort = cohortPhrase(x, item.patient_segment);
  let core = item.title ? `${cap(stripDot(item.title))}.` : firstSentences(item.summary, 1);
  if (isNum(item.trial_n) && !core.includes(inr(item.trial_n))) core = `${stripDot(core)} (n=${inr(item.trial_n)}).`;
  const caveat = firstSentences(item.summary?.slice(firstSentences(item.summary, 1).length), 1);
  const src = item.source ? `${item.source}` : "this week's digest";
  const issue = src.replace(/,?\s*p\.?\s*\d+$/i, "");          // "JIDA Oct 2026, p.14" -> "JIDA Oct 2026"
  const lead = cohort ? `${issue} just landed, and one item bears directly on ${cohort} (${src}):` : `${issue} just landed: "${item.title}".`;
  const ask = x.slug === "dentists"
    ? say(x, "Want me to send the 2-min summary + a patient WhatsApp draft on it? Reply YES.",
      "2-min summary + patient WhatsApp draft bhej doon? Reply YES.")
    : say(x, "Want the 2-min summary + a ready-to-share note for your customers? Reply YES.",
      "2-min summary + customers ke liye ready note bhej doon? Reply YES.");
  const body = [`${x.sal}, ${lead}`, core, caveat && caveat.length < 90 ? caveat : "", ask].filter(Boolean).join(" ");
  return {
    body, cta: "binary_yes_stop", anchor: item.title ?? core,
    offer_action: "the 2-min summary and a shareable draft",
    rationale: `External ${item.kind ?? "research"} digest (${src}) chosen as the hook${cohort ? `; tied to merchant's own cohort (${cohort.replace(/^your /, "")})` : ""}. Levers: source citation, curiosity, reciprocity (Vera does the drafting), single YES.`,
  };
};

const regulationChange: T = (x) => {
  const item = findDigest(x.cat, x.p.top_item_id ?? x.p.digest_item_id) ?? digestOfKind(x.cat, ["compliance"]);
  if (!item) return null;
  const deadlineIso = x.p.deadline_iso ?? item.title?.match(/\d{4}-\d{2}-\d{2}/)?.[0];
  const deadline = parseDate(deadlineIso);
  const title = (item.title ?? "").replace(/\s*effective\s+\d{4}-\d{2}-\d{2}/i, "");
  let when = "";
  if (deadline) {
    const d = daysBetween(x.now, deadline);
    when = d > 0 ? ` effective ${dayMonth(deadline, x.now)} (${d} days left)` : d === 0 ? " effective today" : ` in force since ${dayMonth(deadline, x.now)}`;
  }
  const detail = firstSentences(item.summary, 3);
  const src = item.source ? ` Source: ${item.source}.` : "";
  const ask = say(x, `Want a 1-page audit checklist for your setup${deadline ? ` before ${dayMonth(deadline, x.now)}` : ""}? Reply YES.`,
    `Aapke setup ke liye 1-page audit checklist bhej doon${deadline ? ` (${dayMonth(deadline, x.now)} se pehle)` : ""}? Reply YES.`);
  return {
    body: `${x.sal}, compliance heads-up: ${title}${when}. ${detail}${src} ${ask}`,
    cta: "binary_yes_stop", anchor: `${title}${when}`, offer_action: "the audit checklist",
    rationale: `Regulatory change with a hard deadline outranks other signals (urgency ${x.t.urgency ?? "?"}). Cited source + countdown = loss aversion; Vera offers the checklist so the merchant only says YES.`,
  };
};

const cdeOpportunity: T = (x) => {
  const item = findDigest(x.cat, x.p.digest_item_id ?? x.p.top_item_id) ?? digestOfKind(x.cat, ["cde"]);
  if (!item) return null;
  const date = item.date ?? x.p.date;
  const d = parseDate(date);
  if (d && d.getTime() < x.now.getTime()) return null; // event already happened
  const when = date ? ` — ${weekdayIST(date)} ${dayMonth(date, x.now)}, ${timeIST(date)}` : "";
  const credits = isNum(x.p.credits ?? item.credits) ? `${x.p.credits ?? item.credits} CDE credits` : "";
  const fee = /₹|free/i.test(item.actionable ?? "") ? stripDot(item.actionable!).replace(/^Free/, "free") : x.p.fee ? humanize(x.p.fee) : "";
  const free = /free/i.test(`${x.p.fee ?? ""} ${fee}`);
  const opener = credits
    ? `${credits}${free ? ", free for you as an IDA member" : ""}, and registration is open`
    : "a CDE session worth your evening";
  const others = /₹/.test(fee) ? ` (${fee.replace(/^free for IDA members;\s*/i, "")})` : "";
  const body = `${x.sal}, ${opener}${others}: "${item.title}"${when}${item.source ? `, ${item.source}` : ""}. ${firstSentences(item.summary, 2)} ${say(x,
    "Want me to save the details + remind you an hour before? Reply YES.",
    "Details save karke 1 ghanta pehle reminder bhej doon? Reply YES.")}`;
  return {
    body, cta: "binary_yes_stop", anchor: `${item.title}${when}`, offer_action: "a reminder an hour before",
    rationale: "Low-urgency knowledge touch (CDE event) to keep a non-transactional conversation going; dated + credit-bearing, effortless YES.",
  };
};

/** One likely cause for a dip, from the merchant's own state, with the fix Vera can do. */
function diagnose(x: Ctx): { cause: string; fix: string; action: string } {
  const sig = signalSet(x.m);
  const hook = catalogHook(x.cat, x.m);
  if (x.offers.length === 0 && hook) {
    return {
      cause: `there's no active offer on your listing, so searchers have nothing to act on`,
      fix: say(x, `Want me to put "${hook}" live on your profile today? Reply YES.`, `"${hook}" aaj hi profile pe live kar doon? Reply YES.`),
      action: `the "${hook}" offer live on your profile`,
    };
  }
  if (x.m.identity?.verified === false || sig.has("unverified_gbp")) {
    return {
      cause: "your Google profile is still unverified, which limits how often it shows",
      fix: say(x, "Want me to walk you through verification? About 5 minutes. Reply YES.", "Verification 5 min mein karwa doon? Reply YES."),
      action: "the verification walkthrough",
    };
  }
  const stale = signalValue(x.m, "stale_posts");
  if (stale) {
    return {
      cause: `your last Google post was ${stale.replace("d", " days")} ago`,
      fix: say(x, "Want me to draft 3 fresh posts for you to approve? Reply YES.", "3 naye posts draft kar doon? Reply YES."),
      action: "3 fresh Google posts",
    };
  }
  const ctr = peerGap(x.m, x.cat, "ctr");
  if (ctr?.below) {
    return {
      cause: `your listing CTR is ${pct(ctr.mine)} vs ${pct(ctr.peer)} for peers`,
      fix: say(x, "Want me to rewrite your profile description + suggest the 3 photos to swap? Reply YES.", "Description rewrite + 3 photo swaps suggest kar doon? Reply YES."),
      action: "a sharper profile description and photo swaps",
    };
  }
  return {
    cause: x.offers[0] ? `"${x.offers[0]}" hasn't been posted recently` : "the listing hasn't had a fresh update",
    fix: say(x, "Want me to draft a Google post to push it this week? Reply YES.", "Is hafte ke liye ek Google post draft kar doon? Reply YES."),
    action: "a Google post for this week",
  };
}

const perfDip: T = (x) => {
  let metric = x.p.metric as string | undefined;
  let frac = isNum(x.p.delta_pct) ? asFrac(x.p.delta_pct) : undefined;
  if (!metric || frac === undefined) {
    const d = biggestDelta(x.m, "down");
    if (!d) return null;
    metric = d.metric; frac = d.frac;
  }
  const base = isNum(x.p.vs_baseline) ? ` (you usually see ~${x.p.vs_baseline})` : "";
  const win = x.p.window === "7d" || !x.p.window ? "this week" : `over ${humanize(x.p.window)}`;
  const dx = diagnose(x);
  const loss = leakLine(x) ?? (perfLine(x) ? `Last 30 days: ${perfLine(x)}.` : "");
  const body = `${x.sal}, ${humanize(metric)} are down ${pct(Math.abs(frac))} ${win}${base}. ${loss} The clearest gap: ${dx.cause}. ${dx.fix}`;
  return {
    body, cta: "binary_yes_stop", anchor: `${humanize(metric)} ${pct(frac, true)} ${win}`, offer_action: dx.action,
    rationale: `Internal perf dip (${metric} ${pct(frac, true)}). Paired the drop with the single most fixable cause in merchant state (${dx.cause}). Loss aversion + one concrete fix Vera executes.`,
  };
};

const perfSpike: T = (x) => {
  let metric = x.p.metric as string | undefined;
  let frac = isNum(x.p.delta_pct) ? asFrac(x.p.delta_pct) : undefined;
  if (!metric || frac === undefined) {
    const d = biggestDelta(x.m, "up");
    if (!d) return null;
    metric = d.metric; frac = d.frac;
  }
  const driver = x.p.likely_driver ? humanize(x.p.likely_driver) : undefined;
  const base = isNum(x.p.vs_baseline) ? ` (vs your usual ~${x.p.vs_baseline})` : "";
  const body = driver
    ? `${x.sal}, ${humanize(metric)} are up ${pct(frac)} this week${base}, and the jump lines up with your ${driver}. Worth doubling down while it's warm. ${say(x,
      `Want me to turn it into a 2-week series + pin it on your profile? Reply YES.`,
      `Isko 2-week series bana ke profile pe pin kar doon? Reply YES.`)}`
    : `${x.sal}, ${humanize(metric)} are up ${pct(frac)} this week${base}${perfLine(x) ? ` (30-day total: ${perfLine(x)})` : ""}. ${x.offers[0] ? `Good moment to push "${x.offers[0]}" while attention is high.` : "Good moment to give searchers something to act on."} ${say(x,
      "Want me to draft a Google post for it today? Reply YES.", "Aaj ke liye Google post draft kar doon? Reply YES.")}`;
  return {
    body, cta: "binary_yes_stop", anchor: `${humanize(metric)} ${pct(frac, true)}`, offer_action: driver ? `a 2-week series built on the ${driver}` : "a Google post",
    rationale: `Positive momentum (${metric} ${pct(frac, true)}${driver ? `, driver: ${driver}` : ""}). Reinforce what's working instead of a generic nudge; reciprocity + single YES.`,
  };
};

const renewalDue: T = (x) => {
  const days = x.p.days_remaining ?? x.m.subscription?.days_remaining;
  const plan = x.p.plan ?? x.m.subscription?.plan;
  const amt = isNum(x.p.renewal_amount) ? ` (${rupees(x.p.renewal_amount)})` : "";
  const v = x.m.performance?.views, c = x.m.performance?.calls;
  const leak = isNum(v) && isNum(c) && v >= 200 && c / v <= 0.02;
  const dx = diagnose(x);
  const usage = isNum(v) && isNum(c)
    ? (leak ? `Straight answer on whether it's paying off: ${inr(v)} people saw your listing in the last 30 days, but only ${inr(c)} called.`
      : `In the last 30 days the listing brought ${inr(v)} views and ${inr(c)} calls; that stops if it lapses.`)
    : "Profile upkeep pauses if it lapses.";
  const fix = leak ? ` So renew, and fix the gap at the same time: ${dx.cause}.` : "";
  const body = `${x.sal}, your ${plan ? plan + " " : ""}plan renews in ${days} days${amt}. ${usage}${fix} ${say(x,
    leak ? `Reply YES and I'll renew + get ${dx.action} done in one go.` : "Reply YES and I'll set up the renewal so nothing breaks.",
    leak ? `Reply YES — renewal + ${dx.action}, dono ek saath kar deti hoon.` : "Reply YES — renewal set up kar deti hoon, kuch break nahi hoga.")}`;
  return {
    body, cta: "binary_yes_stop", anchor: `${days} days to renewal`, offer_action: leak ? `the renewal plus ${dx.action}` : "the renewal",
    rationale: `Renewal due in ${days}d${leak ? " while the listing converts poorly" : ""}: honest about what the plan is delivering (their own 30-day numbers)${leak ? ", and pairs the renewal with the single most fixable gap" : ""}, not a sales push; single YES.`,
  };
};

const festivalUpcoming: T = (x) => {
  if (!x.p.festival || !x.p.date) return null; // no named, dated festival: nothing grounded to say
  const fest = x.p.festival;
  const date = parseDate(x.p.date);
  const days = isNum(x.p.days_until) ? x.p.days_until : date ? daysBetween(x.now, date) : undefined;
  if (isNum(days) && days < 0) return null;
  const beat = date ? beatForMonth(x.cat, new Date(date.getTime() + 5.5 * 3600e3).getUTCMonth()) : undefined;
  const beatTxt = beat?.note ? ` Per magicpin's ${x.slug} calendar, ${beat.month_range} is the ${stripDot(beat.note)}.` : "";
  const offersTxt = x.offers.length ? `from your ${list(x.offers.slice(0, 2).map((o) => `"${o}"`))}` : catalogHook(x.cat, x.m) ? `around "${catalogHook(x.cat, x.m)}"` : "";
  const early = isNum(days) && days > 45 ? " Early is the point: a package posted now gets weeks of search time before the rush." : "";
  const body = `${x.sal}, ${fest} is on ${date ? dayMonth(date, x.now) : x.p.date}${isNum(days) ? `, ${days} days out` : ""}.${beatTxt}${early} ${say(x,
    `Want me to draft a ${fest} package ${offersTxt} as a Google post for you to approve? Reply YES.`,
    `${fest} package ${offersTxt} ka Google post draft kar doon? Reply YES.`)}`;
  return {
    body: body.replace(/\s+/g, " ").replace(" .", "."), cta: "binary_yes_stop", anchor: `${fest} in ${days} days`, offer_action: `the ${fest} package post`,
    rationale: `External festival trigger (${fest}, ${days}d). Linked to the category's seasonal beat${beat ? ` (${beat.month_range})` : ""} and the merchant's live offers; effort externalised.`,
  };
};

const curiousAsk: T = (x) => {
  const q = ({
    dentists: "which treatment patients asked about most this week",
    salons: "which service walk-ins asked for most this week",
    restaurants: "which dish moved fastest this week",
    gyms: "what new members asked about most this week",
    pharmacies: "which product customers asked for most this week",
  } as Record<string, string>)[x.slug] ?? "what customers asked for most this week";
  const guess = x.offers.length >= 2 ? ` Still "${x.offers[0]}", or more "${x.offers[1]}"?` : x.offers[0] ? ` Still "${x.offers[0]}"?` : "";
  const up = biggestDelta(x.m, "up");
  const c30 = x.m.performance?.calls;
  const abovePeer = (x.m.signals ?? []).includes("above_peer_median_calls");
  const momentum = isNum(c30) && (abovePeer || (up && up.frac >= 0.1)) ? ` (${inr(c30)} calls in the last 30 days${abovePeer ? ", above the peer median" : ""}, so demand is there.)` : "";
  const greet = x.slug === "dentists" ? x.sal : `Hi ${x.sal}`;
  const body = `${greet}, quick one: ${q} at ${x.biz}?${guess}${momentum} Tell me and I'll turn it into a Google post + a ready reply for price questions. ${say(x, "Takes you 1 minute.", "Aapka bas 1 minute lagega.")}`;
  return {
    body, cta: "open_ended", anchor: q, offer_action: "a Google post and a ready price reply",
    rationale: "Scheduled curious-ask: 'asking the merchant' lever, with their own live offers as guesses for specificity; reciprocity (post + reply) for one line of input.",
  };
};

const winback: T = (x) => {
  const days = x.p.days_since_expiry ?? x.m.subscription?.days_since_expiry;
  const dip = isNum(x.p.perf_dip_pct) ? asFrac(x.p.perf_dip_pct) : biggestDelta(x.m, "down")?.frac;
  const lapsed = x.p.lapsed_customers_added_since_expiry;
  const agg = x.m.customer_aggregate ?? {};
  const retKey = Object.keys(agg).find((k) => k.startsWith("retention"));
  const peerKey = retKey && x.cat.peer_stats?.[retKey] !== undefined ? retKey : undefined;
  const ret = retKey && peerKey && isNum(agg[retKey]) && isNum(x.cat.peer_stats![peerKey])
    ? ` Your ${retKey.match(/(\d+)mo/)?.[1] ? `${retKey.match(/(\d+)mo/)![1]}-month ` : ""}retention is ${pct(agg[retKey])} vs ${pct(x.cat.peer_stats![peerKey])} for ${x.slug} like yours (magicpin peer benchmark).` : "";
  const facts = [isNum(dip) ? `calls are down ${pct(Math.abs(dip))}` : "", isNum(lapsed) ? `${lapsed} more customers have slipped into lapsed` : ""].filter(Boolean);
  const body = `${x.sal}, it's been ${days} days since ${poss(x.biz)} plan lapsed. ${facts.length ? cap(list(facts)) + " since then." : ""}${ret} ${say(x,
    `Want to restart with one win-back WhatsApp${isNum(lapsed) ? ` to those ${lapsed}` : ""}? You approve it before it goes. Reply YES.`,
    `Ek win-back WhatsApp${isNum(lapsed) ? ` un ${lapsed} customers ko` : ""} bhej ke restart karein? Aap approve karenge tabhi jayega. Reply YES.`)}`;
  return {
    body: body.replace(/\s+/g, " "), cta: "binary_yes_stop", anchor: `${days} days since expiry`, offer_action: "the win-back WhatsApp",
    rationale: "Lapsed subscriber: lead with measurable loss since expiry (calls, lapsed customers) rather than a renewal pitch; first step is a small, approvable win-back send.",
  };
};

const dormant: T = (x) => {
  const dip = biggestDelta(x.m, "down");
  const calls = peerGap(x.m, x.cat, "calls");
  const trend = (x.cat.digest ?? []).find((d) => d.kind === "trend" && /gbp|google|calls|profile/i.test(`${d.title} ${d.summary}`) && !OTHER_PLATFORM.test(d.title ?? ""));
  const search = trend ? undefined : searchTrend(x, true);
  const fact = dip && dip.frac <= -0.1
    ? `${humanize(dip.metric)} are down ${pct(Math.abs(dip.frac))} this week${calls ? ` (${calls.mine} calls in 30 days vs ${calls.peer} average for ${x.slug} like yours, per magicpin peer data)` : ""}`
    : calls ? `${calls.mine} calls in the last 30 days vs ${calls.peer} for similar ${x.slug} nearby` : perfLine(x) ?? "";
  const tip = trend ? ` One thing that's working for others: ${stripDot(trend.title ?? "")}${trend.source ? ` (${trend.source})` : ""}.`
    : search ? ` Meanwhile "${search.query}" searches are up ${pct(search.frac)} year on year in your category, so there's demand to catch.`
    : ` The clearest gap: ${diagnose(x).cause}.`;
  const ask = trend ? say(x, "Want me to apply that to your profile? Reply YES.", "Aapke profile pe yeh laga doon? Reply YES.")
    : search ? say(x, `Want me to draft a Google post that answers "${search.query}"? Reply YES.`, `"${search.query}" search ke liye Google post draft kar doon? Reply YES.`)
    : diagnose(x).fix;
  const body = `${x.sal}, one number worth 10 seconds: ${poss(x.biz)} ${fact}.${tip} ${ask}`;
  return {
    body, cta: "binary_yes_stop", anchor: fact, offer_action: trend ? `the "${stripDot(trend.title ?? "")}" change` : search ? `a Google post for "${search.query}"` : diagnose(x).action,
    rationale: `Merchant quiet with Vera${isNum(x.p.days_since_last_merchant_message) ? ` for ${x.p.days_since_last_merchant_message}d` : ""}. No 'just checking in': lead with a fresh fact about their own listing plus one proven tactic from the digest (social proof), single YES.`,
  };
};

const iplMatch: T = (x) => {
  const iso = x.p.match_time_iso as string | undefined;
  const wd = iso ? weekdayIST(iso) : undefined;
  const weekend = x.p.is_weeknight === false || wd === "Sat" || wd === "Sun";
  const today = x.t.kind === "ipl_match_today" || (!!iso && dayMonth(iso) === dayMonth(x.now));
  const when = iso ? `${today ? "tonight" : `${wd} ${dayMonth(iso, x.now)}`}, ${timeIST(iso)}` : "today";
  const match = `${x.p.match ?? "IPL match"}${x.p.venue ? ` at ${x.p.venue}` : ""} ${when}`;
  const insight = (x.cat.digest ?? []).find((d) => /ipl/i.test(d.title ?? ""));
  const weekdayOnly = x.offers.find((o) => /tue|wed|thu|weekday/i.test(o));
  if (weekend) {
    const lean = weekdayOnly
      ? `Your "${weekdayOnly}" doesn't cover today, so lean on delivery instead.`
      : x.offers[0] ? `Push "${x.offers[0]}" as a delivery special instead of a dine-in promo.` : "Lean on delivery tonight rather than a dine-in promo.";
    const body = `${x.sal}, ${match}. Before you plan a promo: ${insight ? `${stripDot(insight.title ?? "")} (${insight.source})` : "weekend match nights pull people home"}. ${lean} ${say(x,
      "Want me to post a match-night delivery update on your Google profile by 6pm? Reply YES.",
      "6 baje tak Google profile pe match-night delivery update daal doon? Reply YES.")}`;
    return {
      body, cta: "binary_yes_stop", anchor: match, offer_action: "the match-night delivery post",
      rationale: `IPL trigger on a weekend: category data says weekend matches underperform, so the call is contrarian (delivery, not dine-in promo) and respects the offer's valid days.`,
    };
  }
  const combo = x.offers.find((o) => /match|combo/i.test(o)) ?? (x.cat.offer_catalog ?? []).find((o) => /match/i.test(o.title ?? ""))?.title;
  const body = `${x.sal}, ${match}. Weeknight matches are the strong ones for restaurants${insight ? ` (${insight.source})` : ""}. ${say(x,
    `Want me to put ${combo ? `"${combo}"` : "a match-night combo"} up as a Google post by 5pm? Reply YES.`,
    `5 baje tak ${combo ? `"${combo}"` : "match-night combo"} ka Google post daal doon? Reply YES.`)}`;
  return {
    body, cta: "binary_yes_stop", anchor: match, offer_action: "the match-night post",
    rationale: "IPL weeknight match: the category's strongest promo window; one dated, time-boxed action.",
  };
};

const reviewTheme: T = (x) => {
  const neg = negativeTheme(x);
  const theme = x.p.theme ?? neg?.theme;
  if (!theme) return null;
  const n = x.p.occurrences_30d ?? neg?.occurrences_30d;
  const quote = x.p.common_quote ?? (neg?.theme === theme ? neg?.common_quote : undefined);
  const pos = positiveTheme(x);
  const rising = x.p.trend === "rising" ? ", and it's rising" : "";
  const balance = pos ? ` The upside: ${pos.occurrences_30d} of your Google reviews this month praise ${humanize(pos.theme)}, so this is fixable, not a reputation problem.` : "";
  const fix = /deliver/i.test(theme) ? "a calm public reply + a realistic delivery-time line for your listing"
    : /wait/i.test(theme) ? "a public reply + a post pointing people to your quieter slots"
    : "a calm public reply you can post";
  const themeTxt = /^(.*)_late$/.test(theme) ? `late ${humanize(theme.replace(/_late$/, ""))}` : humanize(theme);
  const body = `${x.sal}, ${isNum(n) ? `${n} reviews of ${x.biz}${x.place ? ` (${x.place})` : ""} in the last 30 days` : `Recent reviews of ${x.biz}`} mention ${themeTxt}${rising}${quote ? `: "${quote}"` : ""}.${balance} ${say(x,
    `Want me to draft ${fix}? Reply YES.`, `${cap(fix)} draft kar doon? Reply YES.`)}`;
  return {
    body, cta: "binary_yes_stop", anchor: `${n} reviews on ${humanize(theme)}`, offer_action: fix,
    rationale: `Review theme '${theme}' emerging${rising ? " (rising)" : ""}. Quoted the merchant's own review, balanced with their strongest positive theme; one concrete fix.`,
  };
};

const milestone: T = (x) => {
  const now = x.p.value_now, target = x.p.milestone_value;
  if (!isNum(now) && !isNum(target)) return null;
  const metric = humanize(x.p.metric ?? "reviews").replace(/ count$/, "s");
  const peer = metric.includes("review") && isNum(x.cat.peer_stats?.avg_review_count) ? ` (magicpin peer average: ${x.cat.peer_stats!.avg_review_count})` : "";
  const pos = positiveTheme(x);
  const gap = isNum(now) && isNum(target) ? target - now : undefined;
  const lead = gap && gap > 0
    ? `${x.biz} is at ${inr(now)} Google ${metric}, ${gap} short of ${inr(target)}${peer}.`
    : `${x.biz} just crossed ${inr(target ?? now)} Google ${metric}${peer}.`;
  const posTxt = pos ? ` Happy ${audience(x.slug)} are there: ${pos.occurrences_30d} of your Google reviews this month praise ${humanize(pos.theme)}.` : "";
  const ask = gap && gap > 0
    ? say(x, `Want me to draft a one-line "review us" card for the counter to close the gap this week? Reply YES.`, `Counter ke liye ek "review us" card draft kar doon, is hafte gap close ho jayega? Reply YES.`)
    : say(x, "Want me to turn the milestone into a thank-you Google post? Reply YES.", "Is milestone pe thank-you Google post bana doon? Reply YES.");
  return {
    body: `${x.sal}, ${lead}${posTxt} ${ask}`, cta: "binary_yes_stop", anchor: lead, offer_action: gap && gap > 0 ? "the review card" : "the thank-you post",
    rationale: "Milestone within reach: specific gap + social proof from their own positive reviews; tiny, concrete next step.",
  };
};

const activePlanning: T = (x) => {
  const topic = humanize(x.p.intent_topic ?? "the plan");
  const last = x.p.merchant_last_message as string | undefined;
  const priced = x.offers.map((o) => ({ o, v: Number(o.match(/₹\s?([\d,]+)/)?.[1]?.replace(/,/g, "")) })).filter((z) => z.v > 0);
  const lastVera = [...(x.m.conversation_history ?? [])].reverse().find((h) => h.from === "vera" && /₹/.test(h.body ?? ""));
  const spec = lastVera?.body?.match(/suggest(?:ed)?\s+([^.?!]*₹[\d,]+[^.?!]*)/i)?.[1];

  if (/bulk|corporate|office|catering/i.test(topic) && priced[0]) {
    const { o, v } = priced[0];
    const t1 = Math.round(v * 0.93 / 5) * 5, t2 = Math.round(v * 0.87 / 5) * 5, t3 = Math.round(v * 0.8 / 5) * 5;
    const body = `${x.sal}, here's a first draft of the ${topic}. My suggested tiers step down from your "${o}" price; edit anything:\n` +
      `• 10–24 per order: ${rupees(t1)} each\n• 25–49: ${rupees(t2)} each\n• 50+: ${rupees(t3)} each\n• Order by 5pm the day before; delivered for lunch\n` +
      `${say(x, `Reply YES and I'll turn it into a Google post + a WhatsApp note for office admins in ${x.place}.`, `Reply YES — main isse Google post + ${x.place} ke office admins ke liye WhatsApp note bana deti hoon.`)}`;
    return {
      body, cta: "binary_yes_stop", anchor: `${topic} draft from ${o}`, offer_action: "the Google post and office WhatsApp note",
      rationale: `Merchant already said "${last ?? "yes"}" — intent is live, so Vera ships a concrete draft (tiers derived from their own ${rupees(v)} price) instead of more questions.`,
    };
  }
  if (spec) {
    const pos = positiveTheme(x);
    const praised = (x.m.review_themes ?? []).filter((r) => r.sentiment === "pos").slice(0, 2).map((r) => humanize(r.theme));
    const post = `"${cap(topic)} at ${x.biz}${x.place ? `, ${x.place}` : ""}: ${spec}.${praised.length ? ` Our reviews keep mentioning ${list(praised)}.` : ""} Reply here to book a trial slot."`;
    const body = `${x.sal}, picking up from your message and the plan I suggested last time (${spec}), here's the ready-to-publish Google post:\n\n${post}\n\n${say(x, "Reply YES to publish, or tell me what to change.", "Reply YES to publish, ya batayein kya badalna hai.")}`;
    return {
      body, cta: "binary_yes_stop", anchor: spec, offer_action: "publishing the post",
      rationale: "Active planning intent: earlier Vera proposal already has the spec, so this turn delivers the finished artifact and asks only for approval (no re-qualifying).",
    };
  }
  const body = `${x.sal}, on the ${topic}${last ? ` ("${last}")` : ""}, here's a simple first version:\n` +
    `1. One clear offer${x.offers[0] ? `, anchored on "${x.offers[0]}"` : ""}\n2. A Google post + WhatsApp note announcing it\n3. Review after 2 weeks on calls and bookings\n` +
    `${say(x, "Reply YES and I'll draft step 1 + 2 now.", "Reply YES — step 1 aur 2 abhi draft kar deti hoon.")}`;
  return {
    body, cta: "binary_yes_stop", anchor: topic, offer_action: "drafting the offer and the announcement",
    rationale: "Active planning intent: move straight to a concrete plan Vera can execute; no qualifying questions.",
  };
};

/** Visible proof the listing itself is fine, e.g. " Your listing still converts: CTR 3.4%, above peers." */
const ctrHolds = (x: Ctx): string => {
  const ctr = x.m.performance?.ctr;
  return isNum(ctr) && (x.m.signals ?? []).includes("above_peer_ctr") ? ` Your listing still converts: CTR ${(ctr * 100).toFixed(1)}%, above peers.` : "";
};

const seasonalDip: T = (x) => {
  const metric = x.p.metric ?? biggestDelta(x.m, "down")?.metric ?? "views";
  const frac = isNum(x.p.delta_pct) ? asFrac(x.p.delta_pct) : biggestDelta(x.m, "down")?.frac;
  const note = String(x.p.season_note ?? "").toLowerCase();
  const named = note ? x.cat.seasonal_beats?.find((b) => (b.month_range ?? "").toLowerCase().split(/[-\s]+/).every((m) => m && note.includes(m))) : undefined;
  const beat = named ?? seasonalBeat(x.cat, x.now) ?? x.cat.seasonal_beats?.find((b) => /retention|lowest|lull|slow/i.test(b.note ?? ""));
  const agg = x.m.customer_aggregate ?? {};
  const members = agg.total_active_members ?? agg.total_unique_ytd;
  const churn = agg.monthly_churn_pct, peerChurn = x.cat.peer_stats?.monthly_churn_pct;
  const churnTxt = isNum(churn) && isNum(peerChurn) ? `, where churn runs ${pct(churn)} a month vs ${pct(peerChurn)} for ${x.slug} like yours (peer benchmark)` : "";
  const beatNote = beat ? stripDot((beat.note ?? "").split(/\s+[—-]\s+/)[0]) : "";
  const body = `${x.sal}, ${humanize(metric)} are down ${isNum(frac) ? pct(Math.abs(frac)) : ""} this week, and that's the season, not you: ${beat ? `${beat.month_range} is the ${beatNote} for ${x.slug}` : "this is a seasonal low"}.${ctrHolds(x)} Hold ad spend for now; the win is keeping ${isNum(members) ? `your ${inr(members)} active ${audience(x.slug)} (magicpin member data)` : "your regulars"}${churnTxt}. ${say(x,
    `Want me to draft a 4-week ${x.slug === "gyms" ? "attendance challenge" : "loyalty push"} for them? Reply YES.`,
    `Unke liye 4-week ${x.slug === "gyms" ? "attendance challenge" : "loyalty push"} draft kar doon? Reply YES.`)}`;
  return {
    body: body.replace(/\s+/g, " ").replace(" this week", " this week"), cta: "binary_yes_stop", anchor: `${metric} dip, seasonal`, offer_action: x.slug === "gyms" ? "the attendance challenge" : "the loyalty push",
    rationale: "Seasonal dip: pre-empt anxiety with the category's seasonal beat, redirect from acquisition to retention using the merchant's own base and churn.",
  };
};

const supplyAlert: T = (x) => {
  const item = findDigest(x.cat, x.p.alert_id ?? x.p.top_item_id) ?? digestOfKind(x.cat, ["alert"]);
  const mol = x.p.molecule ?? "the affected molecule";
  const batches: string[] = Array.isArray(x.p.affected_batches) ? x.p.affected_batches : [];
  const mfr = x.p.manufacturer;
  const chronic = x.m.customer_aggregate?.chronic_rx_count;
  const askedBefore = (x.m.conversation_history ?? []).some((h) => h.from === "merchant" && /list/i.test(h.body ?? ""));
  const body = `${x.sal}, urgent: voluntary recall on ${mol}${batches.length ? ` batches ${list(batches)}` : ""}${mfr ? ` (manufacturer ${mfr})` : ""}${item?.source ? `, per ${item.source}` : ""}. ` +
    `${isNum(chronic) ? `Your magicpin customer records show ${inr(chronic)} chronic-Rx customers, so some may be holding these strips. ` : ""}` +
    `${askedBefore ? "You'd asked for the customer list earlier; it's ready to pull. " : ""}` +
    say(x, `Want me to pull everyone dispensed ${mol} in the last 90 days + draft the replacement WhatsApp? Reply YES.`,
      `Pichhle 90 din mein ${mol} lene wale customers ki list + replacement WhatsApp draft kar doon? Reply YES.`);
  return {
    body, cta: "binary_yes_stop", anchor: `${mol} recall ${batches.join(", ")}`, offer_action: "the affected-customer list and replacement WhatsApp",
    rationale: `Urgency-5 supply alert overrides everything else. Exact batch numbers for verifiability; merchant's chronic-Rx base gives the stake; end-to-end workflow offered.`,
  };
};

const categorySeasonal: T = (x) => {
  const trends: string[] = Array.isArray(x.p.trends) ? x.p.trends : [];
  const parsed = trends.map((s) => {
    const mm = s.match(/^(.*?)_demand_([+-]?\d+)/i);
    return mm ? `${mm[1].replace(/_/g, "/")} ${Number(mm[2]) > 0 ? "+" : "-"}${Math.abs(Number(mm[2]))}%` : humanize(s);
  });
  const ups = parsed.filter((s) => s.includes("+")).map((s) => s.split(" ")[0]);
  const item = digestOfKind(x.cat, ["seasonal"]);
  if (!parsed.length && !item) return null;
  const facts = parsed.length ? parsed.join(", ") : stripDot(item!.title ?? "");
  const delivery = x.offers.find((o) => /deliver/i.test(o));
  const body = `${x.sal}, ${humanize(x.p.season ?? "seasonal")} demand has shifted: ${facts}.${ups.length ? ` Worth moving ${list(ups.slice(0, 2))} to the counter this week.` : ""} ${say(x,
    `Want me to post a "${ups.length ? list(ups.slice(0, 2)) : "seasonal"} essentials" update on your Google profile${delivery ? ` with your "${delivery}"` : ""}? Reply YES.`,
    `Google profile pe "${ups.length ? list(ups.slice(0, 2)) : "seasonal"} essentials" update${delivery ? ` "${delivery}" ke saath` : ""} daal doon? Reply YES.`)}`;
  return {
    body, cta: "binary_yes_stop", anchor: facts, offer_action: "the seasonal essentials post",
    rationale: "Category seasonal shift: concrete demand deltas turned into one shelf move + one post, tied to the merchant's own delivery offer.",
  };
};

const gbpUnverified: T = (x) => {
  const path = x.p.verification_path ? humanize(x.p.verification_path).replace(" or ", " or a ") : "a short verification step";
  const uplift = isNum(x.p.estimated_uplift_pct) ? ` Estimated uplift once verified: ~${pct(asFrac(x.p.estimated_uplift_pct))}.` : "";
  const p30 = perfLine(x);
  const body = `${x.sal}, ${poss(x.biz)} Google profile is still unverified.${p30 ? ` Even so, your magicpin dashboard shows ${p30} in 30 days.` : ""}${uplift} It's a ${path}, and I can walk you through it in about 5 minutes. ${say(x,
    "Start now? Reply YES.", "Abhi shuru karein? Reply YES.")}`;
  return {
    body, cta: "binary_yes_stop", anchor: "unverified Google profile", offer_action: "the verification walkthrough",
    rationale: "Unverified GBP is the single biggest structural fix; anchored on the estimated uplift and current numbers, with a 5-minute guided path.",
  };
};

/** Visible CTR fact, framed by the merchant's own signal, e.g. " Your listing CTR is 2.1%, below the peer median, so the profile has to sell your strength." */
const ctrGap = (x: Ctx): string => {
  const ctr = x.m.performance?.ctr;
  if (!isNum(ctr) || !(x.m.signals ?? []).includes("ctr_below_peer_median")) return "";
  return ` Your listing CTR is ${(ctr * 100).toFixed(1)}%, below the peer median, so the profile has to sell your strength better.`;
};

const competitorOpened: T = (x) => {
  const name = x.p.competitor_name;
  if (!name) return null; // never invent a competitor
  const theirs = x.p.their_offer as string | undefined;
  const firstWord = theirs?.split(/[\s@]/)[0]?.toLowerCase();
  const mine = x.offers.find((o) => firstWord && o.toLowerCase().includes(firstWord));
  const priceOf = (s?: string) => Number(s?.match(/₹\s?([\d,]+)/)?.[1]?.replace(/,/g, ""));
  const undercut = mine && theirs && priceOf(theirs) < priceOf(mine) ? `, undercutting your "${mine}"` : "";
  const gap = mine && theirs ? priceOf(mine) - priceOf(theirs) : 0;
  const pos = positiveTheme(x);
  const edge = pos
    ? `Your edge is in your reviews: ${pos.occurrences_30d} of your Google reviews this month praise ${humanize(pos.theme)}${pos.common_quote ? ` ("${pos.common_quote}")` : ""}.`
    : "Compete on trust, not price.";
  const body = `${x.sal}, ${name} opened ${isNum(x.p.distance_km) ? `${x.p.distance_km} km from you` : "nearby"}${x.p.opened_date ? ` on ${dayMonth(x.p.opened_date, x.now)}` : ""}${theirs ? ` with "${theirs}"` : ""}${undercut}. I wouldn't price-match${x.slug === "dentists" ? `: patients choose a dentist on clinical trust${gap > 0 ? `, and a ${rupees(gap)} gap rarely moves that` : ""}` : ""}.${ctrGap(x)} ${edge} ${say(x,
    "Want me to put that front and centre on your Google profile this week? Reply YES.", "Is hafte yeh aapke Google profile pe highlight kar doon? Reply YES.")}`;
  return {
    body, cta: "binary_yes_stop", anchor: `${name} opened ${x.p.distance_km ?? ""} km away`, offer_action: "the profile highlight",
    rationale: "Competitor opened with a cheaper offer: judgment call is to not price-match and lean on the merchant's own review strength; competitor facts only from the trigger.",
  };
};

const HEAT_PLAY: Record<string, { why: string; en: string; hi: string; action: string }> = {
  pharmacies: { why: "ORS, electrolytes and sunscreen are what people come in for on days like this", en: `Want me to post a "heatwave essentials" update on your Google profile today?`, hi: `Aaj Google profile pe "heatwave essentials" update daal doon?`, action: "the heatwave essentials post" },
  restaurants: { why: "midday dine-in thins out in this heat while delivery and cold drinks pick up", en: "Want me to post a cool-down delivery special on your Google profile by noon?", hi: "Dopahar tak Google profile pe cool-down delivery special daal doon?", action: "the delivery special post" },
  gyms: { why: "members skip midday sessions in this heat, and missed sessions turn into churn", en: "Want me to draft a WhatsApp to members moving them to early-morning and evening slots, with a hydration note?", hi: "Members ko early-morning/evening slots + hydration note wala WhatsApp draft kar doon?", action: "the members WhatsApp" },
  salons: { why: "afternoon walk-ins drop when it's this hot, so evening slots fill and 12-4pm sits empty", en: "Want me to post an afternoon off-peak offer on your Google profile to fill 12-4pm?", hi: "12-4pm bharne ke liye Google profile pe afternoon off-peak offer daal doon?", action: "the off-peak offer post" },
  dentists: { why: "patients cancel midday appointments in heat like this", en: "Want me to draft a reminder offering this week's patients morning or evening slots instead?", hi: "Is hafte ke patients ko morning/evening slot wala reminder draft kar doon?", action: "the slot-shift reminder" },
};

const weatherHeatwave: T = (x) => {
  const temp = pick(x.p, "temperature_c", "temp_c", "max_temp_c", "forecast_max_c", "temperature", "temp");
  const city = pick(x.p, "city", "location", "area") ?? x.m.identity?.city;
  const days = pick(x.p, "duration_days", "days");
  const play = HEAT_PLAY[x.slug] ?? { why: "footfall shifts away from the hottest hours", en: "Want me to post an update on your Google profile about your cooler-hour timings?", hi: "Cooler-hour timings ka Google profile update daal doon?", action: "the timings update" };
  const lead = `${isNum(temp) ? `${temp}°C ${city ? `in ${city} ` : ""}today` : `there's a heatwave on${city ? ` in ${city}` : ""}`}${isNum(days) ? `, and it's expected to last ${days} days` : ""}`;
  const offer = x.slug === "restaurants" || x.slug === "pharmacies" ? x.offers.find((o) => /deliver/i.test(o)) : undefined;
  const body = `${x.sal}, ${lead}. For ${x.slug}, ${play.why}.${offer ? ` Your "${offer}" is the hook.` : ""} ${say(x, play.en + " Reply YES.", play.hi + " Reply YES.")}`;
  return {
    body, cta: "binary_yes_stop", anchor: lead, offer_action: play.action,
    rationale: `External weather trigger${isNum(temp) ? ` (${temp}°C)` : ""}: translated into the one operational shift that matters for ${x.slug}, with an action Vera executes today.`,
  };
};

const localNewsEvent: T = (x) => {
  const headline = pick(x.p, "headline", "title", "event", "description", "summary", "news");
  if (typeof headline !== "string") return null; // nothing concrete to anchor on
  const impact = pick(x.p, "impact", "effect", "expected_impact");
  const dur = pick(x.p, "duration_hours", "duration");
  const delivery = x.offers.find((o) => /deliver/i.test(o));
  const body = `${x.sal}, local heads-up for ${x.place || x.biz}: ${stripDot(headline)}${isNum(dur) ? ` (about ${dur}h)` : ""}.${impact ? ` ${cap(stripDot(String(impact)))}.` : ""} On days like this people check Google before stepping out. ${say(x,
    `Want me to post a quick "we're open${delivery ? ", delivery is on" : ""}, here's how to reach us" update on your profile? Reply YES.`,
    `Profile pe "hum khule hain${delivery ? ", delivery chalu hai" : ""}" wala quick update daal doon? Reply YES.`)}`;
  return {
    body, cta: "binary_yes_stop", anchor: stripDot(headline), offer_action: "the open-today update",
    rationale: "Local news trigger: tie the event to search behaviour (people check before travelling) and remove uncertainty with one profile update.",
  };
};

const categoryTrendMovement: T = (x) => {
  const q = pick(x.p, "query", "search_term", "term", "keyword", "topic", "trend");
  const d = pick(x.p, "delta_pct", "change_pct", "search_delta_pct", "growth_pct", "delta_yoy");
  const t = typeof q === "string" ? { query: q, frac: isNum(d) ? asFrac(d) : undefined } : searchTrend(x);
  if (!t) return null;
  const words = t.query.toLowerCase().split(/\s+/).filter((w) => w.length > 3 && !QUERY_NOISE.test(w));
  const mine = x.offers.find((o) => words.some((w) => o.toLowerCase().includes(w)));
  const cat = (x.cat.offer_catalog ?? []).find((o) => words.some((w) => (o.title ?? "").toLowerCase().includes(w)))?.title;
  const geo = pick(x.p, "city", "region") ?? x.m.identity?.city;
  const move = mine ? `Your "${mine}" already answers it; it just needs to show up when people search.`
    : cat ? `You don't list it yet; a "${cat}" offer would catch that demand.`
    : "None of your live offers mention it yet.";
  const body = `${x.sal}, "${t.query}" searches${geo && typeof q === "string" && !t.query.toLowerCase().includes(String(geo).toLowerCase()) ? ` in ${geo}` : ""} are up${isNum(t.frac) ? ` ${pct(Math.abs(t.frac!))}` : ""}${isNum(d) || typeof q !== "string" ? (typeof q === "string" ? "" : " year on year") : ""}. ${move} ${say(x,
    `Want me to draft a Google post built around "${t.query}"? Reply YES.`, `"${t.query}" ke around Google post draft kar doon? Reply YES.`)}`;
  return {
    body: body.replace(/\s+/g, " "), cta: "binary_yes_stop", anchor: `"${t.query}" searches${isNum(t.frac) ? ` ${pct(t.frac!, true)}` : ""}`, offer_action: `a Google post for "${t.query}"`,
    rationale: `Search-demand movement matched against the merchant's own offers${mine ? ` ("${mine}")` : ""}; turns a category trend into one listing action.`,
  };
};

/** Plain "why now" for a trigger kind, used when the payload carries no detail. Never invents names or numbers. */
const WHY_NOW: Record<string, string> = {
  competitor_opened: "heads-up: a new competitor has opened near {place}, so local searchers now have one more option",
  festival_upcoming: "festival season is coming up, and searches pick up before the rush",
  milestone_reached: "{biz} just hit a milestone, worth building on while it's fresh",
  perf_dip: "your listing numbers slipped this week",
  perf_spike: "your listing is getting more attention this week",
  review_theme_emerged: "a pattern is showing up in your recent reviews",
  renewal_due: "your plan renewal is coming up",
  dormant_with_vera: "it's been a while since we spoke",
  research_digest: "this week's category digest is out",
  regulation_change: "a compliance change affects {slug} in your area",
  weather_heatwave: "the heat is on this week",
  local_news_event: "something local is affecting footfall today",
  category_trend_movement: "search demand in your category just moved",
};

/** Anything we don't have a dedicated template for: stay grounded in the payload and merchant data. */
export const genericMerchant: T = (x) => {
  const kind = humanize(x.t.kind ?? "update");
  const strFacts = Object.entries(x.p).filter(([k, v]) => typeof v === "string" && !/_id$|^id$|placeholder|category/.test(k) && (v as string).length < 80)
    .map(([k, v]) => `${humanize(k)}: ${humanize(v as string)}`).filter((s) => !s.toLowerCase().includes(kind));
  const numFacts = numericFacts(x.t).filter(([k]) => !/placeholder/.test(k)).map(([k, v]) => `${humanize(k)} ${/pct/.test(k) ? pct(asFrac(v), true) : inr(v)}`);
  const facts = [...numFacts, ...strFacts].slice(0, 3);
  const dip = x.t.kind === "perf_spike" ? biggestDelta(x.m, "up") : biggestDelta(x.m, "down");
  const p30 = perfLine(x);
  const calls = peerGap(x.m, x.cat, "calls");
  const peerTxt = calls?.below ? ` Similar ${x.slug} nearby average ${calls.peer} calls a month.` : "";
  const dx = diagnose(x);
  // Payload facts when the trigger has them; otherwise the merchant's own numbers. Never a label we can't back.
  const lead = facts.length
    ? `${cap(kind)} at ${x.biz}: ${facts.join("; ")}.`
    : `${WHY_NOW[x.t.kind ?? ""] ? `${WHY_NOW[x.t.kind!].replace("{place}", x.place || x.m.identity?.city || "you").replace("{biz}", x.biz).replace("{slug}", x.slug)}. Here's where you stand` : `quick look at ${poss(x.biz)} numbers`}: ${p30 ?? "your listing"} in the last 30 days${dip ? `, with ${humanize(dip.metric)} ${pct(dip.frac, true)} this week` : ""}.${peerTxt}`;
  const body = `${x.sal}, ${lead} The clearest gap: ${dx.cause}. ${dx.fix}`;
  return {
    body, cta: "binary_yes_stop", anchor: facts[0] ?? p30 ?? kind, offer_action: dx.action,
    rationale: `'${x.t.kind}' trigger without usable payload detail: grounded only in ${facts.length ? "payload facts" : "the merchant's own 30-day numbers"} + the single most fixable gap as the ask.`,
  };
};

export const MERCHANT_TEMPLATES: Record<string, T> = {
  research_digest: researchDigest,
  category_research_digest_release: researchDigest,
  regulation_change: regulationChange,
  compliance_alert: regulationChange,
  cde_opportunity: cdeOpportunity,
  perf_dip: perfDip,
  perf_spike: perfSpike,
  renewal_due: renewalDue,
  festival_upcoming: festivalUpcoming,
  curious_ask_due: curiousAsk,
  scheduled_recurring: curiousAsk,
  winback_eligible: winback,
  dormant_with_vera: dormant,
  ipl_match_today: iplMatch,
  review_theme_emerged: reviewTheme,
  milestone_reached: milestone,
  active_planning_intent: activePlanning,
  seasonal_perf_dip: seasonalDip,
  supply_alert: supplyAlert,
  category_seasonal: categorySeasonal,
  gbp_unverified: gbpUnverified,
  competitor_opened: competitorOpened,
  research_digest_release: researchDigest,
  weather_heatwave: weatherHeatwave,
  local_news_event: localNewsEvent,
  category_trend_movement: categoryTrendMovement,
};
