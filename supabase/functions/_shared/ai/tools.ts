// Claude tool schemas (section 7.4) and their executor. Side effects (handover, labels, follow-ups)
// are collected as "effects" and only applied when the reply is committed (rule 4).
import { MAX_LOOKUP_ROWS, MAX_ROWS, normalizePhone, rowsToLookAt } from "../core/rules.ts";
import { dayMonthMs, monthLabelMs } from "../core/nlp.ts";
import { tourName } from "../providers/travelcrm.ts";
import { adultsTotal, amountOff, offer, type PromoUntil } from "../core/discount.ts";
import { type BankAccount, bookingForCustomer, paidBooking } from "../core/deposit.ts";
import { bookingsFor } from "../jobs/crm-bookings.ts";
import type { MatchedBooking } from "../providers/travelcrm-bookings.ts";
import { db } from "../db.ts";
import type { TravelBoostProvider } from "../providers/travelboost.ts";
import type { ToolDef } from "./model.ts";

const nullable = (type: string, description: string) => ({ type: [type, "null"], description });

/** One package's dates as a price list: every date with its adult price, and which dates carry the lowest price. */
export function packagePrices(rows: { product_id: string; product_name: string; start_date: string; end_date: string; price_adult: number; price_adult_normal?: number; promo_seats_left?: number; promo_until?: string; available: number; deposit?: number; airline?: string | null }[]) {
  const dates = rows.filter((x) => x.price_adult > 0).sort((a, b) => a.start_date.localeCompare(b.start_date))
    .map((x) => ({ start_date: x.start_date, end_date: x.end_date, price_adult: x.price_adult, ...(x.price_adult_normal ? { price_adult_normal: x.price_adult_normal, promo_seats_left: x.promo_seats_left, promo_until: x.promo_until } : {}), available: x.available, airline: x.airline ?? null }));
  const low = dates.length ? Math.min(...dates.map((d) => d.price_adult)) : null;
  return {
    product_id: rows[0]?.product_id ?? null, package: rows[0] ? customerPackageName(rows[0].product_name) : null,
    lowest: low === null ? null : { price_adult: low, ...(dates.find((d) => d.price_adult === low)?.price_adult_normal ? { price_adult_normal: dates.find((d) => d.price_adult === low)!.price_adult_normal } : {}), dates: dates.filter((d) => d.price_adult === low).map((d) => d.start_date) },
    deposit: rows[0]?.deposit || null,
    highest_price_adult: dates.length ? Math.max(...dates.map((d) => d.price_adult)) : null,
    dates: dates.slice(0, 60),
  };
}

/** "18. KOREA - SEOUL EVERLAND (JUNE - AUGUST) 2027" → "korea": packages are named country first in TravelCRM. */
export function countryOf(name: string | null | undefined): string {
  const t = String(name ?? "").replace(/^\s*\d+(\.\d+)?\s*[.)-]?\s*/, "");
  return t.includes(" - ") ? t.split(" - ")[0].trim().toLowerCase().replace(/\s+selatan$/, "") : "";
}

/** Other packages of the same country that have the price a customer names (within RM20, before or after the promotion). */
export async function packagesAtPrice(tb: Pick<TravelBoostProvider, "listPackages" | "searchProducts">, ownId: string, price: number, until: Awaited<ReturnType<typeof promoUntil>>) {
  const list = tb.listPackages ? await tb.listPackages() : [];
  const country = countryOf(list.find((p) => p.product_id === ownId)?.name);
  if (!country) return [];
  const near = (n?: number) => !!n && Math.abs(n - price) <= 20;
  const found: { product_id: string; package: string; dates: Record<string, unknown>[] }[] = [];
  for (const p of list.filter((x) => x.product_id !== ownId && countryOf(x.name) === country)) {
    const { rows } = await tb.searchProducts({ destination: "", product_ids: [p.product_id], pax: 1, limit: 200 });
    const hits = packagePrices(rows.map((x) => ({ ...x, ...offer(x, until) }))).dates.filter((d) => near(d.price_adult) || near((d as { price_adult_normal?: number }).price_adult_normal));
    if (hits.length) found.push({ product_id: p.product_id, package: customerPackageName(p.name), dates: hits.slice(0, 6) });
  }
  return found.slice(0, 3);
}

