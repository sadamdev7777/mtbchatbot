import { describe, expect, it } from "vitest";
import { countryOf, datesByMonth, describeItinerary, isCurrent, tourFromFile } from "./attach-menu";

describe("itinerary picker labels", () => {
  it("reads the tour out of a file name", () => {
    expect(tourFromFile("6H4M_BEIJING_TEMBOK_BESAR_CHINA_MUSIM_BUNGA__2027-03-24.pdf")).toBe("6H4M Beijing Tembok Besar China Musim Bunga");
  });
  it("names a whole-package file after the package", () => {
    const d = describeItinerary({ id: "1", destination: "Bali & Nusa Penida", file_name: "Bali_Nusa_Penida_2027-04-08.pdf", file_path: "c/itineraries/x.pdf", applies_to: "all" });
    expect(d).toMatchObject({ title: "Bali & Nusa Penida", detail: "All dates", filename: "Bali & Nusa Penida.pdf", mime: "application/pdf" });
  });
  it("names a per-tour file after the tour and shows its dates", () => {
    const d = describeItinerary({ id: "2", destination: "Beijing Tembok Besar", file_name: "5H3M_BEIJING_MUSIM_SEJUK__2027-01-09.pdf", file_path: "c/itineraries/y.pdf", applies_to: ["2027-01-16", "2027-01-09"] });
    expect(d.title).toBe("Beijing Tembok Besar");
    expect(d.detail).toBe("5H3M Beijing Musim Sejuk · 2 dates, 9 Jan 2027 to 16 Jan 2027");
    expect(d.filename).toBe("5H3M Beijing Musim Sejuk.pdf");
    expect(d.range).toBe("2 dates, 9 Jan 2027 to 16 Jan 2027");
  });
  it("groups the dates by month", () => {
    expect(datesByMonth(["2027-04-07", "2027-03-31", "2027-03-24"])).toEqual([["Mar 2027", ["24", "31"]], ["Apr 2027", ["7"]]]);
  });
  it("finds a package by its country in Malay or English", () => {
    expect(countryOf("Osaka & Tokyo").name).toBe("Japan");
    expect(countryOf("Osaka & Tokyo").words).toContain("jepun");
    expect(countryOf("Guilin & Yangshuo").words).toContain("cina");
    expect(countryOf("Spain, Morocco & Portugal").words).toMatch(/sepanyol.*|eropah/);
    expect(countryOf("KK Kundasang").name).toBe("Malaysia");
    expect(countryOf("Kashmir & Taj Mahal").name).toBe("India");
  });
  it("offers only itineraries for 2027 onward", () => {
    const f = (applies_to: unknown, file_name: string) => ({ id: "x", destination: "A", file_name, file_path: "p.pdf", applies_to });
    expect(isCurrent(f(["2026-11-01", "2026-12-20"], "A_2026-11-01.pdf"))).toBe(false);
    expect(isCurrent(f(["2026-12-20", "2027-01-09"], "A_2026-12-20.pdf"))).toBe(true);
    expect(isCurrent(f("all", "SABAH_4H3M-KK--KUNDASANG-2026-2027.pdf"))).toBe(true);
    expect(isCurrent(f("all", "Bali_2026-05-01.pdf"))).toBe(false);
    expect(isCurrent(f("all", "itinerary.pdf"))).toBe(true);
  });
});
