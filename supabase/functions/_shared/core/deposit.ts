// After the booking form: how long TravelCRM holds the seats, and what the customer has to pay.
import type { MatchedBooking } from "../providers/travelcrm-bookings.ts";

export const FULL_PAYMENT_DAYS = 45;
export interface BankAccount { bank: string; name: string; number: string }

const day = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00Z`);
const DAYS = ["Ahad", "Isnin", "Selasa", "Rabu", "Khamis", "Jumaat", "Sabtu"];
const MONTHS = ["Januari", "Februari", "Mac", "April", "Mei", "Jun", "Julai", "Ogos", "September", "Oktober", "November", "Disember"];

/** Forms sent Monday to Thursday and Sunday are held 48 hours, Friday and Saturday 72 hours. */
export function holdHours(bookedOn: string): 48 | 72 {
  return [5, 6].includes(day(bookedOn).getUTCDay()) ? 72 : 48;
}

export function depositDeadline(bookedOn: string): string {
  const d = day(bookedOn);
  d.setUTCDate(d.getUTCDate() + holdHours(bookedOn) / 24);
  return d.toISOString().slice(0, 10);
}

export const longDateMs = (d: string): string => `${DAYS[day(d).getUTCDay()]}, ${day(d).getUTCDate()} ${MONTHS[day(d).getUTCMonth()]} ${day(d).getUTCFullYear()}`;
export const mustPayInFull = (departure: string, today: string): boolean => (day(departure).getTime() - day(today).getTime()) / 86400_000 < FULL_PAYMENT_DAYS;
export const invoiceUrl = (code: string): string => `https://app.travelcrm.co/order-invoice/${encodeURIComponent(code)}`;

const OPEN = ["lock_seat", "unpaid_deposit"], PAID = ["paid_deposit", "full_payment"];

/** The newest paid booking of a trip that has not left yet. */
export function paidBooking(all: MatchedBooking[], today: string): MatchedBooking | undefined {
  return [...all].sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? "")).find((x) => PAID.includes(x.status) && (!x.departure_date || x.departure_date >= today));
}

/** What the bot learns about this customer's booking, with every figure and date already worked out. */
export function bookingForCustomer(all: MatchedBooking[], today: string, o: { pax?: number | null; depositPerPerson?: number | null; bank?: BankAccount | null; paid?: number | null } = {}): Record<string, unknown> {
  const newest = [...all].sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
  const open = newest.filter((b) => OPEN.includes(b.status) && (!b.departure_date || b.departure_date >= today));
  const b = open[0];
  if (!b) {
    const paid = paidBooking(newest, today);
    const left = !!paid && paid.status !== "full_payment";
    const by = left && paid.departure_date ? new Date(day(paid.departure_date).getTime() - FULL_PAYMENT_DAYS * 86400_000).toISOString().slice(0, 10) : null;
    return paid ? { found: true, status: paid.status, invoice_url: invoiceUrl(paid.order_code), departure_date: paid.departure_date ?? null, pax: o.pax ?? null, paid_so_far: o.paid ?? null,
      ...(left ? { balance_due_by: by ? longDateMs(by) : null, bank: o.bank ?? null, note: `The deposit is approved; do not ask for it again. The balance amount is not known here: never work it out, say it is on the invoice. Instalments are fine until balance_due_by.${o.bank ? "" : " No bank account is set: never write a number, hand over when they want to pay."}` }
        : { note: "Everything is paid. Do not ask for any payment." }),
      waiting_note: "A receipt sent after this is still being checked by the accounts team, and shows here only once it is approved." }
      : { found: false, note: "No booking with this WhatsApp number yet: the form may not have been sent, or it has another phone number. Thank the customer, do not say the seats are held, and call handover_to_staff (person_only false) so staff check it." };
  }
  const full = !!b.departure_date && mustPayInFull(b.departure_date, today);
  const deadline = b.created_at ? depositDeadline(b.created_at) : null;
  const expired = !!deadline && deadline < today;
  const same = open.filter((x) => x.departure_date === b.departure_date).length;
  return {
    found: true, status: b.status, invoice_url: invoiceUrl(b.order_code), departure_date: b.departure_date ?? null, pax: o.pax ?? null,
    pay_now: full ? "full_payment" : "deposit",
    ...(full ? { pay_note: `Fewer than ${FULL_PAYMENT_DAYS} days before departure: the FULL amount on the invoice is due, not a deposit.` }
      : { deposit_per_person: o.depositPerPerson ?? null, deposit_total: o.pax && o.depositPerPerson ? o.pax * o.depositPerPerson : null }),
    ...(deadline ? { hold_hours: holdHours(b.created_at!), pay_by: longDateMs(deadline) } : {}),
    bank: o.bank ?? null,
    ...(o.bank ? {} : { bank_note: "No bank account is set. Never write an account number. Send the invoice link, and call handover_to_staff (person_only false) so staff send the payment details." }),
    ...(expired ? { hold_note: "The hold time has passed. Do not say the seats are held or lost, and do not ask for payment yet: call handover_to_staff (person_only false) so staff check the booking." } : {}),
    ...(same > 1 ? { duplicate_note: `There are ${same} unpaid bookings for this date. Use only this newest one, and call handover_to_staff (person_only false) so staff remove the other.` } : {}),
  };
}