export const TOOL_DEFS: ToolDef[] = [
  {
    name: "search_products", strict: true,
    description: "Live departure dates, prices and seats from the booking system. Each row is one date of one tour (named in `tour`), already the best group for this customer. The ONLY source for dates, prices and seat counts. For one package it returns every date of the month that has seats (show the customer at most 8); over several packages only the first 8. Dates with available >= pax come first. `available` means seats still free. Search one month at a time. Prices and `deposit` are per person; price_single_room is one person alone in a room; null means the table has no such price.",
    input_schema: { type: "object", additionalProperties: false, required: ["destination", "month", "pax", "airline", "product_id"], properties: {
      product_id: nullable("string", "ID of a DIFFERENT package (from list_packages) when the customer asks about a package that is not yours; null for your own package"),
      destination: { type: "string", description: "Destination or package keyword, e.g. 'Kundasang'" },
      month: { type: "string", description: "Month as YYYY-MM" },
      pax: { type: "integer", description: "Total travellers (adults + children)" },
      airline: { type: "string", description: "Only dates on this airline, e.g. 'AirAsia X' or 'Emirates', once the customer has chosen one. Empty string for every airline." },
    } },
  },
  {
    name: "package_prices", strict: true,
    description: "Every future date of ONE package with its adult price and seats left, across all months, plus the lowest adult price, the dates that have it and the deposit per person. Call it when the customer quotes a price from an ad, a poster, a picture or another person that differs from the price you gave, or asks which date is cheapest. For an ordinary 'what dates are there in <month>' question use search_products instead.",
    input_schema: { type: "object", additionalProperties: false, required: ["product_id", "quoted_price"], properties: {
      product_id: nullable("string", "Package ID from search_products or list_packages; null for your own package"),
      quoted_price: nullable("number", "The price per person the customer named, e.g. 3990; null when they named none. Other packages of the same country with that price are then listed too"),
    } },
  },
  {
    name: "get_package_info", strict: true,
    description: "What a package includes and does not include (flights, hotels, meals), its hotels and its programme by day, taken from the package own itinerary file. Works for any package ID from search_products or list_packages. Call it before you hand a question about what is included, or what happens on a given day, to staff.",
    input_schema: { type: "object", additionalProperties: false, required: ["product_id", "topic"], properties: {
      product_id: { type: "string" }, topic: nullable("string", "Optional focus, e.g. 'hari 2', 'hotel', 'termasuk'"),
    } },
  },
  {
    name: "get_official_answer", strict: true,
    description: "Look up the company's official answer for a customer question. Official answers override everything else.",
    input_schema: { type: "object", additionalProperties: false, required: ["question"], properties: { question: { type: "string" } } },
  },
  {
    name: "create_seat_lock_link", strict: true,
    description: "Create the booking link for the chosen date (a 24-hour seat hold, or a booking form; the result says which). Only after the customer chose a date and gave the lead guest's name (and IC/email).",
    input_schema: { type: "object", additionalProperties: false, required: ["group_id", "pax", "lead_name", "lead_phone", "lead_email"], properties: {
      group_id: { type: "string" }, pax: { type: "integer" }, lead_name: { type: "string" },
      lead_phone: nullable("string", "Leave null to use the WhatsApp number of this chat"), lead_email: nullable("string", "Email if given"),
    } },
  },
  {
    name: "find_booking", strict: true,
    description: "This customer's own booking in TravelCRM, found by this chat's WhatsApp number: the invoice link, what to pay now (deposit or full amount), the last day to pay and the bank account. Call it when they say they have filled in the booking form, or ask for the invoice, the account number, the payment deadline, what they have paid, or their balance.",
    input_schema: { type: "object", additionalProperties: false, required: [], properties: {} },
  },
  {
    name: "handover_to_staff", strict: true,
    description: "Hand the chat to a human, silently (rule 9 says when).",
    input_schema: { type: "object", additionalProperties: false, required: ["reason", "summary", "team", "suggested_reply", "person_only"], properties: {
      person_only: { type: "boolean", description: "true when only a person may go on with this chat: the customer asked for a human, complains, is upset, or has a payment or refund problem. false when you only lack one answer: you then go on helping with everything else while staff find it" },
      reason: { type: "string", description: "What staff see in the alert, under 120 characters: the customer's open question in their own words first, then why you cannot answer. Example: \"Ada promo untuk 10 orang? - group price not in knowledge\"" },
      summary: { type: "string", description: "2–3 sentence summary of the chat for staff, in English" },
      team: nullable("string", "Staff team that should take it, by name from STAFF TEAMS in the context; null for your own team"),
      suggested_reply: nullable("string", "A reply in the customer's language for staff to complete and send themselves, with ___ where a fact is missing. The customer does not see it. null when you have nothing useful"),
    } },
  },
  {
    name: "mark_not_customer", strict: true,
    description: "This person is not a customer (see NOT A CUSTOMER). The bot stops answering and following up this chat, and staff find it under Not customers. Write no message in the same turn.",
    input_schema: { type: "object", additionalProperties: false, required: ["type", "reason"], properties: {
      type: { type: "string", enum: ["supplier", "partner", "other"], description: "supplier: offers hotels, food, transport, tours or visas to MTB. partner: ads, marketing, software or a business collaboration. other: job seekers, spam, anything else" },
      reason: { type: "string", description: "Short reason, in English" },
    } },
  },
  {
    name: "list_packages", strict: true,
    description: "Every MTB package that has future dates in the CRM: name, how many dates, first and last date, lowest adult price. Use it when the customer has not named a destination, asks what is available, or names a place you need to match to a package. Then use search_products with a word from the package name for dates and seats.",
    input_schema: { type: "object", additionalProperties: false, required: [], properties: {} },
  },
  {
    name: "set_main_package", strict: true,
    description: "Record that the customer's main interest has moved to a DIFFERENT package than yours (they say so plainly: 'berminat dengan Phu Quoc, KK nanti dulu', 'saya nak tukar ke Jepun'). Not for a passing question about another package. You still write this turn's reply yourself; from the next message the chat is looked after by the right assistant and staff team.",
    input_schema: { type: "object", additionalProperties: false, required: ["product_id", "reason"], properties: {
      product_id: { type: "string", description: "ID of the package they now want, from list_packages or search_products" }, reason: { type: "string", description: "Short reason, in English" },
    } },
  },
  {
    name: "transfer_to_agent", strict: true,
    description: "Pass this chat to the AI assistant that looks after a destination. Only when you are given an OTHER ASSISTANTS list; without one, answer about every package yourself. Call it as soon as the customer asks about that destination, and write no reply: the other assistant answers the customer.",
    input_schema: { type: "object", additionalProperties: false, required: ["agent_id", "reason"], properties: {
      agent_id: { type: "string", description: "id from OTHER ASSISTANTS" }, reason: { type: "string", description: "Short reason, in English" },
    } },
  },
  {
    name: "set_label", strict: true,
    description: "Suggest an Attention label (VIP, Complaint, Large group 10+) for staff to confirm. Temperature is not set here: report note_customer_signals instead.",
    input_schema: { type: "object", additionalProperties: false, required: ["group", "name", "reason"], properties: {
      group: { type: "string", enum: ["attention"] }, name: { type: "string", enum: ["VIP", "Complaint", "Large group 10+"] },
      reason: { type: "string" },
    } },
  },
  {
    name: "note_customer_signals", strict: true,
    description: "Report, every turn, what the customer has done so far.",
    input_schema: { type: "object", additionalProperties: false, required: ["questions_so_far", "ready_to_book", "lost", "detail"], properties: {
      questions_so_far: { type: "integer", description: "How many real questions the customer has asked about trips in this WHOLE chat: itinerary, hotel, meals, flight, baggage, visa, what is included, the difference between dates or airlines, payment terms, cancellation, and the like. Do NOT count greetings, thanks, 'ok', a bare 'harga?' or 'info', the details of an enquiry form, or the same question asked again." },
      ready_to_book: nullable("string", "The strongest sign in the customer's LATEST messages that they are ready to book, or null: chose_date (picked one departure date), asked_lock_seat, asked_quotation (asked for a formal quotation), gave_booking_details (gave a full name, IC or email to book), asked_payment (how to pay, deposit, bank account), sent_receipt"),
      lost: nullable("string", "When the customer says they are not going (tak jadi, bajet tak cukup, dah book tempat lain, tak berminat): their reason in a few words. Otherwise null."),
      detail: { type: "string", description: "A few words of evidence for ready_to_book or lost, e.g. '12 Mei 2027, 5 orang'. Empty string if none." },
    } },
  },
  {
    name: "schedule_followup", strict: true,
    description: "Schedule a follow-up step if the customer goes quiet.",
    input_schema: { type: "object", additionalProperties: false, required: ["step_key"], properties: {
      step_key: { type: "string", enum: ["dates_no_pax", "price_quiet_1", "lock_unpaid_1"] },
    } },
  },
  {
    name: "send_itinerary_pdf", strict: true,
    description: "Attach the itinerary file (PDF) to your reply, so the customer receives the document in WhatsApp. When the customer has a departure date (form or chat), pass that date's group_id from search_products, so the file of its own tour is sent; without a date pass an empty string for the package's main itinerary. product_id: the package ID, or an empty string for your own package. Each tour's file is sent once per chat: set again=true only when the customer explicitly asks you to send the file again.",
    input_schema: { type: "object", additionalProperties: false, required: ["product_id", "group_id", "again"], properties: { product_id: { type: "string" }, group_id: { type: "string" }, again: { type: "boolean" } } },
  },
  {
    name: "set_travellers", strict: true,
    description: "Record who is travelling, every time the customer tells you or corrects it (a child turns out to be an infant, a child needs a bed or not, someone is added or dropped). It replaces the enquiry form. Give the full breakdown each time, not only the change.",
    input_schema: { type: "object", additionalProperties: false, required: ["adults", "children_with_bed", "children_no_bed", "children_bed_unknown", "infants", "note"], properties: {
      adults: { type: "integer" }, children_with_bed: { type: "integer" }, children_no_bed: { type: "integer" },
      children_bed_unknown: { type: "integer", description: "Children whose bed choice the customer has not given yet" },
      infants: { type: "integer", description: "Under 2 years old" },
      note: { type: "string", description: "Ages or anything else the customer said, e.g. 'anak 5 tahun berkatil, bayi 1 tahun 5 bulan'" },
    } },
  },
  {
    name: "set_trip_date", strict: true,
    description: "Record the ONE departure date the customer has chosen or is clearly deciding on. Call it when they pick a date and again when they change it. Not for a list of dates you only showed. Never mention it to the customer.",
    input_schema: { type: "object", additionalProperties: false, required: ["group_id"], properties: {
      group_id: nullable("string", "group_id of that date from search_products; null when the customer drops the date they had chosen"),
    } },
  },
];

