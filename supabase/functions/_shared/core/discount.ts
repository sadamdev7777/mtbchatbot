// Discounts come from the booking system, date by date: TravelCRM says how much is off for an adult or a single room,
// for how many more people, and which campaign it belongs to. Its public feed does not say when a campaign ends, so the
// last day per campaign is kept in companies.settings.promo_until ({"YES2026": "2026-12-31"}).
export interface DiscountedDate { price_adult: number; price_single?: number; discount?: number; promo_seats?: number; campaign?: string }
export type PromoUntil = Record<string, string>;

/** Today in Malaysia, YYYY-MM-DD. */
const today = (now: Date) => new Date(now.getTime() + 8 * 3600_000).toISOString().slice(0, 10);

/** The amount off per adult for this date now; 0 when there is none, the promo seats are gone or the campaign is over. */
export function amountOff(x: DiscountedDate, until: PromoUntil, now = new Date()): number {
  const off = Number(x.discount ?? 0), end = until[x.campaign ?? ""];
  if (!(off > 0) || x.price_adult <= off || (x.promo_seats ?? 1) <= 0) return 0;
  return end && today(now) > end ? 0 : off;
}

export interface Offer { price_adult: number; price_adult_normal?: number; discount_per_adult?: number; promo_seats_left?: number; promo_until?: string }

/** Price fields for one date: what an adult pays now and, with a discount, the normal price, the seats left at it and its last day. */
export function offer(x: DiscountedDate, until: PromoUntil, now = new Date()): Offer {
  const off = amountOff(x, until, now), end = until[x.campaign ?? ""];
  if (!off) return { price_adult: x.price_adult };
  return { price_adult: x.price_adult - off, price_adult_normal: x.price_adult, discount_per_adult: off,
    ...(x.promo_seats !== undefined ? { promo_seats_left: x.promo_seats } : {}), ...(end ? { promo_until: end } : {}) };
}

/** What all the adults pay together: TravelCRM gives the discount only to as many people as there are promo seats left. */
export function adultsTotal(adults: number, p: { price_adult: number; price_adult_normal?: number; promo_seats_left?: number }): number {
  if (!p.price_adult_normal) return adults * p.price_adult;
  const cheap = Math.min(adults, p.promo_seats_left ?? adults);
  return cheap * p.price_adult + (adults - cheap) * p.price_adult_normal;
}
