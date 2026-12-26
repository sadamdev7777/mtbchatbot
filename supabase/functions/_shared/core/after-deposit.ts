// From the deposit to the full payment: what the customer is told, in fixed words with TravelCRM's own figures.
import { FULL_PAYMENT_DAYS, invoiceUrl, longDateMs } from "./deposit.ts";

export const BALANCE_TEMPLATE = "peringatan_bayaran_penuh_v1";
export interface PaidTrip { code: string; package: string; departure: string; pax: number | null; abroad: boolean; full: boolean; paid: number | null }

export function balanceDue(departure: string): string {
  const d = new Date(`${departure}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - FULL_PAYMENT_DAYS);
  return d.toISOString().slice(0, 10);
}
const everyone = (pax: number | null) => (pax && pax > 1 ? `semua ${pax} peserta` : pax === 1 ? "cik" : "semua peserta");
const rm = (n: number) => `RM${n.toLocaleString("en-MY")}`;

/** Right after TravelCRM approves the payment. Passports are only needed abroad. */
export function paymentReceived(t: PaidTrip, today: string): string {
  const amount = t.paid ? ` ${rm(t.paid)}` : "";
  const due = balanceDue(t.departure);
  return [
    `Terima kasih cik, ${t.full ? "bayaran penuh" : "deposit"}${amount} untuk ${t.package} (${longDateMs(t.departure)}) dah kami terima 😊`,
    `Invois dan resit cik ada di sini:\n${invoiceUrl(t.code)}`,
    t.abroad ? `Seterusnya, mohon hantar salinan passport ${everyone(t.pax)} dalam chat ni ya. Pastikan passport sah sekurang-kurangnya 6 bulan dari tarikh pulang.` : "",
    !t.full && due >= today ? `Baki boleh dibayar sikit-sikit, asalkan selesai selewat-lewatnya ${longDateMs(due)}.` : "",
  ].filter(Boolean).join("\n\n");
}

/** 50 days before departure, while the balance is still open. */
export function balanceReminder(t: PaidTrip): string {
  return [
    `Salam cik, peringatan mesra untuk trip ${t.package} pada ${longDateMs(t.departure)}.`,
    `Baki bayaran perlu dijelaskan selewat-lewatnya *${longDateMs(balanceDue(t.departure))}*. Jumlah baki boleh disemak di invois:\n${invoiceUrl(t.code)}`,
    t.abroad ? "Kalau ada salinan passport peserta yang belum dihantar, boleh hantar sekali di sini ya." : "",
    "Dah bayar nanti, hantar resit dalam chat ni ya cik.",
  ].filter(Boolean).join("\n\n");
}
