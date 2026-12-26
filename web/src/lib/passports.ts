/** Same rules as supabase/functions/_shared/core/passport.ts. */
export interface Passport { id: string; conversation_id: string; name: string | null; expires_on: string | null; readable: boolean }

/** A passport must last six months after departure. */
export function runsOutEarly(expiresOn: string | null, departure: string | null): boolean {
  if (!expiresOn || !departure) return false;
  const d = new Date(`${departure}T00:00:00Z`), day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + 6);
  if (d.getUTCDate() !== day) d.setUTCDate(0);
  return expiresOn < d.toISOString().slice(0, 10);
}

export interface PassportState { received: number; unclear: number; early: Passport[]; left: number | null; label: string }
export function passportState(list: Passport[], b: { pax: number | null; departure_date: string | null; passports_done_at: string | null }): PassportState {
  const received = list.filter((p) => p.readable).length, unclear = list.length - received;
  const early = list.filter((p) => runsOutEarly(p.expires_on, b.departure_date));
  const left = b.passports_done_at ? 0 : b.pax === null ? null : Math.max(0, b.pax - received);
  return { received, unclear, early, left, label: left === 0 ? "Complete" : b.pax === null ? `${received} received` : `${received} of ${b.pax}` };
}
