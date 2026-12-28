import { dayLabel, shortPackage } from "@/lib/trip";

export type Temp = "HOT" | "WARM" | "NEW" | "COLD";
export interface Person { temp: Temp; c?: string; who?: string; phone?: string; trip?: string | null; pax?: string | null; last?: string | null; reason?: string | null; has_form?: boolean }
export interface Waiting { trip: string | null; pax: number | null; value: number | null; booked_on: string; hold_until: string; c?: string; who?: string; code?: string }
export interface MorningData {
  day: string; new_customers: number; promo_ends: string | null;
  forms: { customers: number; pax: number; value: number }; paid: { customers: number; value: number }; paid_month: { customers: number; value: number };
  waiting: Waiting[]; trips: { trip: string | null; n: number }[]; people: Person[];
}

export const todayMy = (now = Date.now()) => new Date(now + 8 * 3600_000).toISOString().slice(0, 10);
export const tripName = (t: string | null | undefined) => shortPackage(t).replace(/^\d+H\d+M\s+/i, "") || "No trip chosen yet";
export const holdText = (until: string, today: string) => (until < today ? "Hold ended" : until === today ? "Ends today" : `Ends ${dayLabel(until, false)}`);

/** The six trips most asked about, and the rest as one line. */
export function topTrips(trips: { trip: string | null; n: number }[], keep = 6): { name: string; n: number; rest?: boolean }[] {
  const by = new Map<string, number>();
  for (const t of trips) by.set(tripName(t.trip), (by.get(tripName(t.trip)) ?? 0) + Number(t.n));
  const named = [...by].filter(([k]) => k !== "No trip chosen yet").sort((a, b) => b[1] - a[1]);
  const other = named.slice(keep).reduce((n, [, v]) => n + v, 0) + (by.get("No trip chosen yet") ?? 0);
  return [...named.slice(0, keep).map(([name, n]) => ({ name, n })), ...(other ? [{ name: "Other trips", n: other, rest: true }] : [])];
}

export type PlanKey = "waiting" | "HOT" | "WARM" | "COLD";
export interface PlanRow { key: PlanKey; title: string; n: number; fact: string; todo: string; strong: boolean }
/** What a manager can act on this morning, the closest to money first. Groups with nobody in them are left out. */
export function planFor(d: MorningData, today: string, money: (n: number) => string): PlanRow[] {
  const count = (t: Temp) => d.people.filter((p) => p.temp === t).length;
  const ended = d.waiting.filter((w) => w.hold_until < today).length;
  const withForm = d.people.filter((p) => p.temp === "HOT" && p.has_form).length;
  const promoDays = d.promo_ends ? Math.round((Date.parse(d.promo_ends) - Date.parse(today)) / 86400_000) : null;
  const promo = promoDays !== null && promoDays <= 14;
  const rows: PlanRow[] = [
    { key: "waiting", title: "Filled in the form, not paid", n: d.waiting.length, fact: money(d.waiting.reduce((n, w) => n + Number(w.value ?? 0), 0)), strong: true,
      todo: ended ? `Call them today. ${ended === 1 ? "One seat hold has" : `${ended} seat holds have`} already ended.` : "Call them today, before the seat hold ends." },
    { key: "HOT", title: "Hot", n: count("HOT"), fact: withForm ? `${withForm} ${withForm === 1 ? "has" : "have"} the form` : "Asked how to book", todo: withForm ? "Ask what stops them, help them fill in the form." : "Send the booking form and help them fill it in.", strong: true },
    { key: "WARM", title: "Warm", n: count("WARM"), fact: promo ? `Promo ends ${dayLabel(d.promo_ends!, false)}` : "Still comparing", strong: false,
      todo: promo ? (promoDays === 0 ? "Remind them today is the last day of the promo price." : `Remind them the promo price ends in ${promoDays} ${promoDays === 1 ? "day" : "days"}.`) : "Answer their last question and offer a date." },
    { key: "COLD", title: "Cold", n: count("COLD"), fact: "Quiet for 3 days", todo: "Send one new offer, then leave them.", strong: false },
  ];
  return rows.filter((r) => r.n > 0);
}
