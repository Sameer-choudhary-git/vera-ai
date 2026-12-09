// Small, pure helpers. Nothing here invents data: every helper either formats a
// value it was given or returns undefined so the caller can skip that clause.

import type { Category, Customer, DigestItem, Merchant, Trigger } from "../types.ts";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Indian digit grouping: 124500 -> "1,24,500". */
export function inr(n: number): string {
  const neg = n < 0;
  const [int, dec] = Math.abs(n).toString().split(".");
  const last3 = int.slice(-3);
  const rest = int.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  const s = (rest ? rest + "," : "") + last3 + (dec ? "." + dec : "");
  return (neg ? "-" : "") + s;
}

export const rupees = (n: number) => `₹${inr(Math.round(n))}`;

/** 0.38 -> "38%"; keeps one decimal only when it matters. */
export function pct(frac: number, signed = false): string {
  const v = Math.round(frac * 1000) / 10;
  const txt = Number.isInteger(v) ? String(v) : v.toFixed(1);
  return (signed && v > 0 ? "+" : "") + txt + "%";
}

/** Value that may already be a percent (40) or a fraction (0.4). */
export function asFrac(v: number): number { return Math.abs(v) > 1.5 ? v / 100 : v; }

export function parseDate(s?: string | null): Date | undefined {
  if (!s) return undefined;
  const d = new Date(s);
  return isNaN(d.getTime()) ? undefined : d;
}

/** Day-month in India time, e.g. "15 Dec". Adds the year when it differs from `now`. */
export function dayMonth(s: string | Date, now?: Date): string {
  const d = typeof s === "string" ? parseDate(s) : s;
  if (!d) return String(s);
  const ist = new Date(d.getTime() + 5.5 * 3600e3);
  const base = `${ist.getUTCDate()} ${MONTHS[ist.getUTCMonth()]}`;
  if (now && new Date(now.getTime() + 5.5 * 3600e3).getUTCFullYear() !== ist.getUTCFullYear()) {
    return `${base} ${ist.getUTCFullYear()}`;
  }
  return base;
}

export function weekdayIST(s: string): string | undefined {
  const d = parseDate(s);
  if (!d) return undefined;
  return DAYS[new Date(d.getTime() + 5.5 * 3600e3).getUTCDay()];
}

export function timeIST(s: string): string | undefined {
  const d = parseDate(s);
  if (!d) return undefined;
  const ist = new Date(d.getTime() + 5.5 * 3600e3);
  let h = ist.getUTCHours();
  const m = ist.getUTCMinutes();
  const ap = h >= 12 ? "pm" : "am";
  h = h % 12 || 12;
  return m ? `${h}:${String(m).padStart(2, "0")}${ap}` : `${h}${ap}`;
}

export function daysBetween(from: Date, to: Date): number {
  return Math.round((to.getTime() - from.getTime()) / 86400e3);
}

/** "delivery_late" -> "delivery late"; "6_month_cleaning" -> "6-month cleaning". */
export function humanize(s?: string | null): string {
  if (!s) return "";
  return s.replace(/(\d+)_(month|week|day|year)/g, "$1-$2").replace(/_/g, " ").trim();
}

export function cap(s: string): string { return s ? s[0].toUpperCase() + s.slice(1) : s; }

export function list(items: string[], conj = "and"): string {
  const xs = items.filter(Boolean);
  if (xs.length <= 1) return xs.join("");
  return xs.slice(0, -1).join(", ") + ` ${conj} ` + xs[xs.length - 1];
}

