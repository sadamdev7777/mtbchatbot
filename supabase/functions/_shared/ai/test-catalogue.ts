// The catalogue scenarios run against: the agent's own package, with its real dates and prices, but with seat counts
// that are always the same (one date has exactly 8 seats, the rest plenty). Scenarios name dates and prices with
// placeholders ({month}, {date}, {child_no_bed}), filled in here, so they stay right when the package's dates change.
import { capRows, MAX_ROWS } from "../core/rules.ts";
import type { ProductDate, SearchResult, TravelBoostProvider } from "../providers/travelboost.ts";

const MONTHS = ["Januari", "Februari", "Mac", "April", "Mei", "Jun", "Julai", "Ogos", "September", "Oktober", "November", "Disember"];
export const SHORT_SEATS = 8;
const PLENTY = 20;

/** "8–16 April 2027", or "28 April – 5 Mei 2027" across two months. */
export function dateRange(start: string, end: string): string {
  const [y1, m1, d1] = start.split("-").map(Number), [y2, m2, d2] = end.split("-").map(Number);
  if (y1 === y2 && m1 === m2) return `${d1}–${d2} ${MONTHS[m1 - 1]} ${y1}`;
  return `${d1} ${MONTHS[m1 - 1]}${y1 === y2 ? "" : ` ${y1}`} – ${d2} ${MONTHS[m2 - 1]} ${y2}`;
}

/** Picks the month to test with: a few weeks ahead, with at least two dates and few enough to fit one list. */
export function pickMonth(rows: ProductDate[], now = Date.now()): { month: string; dates: ProductDate[] } | null {
  const by = new Map<string, ProductDate[]>();
  const from = new Date(now + 21 * 86400000).toISOString().slice(0, 10);
  const seen = new Set<string>();
  for (const r of [...rows].sort((a, b) => a.start_date.localeCompare(b.start_date))) {
    if (r.start_date < from || seen.has(r.start_date)) continue; // one group a day, so a date means one trip
    seen.add(r.start_date);
    const m = r.start_date.slice(0, 7);
    by.set(m, [...(by.get(m) ?? []), r]);
  }
  const months = [...by.entries()];
  const best = months.find(([, l]) => l.length >= 2) ?? months[0];
  return best ? { month: best[0], dates: best[1].slice(0, 6) } : null;
}

export interface TestCatalogue { tb: TravelBoostProvider; vars: Record<string, string> }

export async function testCatalogue(live: TravelBoostProvider, productIds: string[], now = Date.now()): Promise<TestCatalogue | null> {
  if (!productIds.length) return null;
  const all = (await live.searchProducts({ destination: "", product_ids: productIds, pax: 1, limit: 400 })).rows;
  const pick = pickMonth(all, now);
  if (!pick) return null;
  const target = pick.dates[Math.min(1, pick.dates.length - 1)];
  const keep = new Set(pick.dates.map((d) => d.group_id));
  const rows = all.filter((r) => !r.start_date.startsWith(pick.month) || keep.has(r.group_id))
    .map((r) => ({ ...r, available: r.group_id === target.group_id ? SHORT_SEATS : Math.max(r.available, PLENTY) }));
  const mine = (ids?: string[]) => !ids?.length || ids.some((x) => productIds.includes(x));

  const tb: TravelBoostProvider = {
    mode: live.mode,
    async searchProducts(q): Promise<SearchResult> {
      if (!mine(q.product_ids)) return await live.searchProducts(q);
      const pax = q.pax ?? 1;
      let list = q.product_ids?.length ? rows.filter((r) => q.product_ids!.includes(r.product_id)) : rows;
      if (q.month) list = list.filter((r) => r.start_date.startsWith(q.month!));
      if (q.airline?.trim()) list = list.filter((r) => (r.airline ?? "").toLowerCase().includes(q.airline!.trim().toLowerCase()));
      const enough = list.filter((r) => r.available >= pax);
      const short = list.filter((r) => r.available < pax);
      return { rows: capRows([...enough, ...short], q.limit ?? MAX_ROWS), total: list.length, exactMatches: enough.length };
    },
    getProduct: (id) => live.getProduct(id),
    findCustomer: () => Promise.resolve(null),
    getBooking: () => Promise.resolve(null),
    getInvoice: () => Promise.resolve(null),
    // TravelCRM's link is only a form; a link that would hold seats is never made by a test (see readOnly in sandbox.ts).
    createLockLink: (i) => live.createLockLink(i),
    recordPayment: () => Promise.reject(new Error("test")),
    updatePassengers: () => Promise.reject(new Error("test")),
    ...(live.itineraryForDate ? { itineraryForDate: (id: string) => live.itineraryForDate!(id) } : {}),
    ...(live.toursOf ? { toursOf: (id: string) => live.toursOf!(id) } : {}),
    ...(live.packageNames ? { packageNames: () => live.packageNames!() } : {}),
    ...(live.listPackages ? { listPackages: () => live.listPackages!() } : {}),
  };
  const [y, m] = pick.month.split("-").map(Number);
  const vars: Record<string, string> = { month: `${MONTHS[m - 1]} ${y}`, date: dateRange(target.start_date, target.end_date) };
  if (target.price_child_no_bed) vars.child_no_bed = target.price_child_no_bed.toLocaleString("en-US");
  return { tb, vars };
}

/** Fills the placeholders in a scenario. Null when it needs one this package has no value for (e.g. no child price). */
export function fillScenario<T extends { customer_messages: string[]; rubric: string; checks: Record<string, any> }>(s: T, vars: Record<string, string>): T | null {
  let missing = false;
  const fill = (t: string) => t.replace(/\{([a-z_]+)\}/g, (all, k) => { if (vars[k] === undefined) { missing = true; return all; } return vars[k]; });
  const words = (v: unknown) => (Array.isArray(v) ? v.map((x) => (typeof x === "string" ? fill(x) : x)) : v);
  const checks = Object.fromEntries(Object.entries(s.checks ?? {}).map(([k, v]) => [k, words(v)]));
  const out = { ...s, customer_messages: s.customer_messages.map(fill), rubric: fill(s.rubric), checks };
  return missing ? null : out;
}
