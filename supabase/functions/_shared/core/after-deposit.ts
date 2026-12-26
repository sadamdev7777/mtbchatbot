// From the deposit to the full payment: what the customer is told, in fixed words with TravelCRM's own figures.
import { type BankAccount, depositDeadline, FULL_PAYMENT_DAYS, invoiceUrl, longDateMs } from "./deposit.ts";

export const BALANCE_TEMPLATE = "peringatan_bayaran_penuh_v1";
export interface PaidTrip { code: string; package: string; departure: string; pax: number | null; abroad: boolean; full: boolean; paid: number | null; /** passports still to come, when known */ passportsLeft?: number | null }

export function balanceDue(departure: string): string {
  const d = new Date(`${departure}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - FULL_PAYMENT_DAYS);
  return d.toISOString().slice(0, 10);
}
const doc = (t: PaidTrip) => (t.abroad ? "passport" : "IC (bahagian depan)");
const everyone = (pax: number | null) => (pax && pax > 1 ? `semua ${pax} peserta` : pax === 1 ? "cik" : "semua peserta");
const rm = (n: number) => `RM${n.toLocaleString("en-MY")}`;

/** Right after TravelCRM approves the payment. Abroad every passport is needed, in Malaysia every IC. */
export function paymentReceived(t: PaidTrip, today: string): string {
  const amount = t.paid ? ` ${rm(t.paid)}` : "";
  const due = balanceDue(t.departure);
  return [
    `Terima kasih cik, ${t.full ? "bayaran penuh" : "deposit"}${amount} untuk ${t.package} (${longDateMs(t.departure)}) dah kami terima 😊`,
    `Invois dan resit cik ada di sini:\n${invoiceUrl(t.code)}`,
    t.passportsLeft === 0 ? "" : `Seterusnya, mohon hantar ${t.passportsLeft && t.pax && t.passportsLeft < t.pax ? `${t.passportsLeft} lagi salinan ${doc(t)}` : `salinan ${doc(t)} ${everyone(t.pax)}`} dalam chat ni ya. ` +
      (t.abroad ? "Pastikan passport sah sekurang-kurangnya 6 bulan dari tarikh pulang." : "Kami perlukan nama penuh dan no. IC untuk masukkan nama dalam tiket, supaya tak ada kesilapan."),
    !t.full && due >= today ? `Baki boleh dibayar sikit-sikit, asalkan selesai selewat-lewatnya ${longDateMs(due)}.` : "",
  ].filter(Boolean).join("\n\n");
}

/** 50 days before departure, while the balance is still open. */
export function balanceReminder(t: PaidTrip): string {
  return [
    `Salam cik, peringatan mesra untuk trip ${t.package} pada ${longDateMs(t.departure)}.`,
    `Baki bayaran perlu dijelaskan selewat-lewatnya *${longDateMs(balanceDue(t.departure))}*. Jumlah baki boleh disemak di invois:\n${invoiceUrl(t.code)}`,
    t.passportsLeft === 0 ? "" : t.passportsLeft ? `Kami juga masih tunggu ${t.passportsLeft} lagi salinan ${doc(t)}. Boleh hantar sekali di sini ya.` : `Kalau ada salinan ${doc(t)} peserta yang belum dihantar, boleh hantar sekali di sini ya.`,
    "Dah bayar nanti, hantar resit dalam chat ni ya cik.",
  ].filter(Boolean).join("\n\n");
}

/** The two moments of an unpaid booking: a reminder the morning before the last day, and a staff alert the morning after it. */
export function holdMoments(bookedOn: string): { remind: Date; late: Date } {
  const last = Date.parse(`${depositDeadline(bookedOn)}T10:00:00+08:00`);
  return { remind: new Date(last - 86400_000), late: new Date(last + 86400_000) };
}

/** Seats are held but nothing is paid yet. */
export function depositReminder(t: { code: string; package: string; departure: string; bookedOn: string; amount: number | null; full: boolean }, bank: BankAccount | null): string {
  return [
    `Salam cik, peringatan mesra. ${t.full ? "Bayaran penuh" : `Deposit${t.amount ? ` ${rm(t.amount)}` : ""}`} untuk ${t.package} (${longDateMs(t.departure)}) belum kami terima. Seat cik di-hold sampai *${longDateMs(depositDeadline(t.bookedOn))}*.`,
    `Invois: ${invoiceUrl(t.code)}`,
    bank ? `${bank.bank}\n${bank.name}\n${bank.number}` : "",
    "Kalau dah bayar, hantar resit dalam chat ni ya.",
  ].filter(Boolean).join("\n\n");
}