export function firstSentences(text: string | undefined, n = 1): string {
  if (!text) return "";
  // Split on sentence ends, but not inside decimals ("1.5 mSv") or after "Dr." / initials ("R.").
  const parts = text.split(/(?<!\b(?:Dr|Mr|Mrs|Ms|St|vs|No|[A-Z])\.)(?<=[.!?])\s+(?=[A-Z0-9"'(])/);
  return parts.slice(0, n).join(" ").trim();
}

/** Remove a trailing full stop so a fragment can be embedded mid-sentence. */
export const stripDot = (s: string) => s.replace(/[.\s]+$/, "");

// ---------------------------------------------------------------------------
// Merchant / category readers

export function ownerName(m: Merchant): string | undefined {
  const n = m.identity?.owner_first_name?.trim();
  return n || undefined;
}

/** How Vera addresses the merchant. Dentists get "Dr. X" (without doubling a "Dr." prefix). */
export function salutation(m: Merchant, c?: Category): string {
  const owner = ownerName(m);
  const slug = c?.slug ?? m.category_slug ?? "";
  if (!owner) return m.identity?.name ? `${m.identity.name} team` : "Hi";
  if (/^dr\.?\s/i.test(owner)) return owner.replace(/^dr\.?\s*/i, "Dr. ");
  if (slug === "dentists") return `Dr. ${owner}`;
  return owner;
}

/** "Sunrise Medicos" -> "Sunrise Medicos'"; "Studio11" -> "Studio11's". */
export const poss = (s: string) => (/s$/i.test(s) ? `${s}'` : `${s}'s`);

export function bizName(m: Merchant): string { return m.identity?.name ?? "your business"; }

export function placeLabel(m: Merchant): string {
  return m.identity?.locality ?? m.identity?.city ?? "";
}

/** Hinglish only when the merchant speaks Hindi AND the category voice code-mixes Hindi. */
export function useHinglish(m: Merchant, c?: Category): boolean {
  const langs = (m.identity?.languages ?? []).map((l) => l.toLowerCase());
  const mix = (c?.voice?.code_mix ?? "").toLowerCase();
  return langs.includes("hi") && (mix.startsWith("hindi") || mix === "");
}

export function activeOffers(m: Merchant): string[] {
  return (m.offers ?? []).filter((o) => (o.status ?? "active") === "active" && o.title).map((o) => o.title!);
}

/** Catalog offer best suited to acquisition: cheapest priced service first, then free ones. */
export function catalogHook(c?: Category, m?: Merchant): string | undefined {
  const cat = c?.offer_catalog ?? [];
  // Prefer a catalog offer that matches what the business is (a "Pizza Spot" gets the pizza offer).
  const nameWords = (m?.identity?.name ?? "").toLowerCase().split(/\W+/).filter((w) => w.length > 3);
  const named = cat.find((o) => nameWords.some((w) => (o.title ?? "").toLowerCase().includes(w)));
  if (named?.title) return named.title;
  // Catalog order puts the category's flagship first (e.g. "Dental Cleaning @ ₹299").
  const priced = cat.filter((o) => o.type === "service_at_price" && o.title);
  return priced[0]?.title ?? cat.find((o) => o.title)?.title;
}

export function signalSet(m: Merchant): Set<string> {
  return new Set((m.signals ?? []).map((s) => s.split(":")[0].toLowerCase()));
}

export function signalValue(m: Merchant, name: string): string | undefined {
  const s = (m.signals ?? []).find((x) => x.toLowerCase().startsWith(name + ":"));
  return s?.split(":")[1];
}

export function findDigest(c: Category | undefined, id?: string | null): DigestItem | undefined {
  if (!c?.digest || !id) return undefined;
  return c.digest.find((d) => d.id === id);
}

export function digestOfKind(c: Category | undefined, kinds: string[]): DigestItem | undefined {
  return c?.digest?.find((d) => d.kind && kinds.includes(d.kind));
}

/** Seasonal beat whose month range covers `now` (handles "Nov-Feb", "Jan", "Feb 14"). */
export function seasonalBeat(c: Category | undefined, now: Date): { month_range?: string; note?: string } | undefined {
  const month = new Date(now.getTime() + 5.5 * 3600e3).getUTCMonth();
  return c?.seasonal_beats?.find((b) => monthInRange(month, b.month_range ?? ""));
}

export function beatForMonth(c: Category | undefined, month: number) {
  return c?.seasonal_beats?.find((b) => monthInRange(month, b.month_range ?? ""));
}

function monthInRange(month: number, range: string): boolean {
  const idx = (s: string) => MONTHS.findIndex((m) => s.trim().toLowerCase().startsWith(m.toLowerCase()));
  const [a, b] = range.split("-");
  const start = idx(a ?? "");
  if (start < 0) return false;
  const end = b ? idx(b) : start;
  if (end < 0) return month === start;
  return start <= end ? month >= start && month <= end : month >= start || month <= end;
}

/** Largest-magnitude 7-day delta, optionally only drops or only gains. */
export function biggestDelta(m: Merchant, dir: "down" | "up"): { metric: string; frac: number } | undefined {
  const d = m.performance?.delta_7d ?? {};
  let best: { metric: string; frac: number } | undefined;
  for (const [k, v] of Object.entries(d)) {
    if (!isNum(v) || k.startsWith("ctr")) continue;
    if (dir === "down" ? v >= 0 : v <= 0) continue;
    if (!best || Math.abs(v) > Math.abs(best.frac)) best = { metric: k.replace(/_pct$/, ""), frac: v };
  }
  return best;
}

/** Peer comparison sentence fragment for a 30-day metric, only when the peer number exists. */
export function peerGap(m: Merchant, c: Category | undefined, metric: "views" | "calls" | "directions" | "ctr"):
  { mine: number; peer: number; below: boolean } | undefined {
  const mine = m.performance?.[metric];
  const peer = c?.peer_stats?.[metric === "ctr" ? "avg_ctr" : `avg_${metric}_30d`];
  if (!isNum(mine) || !isNum(peer)) return undefined;
  return { mine, peer, below: mine < peer };
}

export function hasTaboo(text: string, c?: Category): string | undefined {
  const low = text.toLowerCase();
  return (c?.voice?.vocab_taboo ?? []).map((t) => t.replace(/\s*\(.*\)\s*/, "").toLowerCase())
    .find((t) => t && low.includes(t));
}

// ---------------------------------------------------------------------------
// Customer readers

export function customerFirstName(cu: Customer): string | undefined {
  const raw = cu.identity?.name?.trim();
  if (!raw || raw.startsWith("(")) return undefined;
  return raw.replace(/\s*\(.*\)\s*/, "").trim() || undefined;
}

/** "Aanya (parent: Sneha)" -> "Sneha". */
export function parentName(cu: Customer): string | undefined {
  return cu.identity?.name?.match(/parent:\s*([^)]+)/i)?.[1]?.trim();
}

export type CustLang = "en" | "hinglish" | "hindi" | "ta" | "te" | "kn" | "mr";

export function customerLang(cu?: Customer): CustLang {
  const p = (cu?.identity?.language_pref ?? "en").toLowerCase();
  if (p === "hi") return "hindi";
  if (p.startsWith("hi")) return "hinglish";
  if (p.startsWith("ta")) return "ta";
  if (p.startsWith("te")) return "te";
  if (p.startsWith("kn")) return "kn";
  if (p.startsWith("mr")) return "mr";
  return "en";
}

export function greeting(lang: CustLang, name?: string): string {
  const who = name ? ` ${name}` : "";
  switch (lang) {
    case "hindi": return `Namaste${who} ji`;
    case "ta": return `Vanakkam${who}`;
    case "te": return `Namaskaram${who}`;
    case "kn": return `Namaskara${who}`;
    case "mr": return `Namaskar${who}`;
    default: return `Hi${who}`;
  }
}

export function hasConsent(cu: Customer | undefined): boolean {
  if (!cu) return false;
  if (cu.preferences?.reminder_opt_in === false) return false;
  const scope = cu.consent?.scope;
  if (Array.isArray(scope) && scope.length === 0) return false;
  if (cu.consent && cu.consent.opted_in_at === null) return false;
  return true;
}

export function preferredSlot(cu?: Customer): string | undefined {
  const s = cu?.preferences?.preferred_slots;
  if (typeof s !== "string") return undefined;
  return humanize(s).replace(/\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*/gi, (w) => w[0].toUpperCase() + w.slice(1));
}

/** Payload numbers keyed by name, for the generic fallback composer. */
export function numericFacts(t: Trigger): [string, number][] {
  return Object.entries(t.payload ?? {}).filter(([, v]) => isNum(v)) as [string, number][];
}
