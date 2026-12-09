import type { Category, Customer, Cta, Merchant, Trigger } from "../types.ts";
import { activeOffers, placeLabel, bizName, salutation, useHinglish } from "./helpers.ts";

/** Everything a template needs, resolved once. */
export interface Ctx {
  cat: Category;
  m: Merchant;
  t: Trigger;
  cu?: Customer;
  now: Date;
  p: Record<string, any>; // trigger payload
  sal: string;            // how to address the merchant
  biz: string;
  place: string;
  slug: string;
  hinglish: boolean;
  offers: string[];       // merchant's active offer titles
}

/** What a template returns. index.ts adds send_as, suppression key and template fields. */
export interface Draft {
  body: string;
  cta: Cta;
  /** Why this message, which signal was chosen, which lever is used. */
  rationale: string;
  /** Short noun phrase for the thing Vera offered, e.g. "the 3 Google posts". */
  offer_action?: string;
  /** The single fact the message is anchored on, used as template param {{2}}. */
  anchor: string;
}

export function buildCtx(cat: Category, m: Merchant, t: Trigger, cu: Customer | undefined, now: Date): Ctx {
  return {
    cat, m, t, cu, now,
    p: t.payload ?? {},
    sal: salutation(m, cat),
    biz: bizName(m),
    place: placeLabel(m),
    slug: cat.slug ?? m.category_slug ?? "",
    hinglish: useHinglish(m, cat),
    offers: activeOffers(m),
  };
}

/** Pick the English or the Hinglish phrasing of a closing ask. */
export const say = (x: Ctx, en: string, hi: string) => (x.hinglish ? hi : en);
