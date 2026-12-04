import { describe, expect, it } from "vitest";
import { destinationFromPackage, keywordsFromDestination } from "@/lib/packages";

describe("package names", () => {
  it("turns a CRM package name into a destination", () => {
    expect(destinationFromPackage("01. DOMESTIK - KK & KUNDASANG 2027")).toBe("KK & Kundasang");
    expect(destinationFromPackage("TURKIYE CLASSIC 2027")).toBe("Turkiye Classic");
    expect(destinationFromPackage("13. VIETNAM - HANOI, SAPA & HALONG BAY")).toBe("Hanoi, Sapa & Halong Bay");
  });
  it("suggests router keywords", () => {
    expect(keywordsFromDestination("KK & Kundasang")).toEqual(["kk", "kundasang"]);
    expect(keywordsFromDestination("Hanoi, Sapa & Halong Bay")).toEqual(["hanoi", "sapa", "halong", "bay"]);
  });
});
