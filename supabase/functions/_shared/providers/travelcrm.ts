// TravelCRM (app.travelcrm.co) as a read-only source of tour dates, prices and seats.
// Uses TravelCRM's public package list (GET {base}/api/products), the same feed its own website uses.
// Bookings, invoices and payments stay in TravelCRM: staff handle them there.
import { capRows, MAX_ROWS } from "../core/rules.ts";
import { type Booking, type Customer, type Invoice, type LockLink, netAdult, type PackageSummary, type Passenger, type Product, type ProductDate, type SearchResult, summarisePackages, type TravelBoostProvider } from "./travelboost.ts";

interface CrmGroup {
  id: number; code: string; departureDate: string; travelDate?: string; flight?: string | null;
  price: { adult: number; children?: number; childrenNoBed?: number; infant?: number; single?: number; discount?: number };
  /** The promotion on this date: people it is still open to, and the campaign's name. */
  promoSeats?: number | null; promoCampaign?: string | null;
  capacity: number; available: number; itinerary?: string | null; bookingUrl?: string | null; airline?: string | null;
}
interface CrmPackage { id: number; name: string; code: string; deposit?: number; groups: CrmGroup[] }

export const DEFAULT_TRAVELCRM_URL = "https://app.travelcrm.co";

/** "4H3M KK & KUNDASANG" → 4 days. Falls back to 1. */
export function daysFrom(...texts: (string | undefined | null)[]): number {
  for (const t of texts) {
    const m = String(t ?? "").match(/(\d+)\s*H\s*\d*\s*M/i) ?? String(t ?? "").match(/(\d+)\s*D\s*\d*\s*N/i);
    if (m) return Math.max(1, Number(m[1]));
  }
  return 1;
}

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Every word of the destination (ignoring "&", "dan", "-") must appear in the package or group name. */
export function matchesDestination(destination: string, ...names: string[]): boolean {
  const hay = names.join(" ").toLowerCase();
  const words = destination.toLowerCase().split(/[\s&,\-]+/).filter((w) => w && w !== "dan" && w !== "and");
  return words.length > 0 && words.every((w) => hay.includes(w));
}

/**
 * The tour a departure belongs to, without the internal group label. MTB opens a second group
 * ("GROUP 🅰️", "GROUP 🅱️") when one date sells well: same tour, same itinerary, and the customer
 * never needs to know there are two.
 */
