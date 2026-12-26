// What does not add up on a receipt, in plain words for the person who checks it against the bank.
export interface ReceiptFactsRead { amount: number | null; date: string | null; reference: string | null; sender: string | null; recipient?: string | null; recipient_account?: string | null; editedSuspect: boolean; edited_reasons?: string[] }
export interface EarlierReceipt { booking_ref: string | null; receipt_amount: number | string | null; receipt_date: string | null; receipt_reference: string | null; receipt_sender: string | null }

const key = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const rm = (n: number) => `RM${n.toLocaleString("en-MY")}`;

/** The same transfer sent before: the same reference number, or without one the same amount, day and sender. */
export function usedBefore(r: ReceiptFactsRead, earlier: EarlierReceipt[]): EarlierReceipt | undefined {
  const ref = key(r.reference);
  return earlier.find((e) => {
    const other = key(e.receipt_reference);
    if (ref.length >= 6 && other.length >= 6) return ref === other;
    return r.amount !== null && Number(e.receipt_amount) === r.amount && !!r.date && e.receipt_date === r.date && !!key(r.sender) && key(e.receipt_sender) === key(r.sender);
  });
}

export function receiptProblems(r: ReceiptFactsRead, o: { expected: number | null; account: string | null; bookedOn: string | null; today: string; earlier: EarlierReceipt[] }): string[] {
  const out: string[] = [];
  const dup = usedBefore(r, o.earlier);
  if (dup) out.push(`This receipt was sent before${dup.booking_ref ? ` for ${dup.booking_ref}` : ""}`);
  const seen = (r.recipient_account ?? "").replace(/\D/g, ""), ours = (o.account ?? "").replace(/\D/g, "");
  if (seen.length >= 4 && ours.length >= 4 && !ours.endsWith(seen.slice(-4))) out.push("Paid to an account that is not ours");
  if (r.amount === null) out.push("The amount cannot be read");
  else if (o.expected !== null && r.amount < o.expected - 0.005) out.push(`${rm(r.amount)} is less than the ${rm(o.expected)} deposit`);
  if (r.date && r.date > o.today) out.push("The receipt is dated in the future");
  if (r.date && o.bookedOn && r.date < o.bookedOn) out.push(`The receipt is older than the booking (${o.bookedOn})`);
  if (r.editedSuspect) out.push(`May be edited: ${(r.edited_reasons ?? []).join("; ") || "looks suspicious"}`);
  return out;
}

/** A bank email can arrive after the receipt: look again 5, 30 and 120 minutes later, then leave it to a person. */
export const RECHECK_MINUTES = [5, 30, 120];
export function recheckDue(receivedAt: string, now: Date): boolean {
  return RECHECK_MINUTES.includes(Math.floor((now.getTime() - Date.parse(receivedAt)) / 60_000));
}