export interface Effects {
  handover?: { reason: string; summary: string; team?: string | null; suggested_reply?: string | null; person_only?: boolean };
  /** Not a customer (supplier, advertiser, job seeker): the bot stays out of this chat from now on. */
  notCustomer?: { type: "supplier" | "partner" | "other"; reason: string };
  /** Pass the chat to another assistant (it answers instead of this one). */
  transfer?: { agent_id: string; reason: string };
  /** What the customer has done so far; the system turns it into the lead's temperature. */
  signals?: import("../core/rules.ts").CustomerSignals;
  /** The customer's main interest moved to another package: from the next message the chat belongs to that package's assistant and team. */
  mainPackage?: { product_id: string; reason: string };
  labels: { group: string; name: string; reason: string }[];
  followups: string[];
  lockLink?: { url: string; expires_at: string; group_id: string };
  attachments: { path: string; mime: string; filename: string }[];
  toolEvents: string[];
  toolCalls: { name: string; input: unknown; summary: string; ms: number }[];
  seatData?: { checked_at: string; summary: string; rows: unknown[] };
  keyDetails: Record<string, unknown>;
  officialAnswerId?: string;
}

export function newEffects(): Effects {
  return { labels: [], followups: [], attachments: [], toolEvents: [], toolCalls: [], keyDetails: {} };
}

