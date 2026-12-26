/** Same rules as supabase/functions/_shared/core/passport.ts. */
export interface Passport { id: string; conversation_id: string; doc_type: "passport" | "ic"; name: string | null; expires_on: string | null; readable: boolean }

/** What this trip needs: a passport abroad, the IC in Malaysia (a foreigner's passport is fine there too). */
export const docName = (abroad: boolean) => (abroad ? "Passport" : "IC");

/** A passport must last six months after departure. */
export function runsOutEarly(expiresOn: string | null, departure: string | null): boolean {
  if (!expiresOn || !departure) return false;
  const d = new Date(`${departure}T00:00:00Z`), day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + 6);
  if (d.getUTCDate() !== day) d.setUTCDate(0);
  return expiresOn < d.toISOString().slice(0, 10);
}

export interface PassportState { received: number; unclear: number; early: Passport[]; left: number | null; label: string }
export function passportState(list: Passport[], b: { abroad: boolean; pax: number | null; departure_date: string | null; passports_done_at: string | null }): PassportState {
  const key = (n: string | null) => (n ?? "").toLowerCase().replace(/\b(bin|binti|bt|bte|a\/l|a\/p|anak)\b/g, " ").replace(/[^a-z]/g, "");
  const received = new Set(list.filter((p) => p.readable && (!b.abroad || p.doc_type === "passport")).map((p) => key(p.name))).size, unclear = list.filter((p) => !p.readable).length;
  const early = list.filter((p) => b.abroad && p.doc_type === "passport" && runsOutEarly(p.expires_on, b.departure_date));
  const left = b.passports_done_at ? 0 : b.pax === null ? null : Math.max(0, b.pax - received);
  return { received, unclear, early, left, label: left === 0 ? "Complete" : b.pax === null ? `${received} received` : `${received} of ${b.pax}` };
}
