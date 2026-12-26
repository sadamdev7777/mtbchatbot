// Passport copies of a booking: who counts, what is still missing, and which passport runs out too early.
export interface PassportRead { name: string | null; expires_on: string | null; readable: boolean }
export interface PassportCount { pax: number | null; received: number; unclear: number; done: boolean }

/** The same person, however the name is written: spaces, dots and bin/binti do not matter. */
export function nameKey(name: string | null | undefined): string {
  return (name ?? "").toLowerCase().replace(/\b(bin|binti|bt|bte|a\/l|a\/p|anak)\b/g, " ").replace(/[^a-z]/g, "");
}

/** Six months after departure is what most countries ask for. */
export function runsOutEarly(expiresOn: string | null, departure: string | null): boolean {
  if (!expiresOn || !departure) return false;
  const d = new Date(`${departure}T00:00:00Z`), day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + 6);
  if (d.getUTCDate() !== day) d.setUTCDate(0); // 31 August + 6 months is the end of February
  return expiresOn < d.toISOString().slice(0, 10);
}

/** null: not known how many are missing (no traveller count). */
export function passportsLeft(c: PassportCount): number | null {
  if (c.done) return 0;
  return c.pax === null ? null : Math.max(0, c.pax - c.received);
}

/** What the assistant is told. It never counts pictures itself. */
export function passportLine(c: PassportCount, justNow: { passports: number; unclear: number } | null): string {
  const left = passportsLeft(c);
  const now = justNow?.unclear ? ` The passport picture just sent is NOT clear enough to read: ask kindly for a clearer photo of the whole page.` : "";
  if (left === null) return `PASSPORTS: ${c.received} received. The number of travellers is not known: do not say how many are missing.${now}`;
  if (left === 0) return `PASSPORTS: all received${c.pax ? ` (${c.pax} travellers)` : ""}. Do not ask for more.${now}`;
  return `PASSPORTS: ${c.received} of ${c.pax} received, ${left} still to come.${now}`;
}
