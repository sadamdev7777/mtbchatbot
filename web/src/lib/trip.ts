import type { Conversation } from "./types";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SMALL = /^(\d+[HD]\d+[MN]|KK|UK|HCM|&)$/;

/** "35. CHINA - YUNNAN (KUNMING, DALI) 2027" → "Yunnan". Names that say nothing ("General enquiries") give "". */
export function shortPackage(name: string | null | undefined): string {
  let t = String(name ?? "").replace(/^\s*\d+(\.\d+)?\s*\.\s*/, "");
  if (t.includes(" - ")) t = t.split(" - ").slice(1).join(" - ");
  t = t.replace(/\([^)]*\)?/g, " ").replace(/\b20\d{2}\b/g, " ").replace(/\s{2,}/g, " ").trim();
  if (/general|enquir|umum/i.test(t)) return "";
  if (t && t === t.toUpperCase()) t = t.split(" ").map((w) => (SMALL.test(w) ? w : w.charAt(0) + w.slice(1).toLowerCase())).join(" ");
  return t;
}

/** "2027-04-08" → "8 Apr 2027". */
export function dayLabel(iso: string, year = true): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}${year ? ` ${y}` : ""}`;
}
/** "2027-04-08" to "2027-04-16" → "8–16 Apr 2027". */
export function rangeLabel(from: string, to: string): string {
  return from.slice(0, 7) === to.slice(0, 7) ? `${Number(from.slice(8, 10))}–${dayLabel(to)}` : `${dayLabel(from, from.slice(0, 4) !== to.slice(0, 4))} – ${dayLabel(to)}`;
}

export interface TripInfo {
  name: string;
  /** Exact dates once the customer has chosen one, else the month they asked about. */
  when: string; short: string; people: number; travellers: string;
  chosen: { airline: string | null; seats: number; adult: number; normal: number | null; total: number | null; checkedAt: string } | null;
  /** One line for the chat list: "Yunnan · 8 Apr · 3 pax". */
  line: string;
}

/** What the customer wants, from what the bot recorded in the chat. Nothing is guessed: unknown parts are left out. */
export function tripInfo(conv: Pick<Conversation, "key_details">): TripInfo {
  const kd = conv.key_details ?? {};
  const trip = kd.trip?.start_date ? kd.trip : null;
  const form = kd.enquiry ?? null;
  const name = shortPackage(trip?.package) || shortPackage(kd.package) || shortPackage(form?.package) || shortPackage(kd.destination) || shortPackage(form?.destination);
  const m = /^(\d{4})-(\d{2})/.exec(kd.month ?? "");
  const when = trip ? rangeLabel(trip.start_date, trip.end_date) : m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : form?.date_text ?? "";
  const short = trip ? dayLabel(trip.start_date, false) : m ? MONTHS[Number(m[2]) - 1] : form?.date_text ?? "";
  const t = kd.travellers;
  const kids = t ? t.children_with_bed + t.children_no_bed + t.children_bed_unknown : 0;
  const people = t ? t.adults + kids + t.infants : Number(kd.pax ?? form?.total ?? 0) || 0;
  const part = (n: number, one: string, many: string) => (n ? `${n} ${n === 1 ? one : many}` : "");
  const travellers = t
    ? [part(t.adults, "adult", "adults"), part(t.children_with_bed, "child with bed", "children with bed"), part(t.children_no_bed, "child without bed", "children without bed"), part(t.children_bed_unknown, "child", "children"), part(t.infants, "infant", "infants")].filter(Boolean).join(", ")
    : people ? `${people} pax` : "";
  return {
    name, when, short, people, travellers,
    chosen: trip ? { airline: trip.airline, seats: trip.available, adult: trip.price_adult, normal: trip.price_adult_normal ?? null, total: trip.total, checkedAt: trip.checked_at } : null,
    line: [name, short, people ? `${people} pax` : ""].filter(Boolean).join(" · "),
  };
}
