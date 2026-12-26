import { describe, expect, it } from "vitest";
import { passportState, runsOutEarly } from "@/lib/passports";

const p = (id: string, expires_on: string | null, readable = true) => ({ id, conversation_id: "c", doc_type: "passport" as const, name: readable ? `Peserta ${"abcdefghij"[Number(id)]}` : null, expires_on, readable });
describe("passports of a booking", () => {
  const b = { abroad: true, pax: 4, departure_date: "2027-05-19", passports_done_at: null };
  it("counts readable copies and says how many are left", () => {
    const s = passportState([p("1", "2030-01-01"), p("2", "2027-08-01"), p("3", null, false)], b);
    expect([s.received, s.unclear, s.left, s.label, s.early.map((x) => x.id)]).toEqual([2, 1, 2, "2 of 4", ["2"]]);
  });
  it("is complete when staff say so, and guesses nothing without a traveller count", () => {
    expect(passportState([], { ...b, passports_done_at: "x" }).label).toBe("Complete");
    expect(passportState([p("1", null)], { ...b, pax: null }).left).toBeNull();
  });
  it("needs the IC in Malaysia and a passport abroad", () => {
    const ic = { ...p("9", null), doc_type: "ic" as const };
    expect([passportState([ic], b).received, passportState([ic, p("1", "2027-06-01")], { ...b, abroad: false }).received, passportState([p("1", "2027-06-01")], { ...b, abroad: false }).early.length]).toEqual([0, 2, 0]);
  });
  it("uses six months after departure", () => {
    expect([runsOutEarly("2027-11-18", "2027-05-19"), runsOutEarly("2027-11-19", "2027-05-19")]).toEqual([true, false]);
  });
});