export function tourName(code: string | null | undefined): string {
  return String(code ?? "").toUpperCase().replace(/\s*\b(GROUP|GRP|KUMPULAN)\b.*$/u, "").replace(/\s+-\s+/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * One row per tour per date. When a date has several groups of the same tour, keep the best one
 * for this customer: the cheapest group that still has enough seats, otherwise the one with the
 * most seats left.
 */
export function bestGroupPerDate(rows: ProductDate[], pax: number): ProductDate[] {
  const byDate = new Map<string, ProductDate[]>();
  for (const r of rows) {
    const key = `${r.product_id}|${tourName(r.destination)}|${r.start_date}`;
    byDate.set(key, [...(byDate.get(key) ?? []), r]);
  }
  return [...byDate.values()].map((list) => {
    const enough = list.filter((r) => r.available >= pax);
    return enough.length
      ? enough.sort((a, b) => netAdult(a) - netAdult(b) || b.available - a.available)[0]
      : list.sort((a, b) => b.available - a.available || netAdult(a) - netAdult(b))[0];
  });
}

const AIRLINES: Record<string, string> = { "air-asia-x": "AirAsia X", "air-asia": "AirAsia", "airasia": "AirAsia", "emirates": "Emirates", "turkish-airlines": "Turkish Airlines", "malaysia-airlines": "Malaysia Airlines", "batik-air": "Batik Air", "qatar-airways": "Qatar Airways", "etihad": "Etihad", "saudia": "Saudia", "singapore-airlines": "Singapore Airlines" };

/** TravelCRM names the airline by its logo file: ".../airlines/air-asia-x.svg" → "AirAsia X". */
export function airlineName(logo: string | null | undefined): string | undefined {
  const key = String(logo ?? "").split("/").pop()?.replace(/\.\w+$/, "").toLowerCase();
  if (!key) return undefined;
  return AIRLINES[key] ?? key.split("-").map((w) => w[0]?.toUpperCase() + w.slice(1)).join(" ");
}

/** "airasia", "Air Asia X" and "AirAsia X" are the same thing to a customer. */
const squash = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, "");

export function toProductDates(pkgs: CrmPackage[]): ProductDate[] {
  const out: ProductDate[] = [];
  for (const p of pkgs) {
    for (const g of p.groups ?? []) {
      if (!g.departureDate) continue;
      const days = daysFrom(g.code, p.name);
      out.push({
        group_id: String(g.id), product_id: String(p.id), product_name: p.name, destination: g.code || p.name,
        start_date: g.departureDate, end_date: addDays(g.departureDate, days - 1),
        price_adult: Number(g.price?.adult ?? 0), price_child: Number(g.price?.children ?? g.price?.adult ?? 0), price_infant: Number(g.price?.infant ?? 0),
        ...(Number(g.price?.childrenNoBed) > 0 ? { price_child_no_bed: Number(g.price!.childrenNoBed) } : {}),
        ...(Number(g.price?.single) > 0 ? { price_single: Number(g.price!.single) } : {}),
        available: Math.max(0, Number(g.available ?? 0)), deposit: Number(p.deposit ?? 0),
        ...(Number(g.price?.discount) > 0 ? { discount: Number(g.price!.discount), ...(g.promoSeats !== null && g.promoSeats !== undefined ? { promo_seats: Number(g.promoSeats) } : {}), ...(g.promoCampaign ? { campaign: g.promoCampaign } : {}) } : {}),
        ...(airlineName(g.airline) ? { airline: airlineName(g.airline) } : {}),
      });
    }
  }
  return out;
}

/** Shared store for the product list (a DB table in production) so every request doesn't hit TravelCRM. */
export interface CrmCacheStore {
  get(key: string): Promise<{ data: unknown; fetched_at: string } | null>;
  set(key: string, data: unknown): Promise<void>;
}
const FRESH_MS = 10 * 60_000; // reuse the list for 10 minutes
const STALE_MS = 24 * 3600_000; // if TravelCRM is down or rate-limited, a list up to a day old beats no answer
const memory = new Map<string, { data: CrmPackage[]; at: number }>();

export class TravelCrmSource implements TravelBoostProvider {
  readonly mode = "real" as const;
  private cache: Promise<CrmPackage[]> | null = null;
  constructor(private baseUrl: string = DEFAULT_TRAVELCRM_URL, private fetcher: typeof fetch = fetch, private store: CrmCacheStore | null = null) {}

  private url() { return `${(this.baseUrl || DEFAULT_TRAVELCRM_URL).replace(/\/$/, "")}/api/products`; }

  private async fetchList(): Promise<CrmPackage[]> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await this.fetcher(this.url(), { headers: { accept: "application/json" } });
      if (res.status === 429 && attempt === 0) { await new Promise((r) => setTimeout(r, 1500)); continue; }
      if (!res.ok) throw new Error(`TravelCRM ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const data = await res.json();
      if (!Array.isArray(data)) throw new Error("TravelCRM returned an unexpected format");
      return data as CrmPackage[];
    }
    throw new Error("TravelCRM 429: too many requests");
  }

  private packages(): Promise<CrmPackage[]> {
    this.cache ??= (async () => {
      const key = this.url();
      const now = Date.now();
      const mem = memory.get(key);
      if (mem && now - mem.at < FRESH_MS) return mem.data;
      const stored = await this.store?.get(key).catch(() => null) ?? null;
      const storedAt = stored ? Date.parse(stored.fetched_at) : 0;
      if (stored && Array.isArray(stored.data) && now - storedAt < FRESH_MS) {
        memory.set(key, { data: stored.data as CrmPackage[], at: storedAt });
        return stored.data as CrmPackage[];
      }
      try {
        const list = await this.fetchList();
        memory.set(key, { data: list, at: now });
        await this.store?.set(key, list).catch(() => {});
        return list;
      } catch (e) {
        const stale = mem && now - mem.at < STALE_MS ? mem.data
          : stored && Array.isArray(stored.data) && now - storedAt < STALE_MS ? stored.data as CrmPackage[] : null;
        if (stale) return stale;
        throw e;
      }
    })();
    return this.cache;
  }

  async searchProducts(q: { destination?: string; product_ids?: string[]; month?: string; pax?: number; airline?: string; limit?: number }): Promise<SearchResult> {
    const pax = q.pax ?? 1;
    let rows = toProductDates(await this.packages());
    // Agent product IDs only apply when they are TravelCRM package IDs (numbers).
    const ids = (q.product_ids ?? []).filter((x) => /^\d+$/.test(x));
    if (ids.length) rows = rows.filter((r) => ids.includes(r.product_id));
    else if (q.destination) rows = rows.filter((r) => matchesDestination(q.destination!, r.product_name, r.destination));
    if (q.month) rows = rows.filter((r) => r.start_date.startsWith(q.month!));
    if (q.airline?.trim()) rows = rows.filter((r) => squash(r.airline ?? "").includes(squash(q.airline!)) || squash(q.airline!).includes(squash(r.airline ?? "~")));
    rows = bestGroupPerDate(rows.filter((r) => Date.parse(r.start_date) > Date.now()), pax).sort((a, b) => a.start_date.localeCompare(b.start_date));
    const total = rows.length;
    const enough = rows.filter((r) => r.available >= pax);
    const short = rows.filter((r) => r.available < pax && r.available > 0).sort((a, b) => b.available - a.available);
    return { rows: capRows([...enough, ...short], q.limit ?? MAX_ROWS), total, exactMatches: enough.length };
  }

  /**
   * One itinerary file to stand for a package. Each departure has its own file; this takes the next
   * departure of the tour that has the most dates in the package (a package can hold more than one tour).
   */
  async itineraryFile(productId: string): Promise<{ url: string; date: string; tour: string; tours: string[] } | null> {
    const p = (await this.packages()).find((x) => String(x.id) === productId);
    const today = new Date().toISOString().slice(0, 10);
    const groups = (p?.groups ?? []).filter((g) => g.itinerary && g.departureDate && g.departureDate >= today).sort((a, b) => a.departureDate.localeCompare(b.departureDate));
    if (!groups.length) return null;
    const count = new Map<string, number>();
    for (const g of groups) count.set(tourName(g.code), (count.get(tourName(g.code)) ?? 0) + 1);
    const tours = [...count.entries()].sort((a, b) => b[1] - a[1]).map(([code]) => code);
    const g = groups.find((x) => tourName(x.code) === tours[0])!;
    return { url: g.itinerary!, date: g.departureDate, tour: tours[0], tours };
  }

  async itineraryForDate(groupId: string): Promise<{ url: string; tour: string; date: string; package?: string } | null> {
    const p = (await this.packages()).find((x) => (x.groups ?? []).some((g) => String(g.id) === groupId));
    const g = (p?.groups ?? []).find((x) => String(x.id) === groupId);
    return g?.itinerary ? { url: g.itinerary, tour: tourName(g.code), date: g.departureDate, package: p?.name } : null;
  }

  /** Every tour inside a package, with one file to read and the future dates it covers (most dates first). */
  async toursOf(productId: string): Promise<{ tour: string; url: string; date: string; dates: string[]; group_id: string; airline: string | null; price_adult_from: number }[]> {
    const p = (await this.packages()).find((x) => String(x.id) === productId);
    const today = new Date().toISOString().slice(0, 10);
    const by = new Map<string, CrmGroup[]>();
    for (const g of (p?.groups ?? []).filter((g) => g.itinerary && g.departureDate >= today).sort((a, b) => a.departureDate.localeCompare(b.departureDate))) {
      by.set(tourName(g.code), [...(by.get(tourName(g.code)) ?? []), g]);
    }
    return [...by.entries()].map(([tour, gs]) => ({
      tour, url: gs[0].itinerary!, date: gs[0].departureDate, dates: [...new Set(gs.map((g) => g.departureDate))], group_id: String(gs[0].id),
      airline: airlineName(gs[0].airline) ?? null, price_adult_from: Math.min(...gs.map((g) => Number(g.price?.adult ?? 0)).filter((n) => n > 0)),
    }))
      .sort((a, b) => b.dates.length - a.dates.length);
  }

  async packageNames(): Promise<{ product_id: string; names: string[] }[]> {
    const today = new Date().toISOString().slice(0, 10);
    return (await this.packages()).filter((p) => (p.groups ?? []).some((g) => g.departureDate >= today))
      .map((p) => ({ product_id: String(p.id), names: [p.name, ...new Set((p.groups ?? []).filter((g) => g.departureDate >= today).map((g) => tourName(g.code)))] }));
  }

  async listPackages(): Promise<PackageSummary[]> {
    return summarisePackages(toProductDates(await this.packages()));
  }

  async getProduct(id: string): Promise<Product | null> {
    const p = (await this.packages()).find((x) => String(x.id) === id);
    if (!p) return null;
    const g = p.groups?.[0];
    return {
      id: String(p.id), name: p.name, destination: g?.code || p.name, days: daysFrom(g?.code, p.name),
      inclusions: [], exclusions: [], hotels: [], itinerary: [], itinerary_pdf_url: p.groups?.find((x) => x.itinerary)?.itinerary ?? null,
    };
  }

  /** TravelCRM has no seat lock: the customer books through the date's own booking page. */
  async createLockLink(i: { group_id: string }): Promise<LockLink> {
    const g = (await this.packages()).flatMap((p) => p.groups ?? []).find((x) => String(x.id) === i.group_id);
    if (!g?.bookingUrl) throw new Error("No booking link for this date in TravelCRM. Hand over to staff.");
    return { url: g.bookingUrl, expires_at: new Date(Date.now() + 24 * 3600_000).toISOString(), lock_id: `crm-${i.group_id}`, kind: "booking_page" };
  }

  // Bookings and payments live in TravelCRM; staff update them there.
  findCustomer(): Promise<Customer | null> { return Promise.resolve(null); }
  getBooking(): Promise<Booking | null> { return Promise.resolve(null); }
  getInvoice(): Promise<Invoice | null> { return Promise.resolve(null); }
  recordPayment(): Promise<Invoice> { return Promise.reject(new Error("Record this payment in TravelCRM")); }
  updatePassengers(_id: string, _p: Passenger[]): Promise<Booking> { return Promise.reject(new Error("Update passengers in TravelCRM")); }
}
