// Keeps each chat's TravelCRM booking up to date, so "confirmed deposit" means TravelCRM has the payment.
import { db } from "../db.ts";
import { getIntegration, getSecret } from "../integrations.ts";
import { holdMoments } from "../core/after-deposit.ts";
import { type FoundBooking, TravelCrmBookings } from "../providers/travelcrm-bookings.ts";

/** Malaysian hours at which bookings are checked. Six runs of 45 phones, plus the bookings they find, stay under the 500 records a day the connector allows. */
export const CHECK_HOURS = [9, 11, 13, 15, 17, 20];
const PHONES_PER_RUN = 45;
const PAID = ["paid_deposit", "full_payment"];
const STAGE: Record<string, string> = { lock_seat: "booking", unpaid_deposit: "booking", paid_deposit: "deposit", full_payment: "full_payment" };
const ORDER = ["lead", "booking", "deposit", "full_payment"];

export const checkDue = (now: Date) => CHECK_HOURS.includes((now.getUTCHours() + 8) % 24) && now.getUTCMinutes() === 5;

/** The chat's stage after TravelCRM's status: it only moves forward, and a lost customer who paid comes back. */
export function nextStage(current: string, status: string): string | null {
  const to = STAGE[status];
  if (!to || current === "trip_done") return null;
  if (current === "lost") return PAID.includes(status) ? to : null;
  return ORDER.indexOf(to) > ORDER.indexOf(current) ? to : null;
}

/** Estimated sales value: every traveller at the date's adult price, less the discounts TravelCRM shows on the booking. */
export function bookingValue(pax: number | null | undefined, adult: number | null, discount: number | null | undefined): number | null {
  return pax && adult ? Math.max(0, pax * adult - Number(discount ?? 0)) : null;
}

export async function bookingsFor(companyId: string): Promise<TravelCrmBookings | null> {
  if ((await getIntegration(companyId, "travelcrm_bookings")).status !== "connected") return null;
  const link = await getSecret(companyId, "travelcrm_bookings", "connector_link");
  return link ? new TravelCrmBookings(link) : null;
}

/** This phone's booking right now, saved to the chat. The regular check runs six times a day; a receipt cannot wait for it. */
export async function bookingNow(companyId: string, conversationId: string, phone: string): Promise<FoundBooking | null> {
  const crm = await bookingsFor(companyId);
  if (!crm) return null;
  const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10), from = new Date(Date.now() - 60 * 86400_000).toISOString().slice(0, 10);
  const mine = (await crm.match([{ phone, lead_date: from }])).flatMap((r) => r.bookings ?? []).filter((x) => !x.departure_date || x.departure_date >= today)
    .sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
  const pick = mine.find((x) => ["lock_seat", "unpaid_deposit"].includes(x.status)) ?? mine.find((x) => PAID.includes(x.status));
  const b = pick ? await crm.byCode(pick.order_code) : null;
  if (b) await saveBooking(crm, companyId, conversationId, b);
  return b;
}

async function adultPrice(groupId: number | null | undefined): Promise<number | null> {
  if (!groupId) return null;
  const { data } = await db().from("provider_cache").select("data").like("key", "%/api/products").limit(1).maybeSingle();
  for (const p of (data?.data ?? []) as { groups?: { id: number; price?: { adult?: number } }[] }[]) {
    const g = p.groups?.find((x) => x.id === groupId);
    if (g) return Number(g.price?.adult) || null;
  }
  return null;
}

