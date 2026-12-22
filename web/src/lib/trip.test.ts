import { describe, expect, it } from "vitest";
import { rangeLabel, shortPackage, tripInfo } from "./trip";

describe("tripInfo", () => {
  it("shortens package names and drops the ones that say nothing", () => {
    expect(shortPackage("35. CHINA - YUNNAN (KUNMING, DALI, LIJIANG & SHANGRI-LA) 2027")).toBe("Yunnan");
    expect(shortPackage("Yunnan (kunming, Dali)")).toBe("Yunnan");
    expect(shortPackage("5D4N HCM DALAT MUINE")).toBe("5D4N HCM Dalat Muine");
    expect(shortPackage("KK Kundasang")).toBe("KK Kundasang");
    expect(shortPackage("General enquiries")).toBe("");
  });
  it("shows a month until a date is chosen", () => {
    const base = { destination: "General enquiries", package: "Yunnan", month: "2027-04", travellers: { adults: 2, children_with_bed: 1, children_no_bed: 0, children_bed_unknown: 0, infants: 0 } };
    expect(tripInfo({ key_details: base })).toMatchObject({ line: "Yunnan · Apr · 3 pax", when: "Apr 2027", chosen: null, travellers: "2 adults, 1 child with bed" });
    const trip = { group_id: "1", package: "Yunnan", start_date: "2027-04-08", end_date: "2027-04-16", airline: "AirAsia", available: 20, price_adult: 4190, price_adult_normal: 4390, total: 12770, checked_at: "2026-12-23T00:00:00Z" };
    expect(tripInfo({ key_details: { ...base, trip } })).toMatchObject({ line: "Yunnan · 8 Apr · 3 pax", when: "8–16 Apr 2027", chosen: { total: 12770, seats: 20 } });
  });
  it("is empty when nothing is known", () => { expect(tripInfo({ key_details: {} }).line).toBe(""); });
  it("spans months", () => { expect(rangeLabel("2027-05-25", "2027-06-02")).toBe("25 May – 2 Jun 2027"); });
});
