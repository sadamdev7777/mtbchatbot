// The company-wide discount (companies.settings.discount): a fixed amount off the adult price until a date.
// The tools subtract it, so the assistant never does the sum itself. Children, infants and single rooms keep their price.
export interface Discount { adult: number; sabah: number; until: string }

const SABAH = /sabah|domesti[ck]|kundasang|kinabalu|semporna|mabul|\bkk\b/i;

/** The discount in force today (Malaysia time), or null. */
export function activeDiscount(settings: Record<string, unknown> | null | undefined, now = new Date()): Discount | null {
  const d = settings?.discount as Partial<Discount> | undefined;
  if (!d || !(Number(d.adult) > 0) || !d.until) return null;
  const today = new Date(now.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
  return today <= d.until ? { adult: Number(d.adult), sabah: Number(d.sabah ?? d.adult), until: d.until } : null;
}

/** Fields for one price: what the adult pays, the normal price and the amount off. Unchanged when there is no discount. */
export function adultPrice(price: number, packageName: string | null | undefined, d: Discount | null): { price_adult: number; price_adult_normal?: number; discount_per_adult?: number } {
  const off = d ? (SABAH.test(packageName ?? "") ? d.sabah : d.adult) : 0;
  return off > 0 && price > off ? { price_adult: price - off, price_adult_normal: price, discount_per_adult: off } : { price_adult: price };
}
