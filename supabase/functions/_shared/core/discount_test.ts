import { assertEquals } from "@std/assert";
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
