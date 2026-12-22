import { assertEquals } from "@std/assert";
import { totalFor, tripRecord } from "../ai/tools.ts";
import { activeDiscount, adultPrice } from "./discount.ts";

const S = { discount: { adult: 200, sabah: 100, until: "2026-12-31" } };
Deno.test("RM200 off an adult, RM100 for Sabah, until the end of 31 December in Malaysia", () => {
  const d = activeDiscount(S, new Date("2026-12-31T23:30:00+08:00"));
  assertEquals(adultPrice(4390, "35. CHINA - YUNNAN 2027", d), { price_adult: 4190, price_adult_normal: 4390, discount_per_adult: 200 });
  assertEquals(adultPrice(1649, "01. DOMESTIK - KK & KUNDASANG 2027", d).price_adult, 1549);
  assertEquals(adultPrice(1649, "02. SABAH - MABUL SEMPORNA 2026", d).price_adult, 1549);
  assertEquals(adultPrice(0, "X", d), { price_adult: 0 });
  assertEquals(activeDiscount(S, new Date("2027-01-01T00:10:00+08:00")), null);
  assertEquals(activeDiscount({}), null);
});

Deno.test("the total uses the prices of its own date", () => {
  const p = { price_adult: 4490, price_child_with_bed: 4690, price_child_no_bed: 4290, price_infant: 800 };
  assertEquals(totalFor({ adults: 2, children_with_bed: 1, children_no_bed: 0, children_bed_unknown: 0, infants: 1 }, p), 14470);
  assertEquals(totalFor({ adults: 2, children_bed_unknown: 1 }, p), null);
  assertEquals(totalFor({ adults: 2, children_no_bed: 1 }, { ...p, price_child_no_bed: null }), null);
});

Deno.test("the chosen date carries its own total", () => {
  const row = { group_id: "1", package: "Yunnan", start_date: "2027-04-08", end_date: "2027-04-16", airline: "AirAsia", available: 20, price_adult: 4190, price_adult_normal: 4390, price_child_with_bed: 4390, price_child_no_bed: 3990, price_infant: 800 };
  assertEquals(tripRecord(row, { adults: 2, children_with_bed: 1 }, "t").total, 12770);
  assertEquals(tripRecord(row, null, "t").total, null);
});