/** Saves one booking against a chat and moves the chat's stage forward. Returns false when another chat already has the booking. */
export async function saveBooking(crm: TravelCrmBookings, companyId: string, conversationId: string, b: FoundBooking, linkedBy: string | null = null): Promise<boolean> {
  const { data: old } = await db().from("crm_bookings").select("*").eq("company_id", companyId).eq("code", b.code).maybeSingle();
  if (old && old.conversation_id !== conversationId && (!linkedBy || old.linked_by)) return false;
  const paid = PAID.includes(b.status);
  const money = await crm.money(b.id);
  const now = new Date().toISOString();
  const received = Number(money.approved_payment_total ?? 0);
  // Fully paid: what was received is the sale. Before that an estimate; a date no longer on sale has no price in the feed.
  const value = b.status === "full_payment" && received > 0 ? received : bookingValue(b.pax, await adultPrice(b.group_id), money.discounts?.total);
  const { error } = await db().from("crm_bookings").upsert({
    company_id: companyId, conversation_id: conversationId, code: b.code, crm_id: b.id, status: b.status, package: (b.package_name ?? "").replace(/^\d+\.\s*/, "") || null,
    departure_date: b.departure_date ?? null, pax: b.pax ?? null, ...(b.destination ? { abroad: b.destination !== "domestic" } : {}), value: value ?? old?.value ?? null, paid: received, booked_on: b.created_at?.slice(0, 10) ?? null,
    // Seen unpaid before: it was paid between two checks. First seen already paid: the booking date is the closest we know.
    confirmed_at: !paid ? null : old?.confirmed_at ?? (old || !b.created_at ? now : `${b.created_at.slice(0, 10)}T12:00:00+08:00`),
    linked_by: linkedBy ?? old?.linked_by ?? null, checked_at: now,
  }, { onConflict: "company_id,code" });
  if (error) throw new Error(error.message);
  const { data: conv } = await db().from("conversations").select("stage, booking_ref").eq("id", conversationId).single();
  const stage = conv ? nextStage(conv.stage, b.status) : null;
  if (stage || (conv && !conv.booking_ref)) {
    // Moving to a paid stage cancels the sales follow-ups (database trigger). No message goes to the customer.
    await db().from("conversations").update({ ...(stage ? { stage } : {}), ...(b.departure_date ? { trip_date: b.departure_date } : {}), booking_ref: conv?.booking_ref ?? b.code }).eq("id", conversationId);
    if (stage) await db().rpc("add_system_event", { p_conv: conversationId, p_body: `Stage changed to ${stage} from TravelCRM · ${b.code}`, p_meta: { kind: "stage", stage, source: "travelcrm" } });
  }
  // A new booking that is not paid: one reminder before the hold ends, and a staff alert when it has ended.
  if (!old && ["lock_seat", "unpaid_deposit"].includes(b.status) && b.created_at) {
    const at = holdMoments(b.created_at.slice(0, 10));
    for (const [key, due] of [["deposit_reminder", at.remind], ["deposit_late", at.late]] as const) {
      if (due.getTime() < Date.now()) continue;
      const { error: e } = await db().from("followup_jobs").insert({ company_id: companyId, conversation_id: conversationId, kind: "aftersales", step_key: `aftersales:${key}`, payload: { action: key, code: b.code, booked_on: b.created_at.slice(0, 10) }, due_at: due.toISOString() });
      if (e && e.code !== "23505") throw new Error(e.message);
    }
  }
  // Newly paid (not an old booking met for the first time): the after-deposit steps start.
  if (paid && (old ? !PAID.includes(old.status) : (b.created_at ?? "") >= new Date(Date.now() - 3 * 86400_000).toISOString().slice(0, 10))) await startAfterDeposit(companyId, conversationId, b);
  // Everything is paid: nothing is left to remind.
  if (b.status === "full_payment") {
    await db().from("followup_jobs").update({ status: "cancelled", result: "paid_in_full" }).eq("conversation_id", conversationId).eq("status", "pending").in("step_key", ["aftersales:d50_balance", "aftersales:d45_deadline"]);
  }
  return true;
}

/** Thanks and passports now, the balance reminder 50 days before the trip, a staff alert at 45. Steps switched off in the schedule are left out. */
async function startAfterDeposit(companyId: string, conversationId: string, b: FoundBooking): Promise<void> {
  const { data: steps } = await db().from("aftersales_schedule").select("key, action, days_before_trip").eq("company_id", companyId).eq("enabled", true).is("agent_id", null).in("key", ["on_deposit", "d50_balance", "d45_deadline"]);
  for (const s of steps ?? []) {
    if (s.days_before_trip !== null && (b.status === "full_payment" || !b.departure_date)) continue;
    const due = s.days_before_trip === null ? Date.now() : Date.parse(`${b.departure_date}T10:00:00+08:00`) - s.days_before_trip * 86400_000;
    if (due < Date.now() - 86400_000) continue; // booked later than this step
    const { error } = await db().from("followup_jobs").insert({ company_id: companyId, conversation_id: conversationId, kind: "aftersales", step_key: `aftersales:${s.key}`,
      payload: { action: s.action, code: b.code }, due_at: new Date(due).toISOString() });
    if (error && error.code !== "23505") throw new Error(error.message);
  }
}

/** Looks up the phones that are due, then refreshes every booking that is not finished yet. */
export async function runCrmBookings(companyId: string): Promise<{ checked: number; bookings: number; errors: number } | null> {
  const crm = await bookingsFor(companyId);
  if (!crm) return null;
  const { data: due } = await db().rpc("crm_due_chats", { p_company: companyId, p_limit: PHONES_PER_RUN });
  const chats = (due ?? []) as { conversation_id: string; phone: string; lead_date: string }[];
  const codes = new Map<string, string>(); // booking code → chat
  if (chats.length) {
    const rows = await crm.match(chats.map((c) => ({ phone: c.phone, lead_date: c.lead_date })));
    const byPhone = new Map(chats.map((c) => [c.phone, c.conversation_id]));
    for (const r of rows) for (const b of r.bookings ?? []) if (byPhone.has(r.phone_normalized)) codes.set(b.order_code, byPhone.get(r.phone_normalized)!);
    await db().from("crm_checks").upsert(chats.map((c) => ({ conversation_id: c.conversation_id, checked_at: new Date().toISOString() })));
  }
  const { data: known } = await db().from("crm_bookings").select("code, conversation_id").eq("company_id", companyId).in("status", ["lock_seat", "unpaid_deposit", "paid_deposit"]).order("checked_at").limit(10);
  for (const k of known ?? []) codes.set(k.code, k.conversation_id);
  let bookings = 0, errors = 0;
  // Two requests per booking and 30 a minute: at most 12 a run; the rest come first next time.
  for (const [code, conv] of [...codes].slice(0, 12)) {
    try {
      const b = await crm.byCode(code);
      if (b && await saveBooking(crm, companyId, conv, b)) bookings++;
    } catch (e) { errors++; console.error("crm booking", (e as Error).message); }
  }
  return { checked: chats.length, bookings, errors };
}

export async function runCrmForAll(): Promise<Record<string, unknown>> {
  const { data } = await db().from("integrations").select("company_id").eq("key", "travelcrm_bookings").eq("status", "connected");
  const out: Record<string, unknown> = {};
  for (const i of data ?? []) out[i.company_id] = await runCrmBookings(i.company_id);
  return out;
}