const FILE_MIME: Record<string, string> = {
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png",
  doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

/** The name the customer sees on the document is the package and nothing else: "Guilin & Yangshuo.pdf". */
export function itineraryFileName(packageName: string | null | undefined, ext: string): string {
  const d = (packageName ?? "").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim();
  return `${d || "Itinerari"}.${ext}`;
}

export interface Travellers { adults: number; children_with_bed: number; children_no_bed: number; children_bed_unknown: number; infants: number; note: string }

/** "2 adults, 1 child with bed, 1 infant". */
export function travellersLabel(t: Travellers): string {
  const part = (n: number, one: string, many: string) => n ? `${n} ${n === 1 ? one : many}` : "";
  return [part(t.adults, "adult", "adults"), part(t.children_with_bed, "child with bed", "children with bed"), part(t.children_no_bed, "child without bed", "children without bed"),
    part(t.children_bed_unknown, "child (bed not decided)", "children (bed not decided)"), part(t.infants, "infant", "infants")].filter(Boolean).join(", ") || "nobody yet";
}

/** The total for these travellers on one date, from that date's own price table; null when a price or a bed choice is missing. */
export function totalFor(t: Partial<Travellers> | null | undefined, p: { price_adult: number; price_adult_normal?: number; promo_seats_left?: number; price_child_with_bed: number | null; price_child_no_bed: number | null; price_infant: number | null }): number | null {
  if (!t || !t.adults || t.children_bed_unknown) return null;
  if (!p.price_adult) return null;
  let sum = adultsTotal(t.adults, p);
  for (const [n, price] of [[t.children_with_bed, p.price_child_with_bed], [t.children_no_bed, p.price_child_no_bed], [t.infants, p.price_infant]] as [number | undefined, number | null][]) {
    if (!n) continue;
    if (!price) return null;
    sum += n * price;
  }
  return sum;
}

export interface TripRow { group_id: string; package: string | null; start_date: string; end_date: string; airline: string | null; available: number;
  price_adult: number; price_adult_normal?: number; promo_seats_left?: number; promo_until?: string; price_child_with_bed: number | null; price_child_no_bed: number | null; price_infant: number | null }

/** The chosen date as staff see it beside the chat: its prices, the total for the travellers, and when that was read. */
export function tripRecord(row: TripRow, party: Partial<Travellers> | null | undefined, checkedAt = new Date().toISOString()) {
  return {
    group_id: row.group_id, package: row.package, start_date: row.start_date, end_date: row.end_date, airline: row.airline, available: row.available,
    price_adult: row.price_adult, ...(row.price_adult_normal ? { price_adult_normal: row.price_adult_normal, promo_seats_left: row.promo_seats_left, promo_until: row.promo_until } : {}),
    price_child_with_bed: row.price_child_with_bed, price_child_no_bed: row.price_child_no_bed, price_infant: row.price_infant,
    total: totalFor(party, row), checked_at: checkedAt,
  };
}

/** The name a customer should see: "33. CHINA - GUILIN & YANGSHUO 2027" → "Guilin & Yangshuo". */
export function customerPackageName(name: string | null | undefined): string {
  let t = String(name ?? "").replace(/^\s*\d+(\.\d+)?\s*[.)-]?\s*/, "");
  if (t.includes(" - ")) t = t.split(" - ").slice(1).join(" - ");
  t = t.replace(/\b20\d{2}\b/g, "").replace(/\s{2,}/g, " ").trim();
  return t.split(" ").map((w) => /^(\d+H\d+M|[A-Z]{1,2}|&|\(.*)$/.test(w) && w.length <= 5 ? w : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(" ");
}

export interface ToolContext {
  companyId: string;
  conversation: { id: string; booking_ref: string | null; key_details: Record<string, unknown> };
  contact: { wa_id: string; name: string | null };
  agent: { id: string; name: string; travelboost_product_ids: string[]; destination: string };
  tb: TravelBoostProvider;
  /** Sandbox only: the booking to pretend this customer has. */
  bookingStub?: { bookings: MatchedBooking[]; pax?: number; deposit?: number; bank?: BankAccount | null; paid?: number };
  effects: Effects;
}

async function ownsBooking(ctx: ToolContext, ref: string) {
  const b = await ctx.tb.getBooking(ref);
  if (!b) return { booking: null, error: "Booking not found" };
  if (normalizePhone(b.lead_phone) !== normalizePhone(ctx.contact.wa_id) && ctx.conversation.booking_ref !== ref) {
    return { booking: null, error: "This booking does not belong to this WhatsApp number. Hand over to staff." };
  }
  return { booking: b, error: null };
}

/** The last day of each campaign, from the company settings. */
async function promoUntil(companyId: string): Promise<PromoUntil> {
  const { data } = await db().from("companies").select("settings").eq("id", companyId).maybeSingle();
  return ((data?.settings as Record<string, unknown> | null)?.promo_until ?? {}) as PromoUntil;
}
const discountNote = (rows: { price_adult_normal?: number }[]) => rows.some((x) => x.price_adult_normal)
  ? { discount_note: "Rows with price_adult_normal have a promotion: price_adult is what an adult pays, the discount is already off. It is for adults and single rooms only, not children or infants, until promo_until, and only for the next promo_seats_left people; total_for_travellers already counts that. Rows without price_adult_normal have no discount." }
  : { discount_note: "None of these dates has a discount." };

/** Keeps the chosen date (from this turn's search, else looked up) with the chat. */
async function rememberTrip(ctx: ToolContext, groupId: string) {
  const e = ctx.effects;
  const party = (e.keyDetails.travellers ?? ctx.conversation.key_details?.travellers) as Travellers | undefined;
  let row = (e.seatData as { rows?: TripRow[] } | undefined)?.rows?.find((x) => x.group_id === groupId);
  if (!row) {
    const ids = [...new Set([...((e.keyDetails.product_ids ?? []) as string[]), ...((ctx.conversation.key_details?.product_ids ?? []) as string[]), ...ctx.agent.travelboost_product_ids])];
    if (!ids.length) return null;
    const x = (await ctx.tb.searchProducts({ destination: "", product_ids: ids, pax: 1, limit: 400 }).catch(() => null))?.rows.find((r) => r.group_id === groupId);
    if (!x) return null;
    row = { group_id: x.group_id, package: customerPackageName(x.product_name), start_date: x.start_date, end_date: x.end_date, airline: x.airline ?? null, available: x.available,
      ...offer(x, await promoUntil(ctx.companyId)), price_child_with_bed: x.price_child, price_child_no_bed: x.price_child_no_bed ?? null, price_infant: x.price_infant };
  }
  const trip = tripRecord(row, party);
  e.keyDetails.trip = trip;
  return trip;
}

export async function executeTool(name: string, input: any, ctx: ToolContext): Promise<unknown> {
  const started = Date.now();
  const e = ctx.effects;
  let out: unknown;
  let summary = name;
  switch (name) {
    case "search_products": {
      const pax = Math.max(1, Number(input.pax ?? 1));
      // Another package of ours, asked about in passing: looked up by its own ID instead of this agent's packages.
      const otherId = input.product_id && !ctx.agent.travelboost_product_ids.includes(String(input.product_id)) ? String(input.product_id) : null;
      const r = await ctx.tb.searchProducts({ destination: otherId ? "" : input.destination || ctx.agent.destination, product_ids: otherId ? [otherId] : ctx.agent.travelboost_product_ids, month: input.month, pax, airline: input.airline || undefined, limit: MAX_LOOKUP_ROWS + 1 });
      const until = await promoUntil(ctx.companyId);
      const party = (e.keyDetails.travellers ?? ctx.conversation.key_details?.travellers) as Travellers | undefined;
      const seen = rowsToLookAt(r.rows), severalPackages = new Set(r.rows.map((x) => x.product_id)).size > 1;
      const rows = seen.map((x) => ({
        group_id: x.group_id, product_id: x.product_id, package: customerPackageName(x.product_name), start_date: x.start_date, end_date: x.end_date,
        ...offer(x, until), price_child_with_bed: x.price_child, price_child_no_bed: x.price_child_no_bed ?? null, price_single_room: x.price_single ? x.price_single - amountOff(x, until) : null,
        price_infant: x.price_infant, available: x.available, deposit: x.deposit || null, tour: tourName(x.destination), airline: x.airline ?? null,
      })).map((x) => { const total = totalFor(party, x); return total === null ? x : { ...x, total_for_travellers: total }; });
      out = { month: input.month, pax, total_dates_in_month: r.total, exact_matches: r.exactMatches,
        ...(r.rows.length > rows.length ? { not_all_shown: severalPackages ? "These dates are from several packages and more exist. Before you say a date does not exist, search again with the product_id of the package the customer means." : "More dates exist than these." }
          : rows.length > MAX_ROWS ? { listing_note: `All ${rows.length} dates of this month are in rows. If the customer named a date, answer about that date. When you list dates, show at most ${MAX_ROWS} that suit them and say the month has other dates too.` } : {}),
        ...discountNote(rows), ...(party && rows.some((x) => "total_for_travellers" in x) ? { total_note: `total_for_travellers is for ${travellersLabel(party)}` } : {}), rows };
      summary = `search_products · ${input.destination || ctx.agent.destination} · ${input.month ? monthLabelMs(input.month) : "any"} · ${rows.length} results`;
      e.seatData = { checked_at: new Date().toISOString(), summary: rows.slice(0, 3).map((x) => `${dayMonthMs(x.start_date)}: ${x.available} seats`).join(", "), rows };
      e.keyDetails = { ...e.keyDetails, month: input.month, pax, ...(otherId ? {} : { destination: ctx.agent.destination }),
        asked_group_ids: [...new Set([...((e.keyDetails.asked_group_ids as string[] | undefined) ?? []), ...rows.slice(0, MAX_ROWS).map((x) => x.group_id)])],
        product_ids: [...new Set([...((e.keyDetails.product_ids as string[] | undefined) ?? []), ...rows.map((x) => x.product_id)])] };
      // The package this chat is about, by name (the general assistant has no package of its own).
      if (rows.length && rows.every((x) => x.product_id === rows[0].product_id) && (!otherId || !ctx.agent.travelboost_product_ids.length)) e.keyDetails.package = rows[0].package;
      // The date they had already chosen came up again: its price and seats are fresh now.
      const chosen = (e.keyDetails.trip ?? ctx.conversation.key_details?.trip) as { group_id?: string } | null | undefined;
      const again = chosen && rows.find((x) => x.group_id === chosen.group_id);
      if (again) e.keyDetails.trip = tripRecord(again, party);
      break;
    }
    case "package_prices": {
      const id = String(input.product_id || ctx.agent.travelboost_product_ids[0] || "");
      if (!id) { out = { error: "Say which package: give a product_id from list_packages or search_products." }; break; }
      // No month: every future date of the package that still has a seat.
      const all = await ctx.tb.searchProducts({ destination: "", product_ids: [id], pax: 1, limit: 200 });
      const seen = new Map<string, (typeof all.rows)[number]>();
      for (const x of all.rows) seen.set(x.group_id, x);
      // A booking system that keeps to its usual 8 rows is asked month by month instead.
      if (all.rows.length === MAX_ROWS && all.total > MAX_ROWS) {
        const d = new Date();
        for (let k = 0; k < 24; k++) {
          const month = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + k, 1)).toISOString().slice(0, 7);
          for (const x of (await ctx.tb.searchProducts({ destination: "", product_ids: [id], month, pax: 1, limit: 200 })).rows) seen.set(x.group_id, x);
        }
      }
      const until = await promoUntil(ctx.companyId);
      const out0 = packagePrices([...seen.values()].map((x) => ({ ...x, ...offer(x, until) })));
      const quoted = Number(input.quoted_price) || 0;
      const others = quoted ? await packagesAtPrice(ctx.tb, id, quoted, until) : [];
      out = out0.dates.length ? { ...out0, ...discountNote(out0.dates), ...(others.length ? { other_packages_at_this_price: others } : {}), note: "Adult prices per person. Group the dates by price when you show them, lowest first. Child, infant and single-room prices for a date come from search_products." }
        : { error: "No future dates found for this package." };
      summary = `package_prices · ${out0.package ?? id} · ${out0.dates.length} dates${out0.lowest ? ` · from RM${out0.lowest.price_adult}` : ""}${quoted ? ` · RM${quoted}: ${others.map((o) => o.package).join(", ") || "no other package"}` : ""}`;
      break;
    }
    case "get_package_info": {
      const p = await ctx.tb.getProduct(input.product_id || ctx.agent.travelboost_product_ids[0]);
      if (!p) { out = { error: "Product not found" }; break; }
      const day = Number(String(input.topic ?? "").match(/\d+/)?.[0] ?? 0);
      const { data: itin } = await db().from("itineraries").select("file_path").eq("company_id", ctx.companyId).eq("travelboost_product_id", p.id).eq("status", "active").order("created_at", { ascending: false }).limit(1).maybeSingle();
      // What MTB's own itinerary says about this package (programme by day, included, not included), read from the
      // package's itinerary file. This is how the general assistant answers for a package whose agent is not on duty yet.
      const { data: notes } = await db().from("knowledge_docs").select("section, content").eq("company_id", ctx.companyId).eq("scope", "agent").eq("status", "active").like("section", `itinerary_${p.id}%`).limit(6);
      let room = 9000;
      const itineraryNotes = (notes ?? []).map((n) => { const text = String(n.content ?? "").slice(0, Math.max(0, room)); room -= text.length; return text; }).filter(Boolean);
      out = {
        ...p, itinerary: day ? p.itinerary.filter((d) => d.day === day) : p.itinerary, itinerary_pdf_available: !!itin?.file_path || !!p.itinerary_pdf_url,
        ...(itineraryNotes.length ? { from_the_itinerary_file: itineraryNotes, note: itineraryNotes.length > 1 ? "This package has more than one tour; each text names its tour and dates. Use the one that fits the customer's date, or say it depends on the date." : "Use this for what is included, not included and the programme by day. If the answer is not in it, say you will check with staff rather than guess." } : {}),
      };
      summary = `get_package_info · ${p.name}${input.topic ? ` · ${input.topic}` : ""}`;
      break;
    }
    case "get_official_answer": {
      const { data } = await db().rpc("match_official_answer", { p_company: ctx.companyId, p_agent: ctx.agent.id, p_question: String(input.question ?? "") });
      const hit = (data as { id: string; question: string; answer: string; score: number }[] | null)?.[0];
      out = hit ? { found: true, question: hit.question, answer: hit.answer } : { found: false };
      if (hit) e.officialAnswerId = hit.id;
      summary = `get_official_answer · ${hit ? `matched "${hit.question}"` : "no match"}`;
      break;
    }
    case "create_seat_lock_link": {
      try {
        const link = await ctx.tb.createLockLink({
          group_id: input.group_id, pax: Number(input.pax), lead_name: input.lead_name,
          lead_phone: normalizePhone(input.lead_phone || ctx.contact.wa_id), lead_email: input.lead_email ?? null,
        });
        e.lockLink = { url: link.url, expires_at: link.expires_at, group_id: input.group_id };
        await rememberTrip(ctx, String(input.group_id));
        e.labels.push({ group: "temperature", name: "HOT", reason: "Asked to lock seats" });
        out = link.kind === "booking_page"
          ? { url: link.url, kind: "booking_page", note: "This is the booking form for this date. Seats are NOT held yet. Ask the customer to fill in the form at this link and to tell you when it is done; you then send the invoice (find_booking). Do not say the seats are locked." }
          : { url: link.url, expires_at: link.expires_at, hold_hours: 24 };
        summary = `create_seat_lock_link · ${input.group_id} · ${input.pax} pax`;
      } catch (err) {
        out = { error: (err as Error).message };
        summary = `create_seat_lock_link · failed`;
      }
      break;
    }
    case "find_booking": {
      const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
      let found: Record<string, unknown>;
      try {
        if (ctx.bookingStub) found = bookingForCustomer(ctx.bookingStub.bookings, today, { pax: ctx.bookingStub.pax, depositPerPerson: ctx.bookingStub.deposit, bank: ctx.bookingStub.bank, paid: ctx.bookingStub.paid });
        else {
          const crm = await bookingsFor(ctx.companyId);
          if (!crm) throw new Error("TravelCRM bookings are not connected");
          const from = new Date(Date.now() - 60 * 86400_000).toISOString().slice(0, 10);
          const mine = (await crm.match([{ phone: normalizePhone(ctx.contact.wa_id), lead_date: from }])).flatMap((r) => r.bookings ?? []);
          const newest = mine.filter((b) => ["lock_seat", "unpaid_deposit"].includes(b.status)).sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""))[0];
          const paid = newest ? undefined : paidBooking(mine, today);
          const full = newest || paid ? await crm.byCode((newest ?? paid)!.order_code) : null;
          const received = paid && full ? Number((await crm.money(full.id)).approved_payment_total) || null : null;
          const deposit = full?.package_id ? (await ctx.tb.searchProducts({ product_ids: [String(full.package_id)], limit: 1 })).rows[0]?.deposit || null : null;
          const { data: co } = await db().from("companies").select("settings").eq("id", ctx.companyId).single();
          found = bookingForCustomer(mine, today, { pax: full?.pax, depositPerPerson: deposit, bank: co?.settings?.bank_account ?? null, paid: received });
        }
      } catch (err) {
        console.error("find_booking", (err as Error).message);
        found = { found: false, error: "TravelCRM did not answer. Do not guess: call handover_to_staff (person_only false) so staff send the invoice." };
      }
      out = found;
      summary = `find_booking · ${found.found ? found.status : "not found"}`;
      break;
    }
    case "get_booking":
    case "check_payment": {
      const { booking, error } = await ownsBooking(ctx, String(input.booking_ref));
      if (!booking) { out = { found: false, error }; summary = `${name} · not found`; break; }
      out = name === "get_booking"
        ? { found: true, id: booking.id, status: booking.status, product: booking.product_name, start_date: booking.start_date, pax: booking.pax,
            passengers: booking.passengers.map((p) => ({ name: p.name, passport_received: p.passport_received })) }
        : { found: true, booking_id: booking.id, paid: booking.paid, balance: booking.balance, balance_due: booking.balance_due, total: booking.total };
      summary = `${name} · ${booking.id}`;
      break;
    }
    case "list_packages": {
      const list = ctx.tb.listPackages ? await ctx.tb.listPackages() : [];
      const until = await promoUntil(ctx.companyId);
      out = { packages: list.slice(0, 60).map(({ cheapest, ...p }) => { const a = cheapest ? offer(cheapest, until) : null; return a?.price_adult_normal ? { ...p, price_adult_from: a.price_adult, price_adult_from_normal: a.price_adult_normal, promo_until: a.promo_until } : p; }), note: list.length ? "Prices are the lowest adult price; price_adult_from already has the promotion taken off when price_adult_from_normal is there, and only some dates have it. Dates and seats come from search_products." : "No package list is available. Ask the customer which destination they want." };
      summary = `list_packages · ${list.length} packages`;
      break;
    }
    case "set_main_package":
      if (ctx.agent.travelboost_product_ids.includes(String(input.product_id))) { out = { ok: true, note: "That is your own package; nothing changes." }; break; }
      e.mainPackage = { product_id: String(input.product_id), reason: String(input.reason) };
      out = { ok: true, note: "Recorded. Answer the customer now as usual; do not mention any change of assistant." };
      summary = `set_main_package · ${input.reason}`;
      break;
    case "transfer_to_agent":
      e.transfer = { agent_id: String(input.agent_id), reason: String(input.reason) };
      out = { ok: true, note: "The other assistant will answer. Do not write a reply." };
      summary = `transfer_to_agent · ${input.reason}`;
      break;
    case "handover_to_staff":
      e.handover = { reason: String(input.reason), summary: String(input.summary), team: input.team ? String(input.team) : null, suggested_reply: input.suggested_reply ? String(input.suggested_reply) : null, person_only: input.person_only !== false };
      out = { ok: true, note: "Staff have been alerted. Do not mention it to the customer. If you have already answered what you can, or can answer nothing, write nothing more." };
      summary = `handover_to_staff · ${input.reason}`;
      break;
    case "mark_not_customer":
      e.notCustomer = { type: ["supplier", "partner"].includes(String(input.type)) ? input.type as "supplier" | "partner" : "other", reason: String(input.reason) };
      out = { ok: true, note: "Recorded. Write no message." };
      summary = `mark_not_customer · ${input.type}: ${input.reason}`;
      break;
    case "note_customer_signals":
      e.signals = { questions_so_far: Math.max(0, Math.round(Number(input.questions_so_far) || 0)), ready_to_book: input.ready_to_book ? String(input.ready_to_book) : null,
        lost: input.lost ? String(input.lost) : null, detail: String(input.detail ?? "") };
      out = { ok: true };
      summary = `note_customer_signals · ${e.signals.questions_so_far} questions${e.signals.ready_to_book ? ` · ${e.signals.ready_to_book}` : ""}${e.signals.lost ? " · lost" : ""}`;
      break;
    case "set_label":
      if (input.group !== "attention") { out = { ok: false, note: "Temperature is set from note_customer_signals." }; break; }
      e.labels.push({ group: input.group, name: input.name, reason: input.reason });
      out = { ok: true };
      summary = `set_label · ${input.name}`;
      break;
    case "schedule_followup":
      e.followups.push(String(input.step_key));
      out = { ok: true };
      summary = `schedule_followup · ${input.step_key}`;
      break;
    case "set_travellers": {
      const n = (v: unknown) => Math.max(0, Math.min(200, Math.round(Number(v) || 0)));
      const t = { adults: n(input.adults), children_with_bed: n(input.children_with_bed), children_no_bed: n(input.children_no_bed), children_bed_unknown: n(input.children_bed_unknown), infants: n(input.infants), note: String(input.note ?? "").slice(0, 200) };
      const seats = t.adults + t.children_with_bed + t.children_no_bed + t.children_bed_unknown + t.infants;
      e.keyDetails = { ...e.keyDetails, travellers: t, pax: seats };
      const trip = (e.keyDetails.trip ?? ctx.conversation.key_details?.trip) as (TripRow & { checked_at?: string }) | null | undefined;
      if (trip?.group_id) e.keyDetails.trip = tripRecord(trip, t, trip.checked_at);
      out = { ok: true, travellers: t, total_people: seats };
      summary = `set_travellers · ${travellersLabel(t)}`;
      break;
    }
    case "set_trip_date": {
      if (!input.group_id) { e.keyDetails.trip = null; out = { ok: true }; summary = "set_trip_date · none"; break; }
      const r = await rememberTrip(ctx, String(input.group_id));
      out = r ? { ok: true } : { ok: false, note: "This date was not found. Use a group_id from search_products." };
      summary = `set_trip_date · ${r ? `${r.package ?? ""} ${r.start_date}` : "not found"}`;
      break;
    }
    case "send_itinerary_pdf": {
      const sent = ((ctx.conversation.key_details as { itinerary_sent?: string[] }).itinerary_sent ?? []).concat((e.keyDetails.itinerary_sent as string[] | undefined) ?? []);
      const already = (tour: string) => !input.again && sent.includes(tour);
      const refuse = () => { out = { ok: false, note: "This itinerary was already sent earlier in this chat. Do not send or offer it again; point the customer to the file above and answer what they asked. (If they explicitly ask for the file again, call this with again=true.)" }; summary = "send_itinerary_pdf · already sent in this chat"; };
      const mark = (tour: string) => { e.keyDetails = { ...e.keyDetails, itinerary_sent: [...new Set([...sent, tour])] }; };
      // The file is named after the package itself, never after the agent (the general assistant covers every package).
      const fileLabel = async (pkg?: string | null, productId?: string | null): Promise<string> => {
        let name = pkg ?? "";
        if (!name && productId && ctx.tb.packageNames) name = (await ctx.tb.packageNames().catch(() => [])).find((x) => x.product_id === productId)?.names[0] ?? "";
        return name ? customerPackageName(name) : ctx.agent.travelboost_product_ids.length ? ctx.agent.destination ?? "" : "";
      };

      // 1. The customer's own date: TravelCRM keeps one file per departure, so this is always the right tour.
      const forDate = input.group_id && ctx.tb.itineraryForDate ? await ctx.tb.itineraryForDate(String(input.group_id)).catch(() => null) : null;
      if (forDate && /^https:\/\//.test(forDate.url)) {
        if (already(forDate.tour)) { refuse(); break; }
        try {
          const res = await fetch(forDate.url);
          const bytes = new Uint8Array(await res.arrayBuffer());
          if (!res.ok || bytes.length > 30 * 1024 * 1024 || !(bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) throw new Error("not a PDF");
          const path = `${ctx.companyId}/itineraries/by-date/${String(input.group_id).replace(/\W/g, "")}.pdf`;
          const { error: up } = await db().storage.from("media").upload(path, bytes, { contentType: "application/pdf", upsert: true });
          if (up) throw new Error(up.message);
          e.attachments.push({ path, mime: "application/pdf", filename: itineraryFileName(await fileLabel(forDate.package, input.product_id ? String(input.product_id) : null), "pdf") });
          mark(forDate.tour);
          out = { ok: true, tour: forDate.tour, note: "The itinerary of the customer's date is sent right after your text messages. Tell them briefly that you are attaching it; do not paste a link." };
          summary = `send_itinerary_pdf · ${forDate.tour} · ${forDate.date}`;
          break;
        } catch (_err) { /* fall through to the stored file */ }
      }

      // 2. No date yet, and this package holds several tours whose itineraries differ: the customer chooses first.
      if (!forDate && ctx.tb.toursOf) {
        const pid = String(input.product_id || ctx.agent.travelboost_product_ids.find((x) => /^\d+$/.test(x)) || "");
        const { data: perTour } = pid ? await db().from("itineraries").select("applies_to").eq("company_id", ctx.companyId).eq("travelboost_product_id", pid).eq("status", "active") : { data: null };
        if ((perTour ?? []).filter((x) => Array.isArray(x.applies_to)).length > 1) {
          const tours = (await ctx.tb.toursOf(pid).catch(() => [])).map((t) => ({ tour: t.tour, airline: t.airline, price_adult_from: t.price_adult_from, dates: t.dates.length, first_date: t.date, group_id: t.group_id }));
          if (tours.length > 1) {
            out = { ok: false, choose_first: true, tours, note: "This package has more than one tour and their itineraries differ (the schedule follows the flight and the dates), so no file was sent. Tell the customer briefly what the options are and why the itinerary depends on it, and ask which one they want; if they want the cheapest, suggest the option with the lowest price_adult_from. When they choose, call this tool again with the group_id of that option. Follow EXTRA INSTRUCTIONS on how to present the options (for example by airline)." };
            summary = `send_itinerary_pdf · ${tours.length} tours, customer chooses first`;
            break;
          }
        }
      }

      // 3. No date yet: the file stored for this package; without a matching package ID, this agent's own latest file.
      const pick = (col: string, val: string) => db().from("itineraries").select("file_path, file_name, travelboost_product_id").eq("company_id", ctx.companyId)
        .eq(col, val).eq("status", "active").not("file_path", "is", null).order("created_at", { ascending: false }).limit(1).maybeSingle();
      let itin = input.product_id ? (await pick("travelboost_product_id", String(input.product_id))).data : null;
      if (!itin) itin = (await pick("agent_id", ctx.agent.id)).data;
      if (!itin?.file_path) { out = { error: "No itinerary file for this package yet. Give the day-by-day summary in text and offer to have staff send the file." }; summary = "send_itinerary_pdf · none"; break; }
      // Once per enquiry: the customer already has a file from an earlier reply.
      if (!input.again && sent.length) { refuse(); break; }
      if (e.attachments.some((a) => a.path === itin!.file_path)) { out = { ok: true, note: "Already attached to this reply." }; summary = "send_itinerary_pdf · already attached"; break; }
      const ext = (itin.file_path.split(".").pop() ?? "pdf").toLowerCase();
      e.attachments.push({ path: itin.file_path, mime: FILE_MIME[ext] ?? "application/octet-stream", filename: itineraryFileName(await fileLabel(null, itin.travelboost_product_id ? String(itin.travelboost_product_id) : null), ext) });
      mark("main");
      out = { ok: true, note: "The file is sent to the customer right after your text messages. Tell them briefly that you are attaching it; do not paste a link." };
      summary = `send_itinerary_pdf · ${itin.file_name}`;
      break;
    }
    default:
      out = { error: `Unknown tool ${name}` };
  }
  e.toolCalls.push({ name, input, summary, ms: Date.now() - started });
  e.toolEvents.push(`Tool: ${summary}`);
  return out;
}
