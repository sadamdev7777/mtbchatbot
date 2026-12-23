import { assertEquals } from "@std/assert";
import { totalFor, tripRecord } from "../ai/tools.ts";
import { summarisePackages } from "../providers/travelboost.ts";
import { bestGroupPerDate, toProductDates } from "../providers/travelcrm.ts";
import { amountOff, offer } from "./discount.ts";

const UNTIL = { YES2026: "2026-12-31" };
const now = new Date("2026-12-23T12:00:00+08:00");
const yunnan = { price_adult: 4390, price_single: 5190, discount: 300, promo_seats: 11, campaign: "YES2026" };

Deno.test("the discount is the one TravelCRM gives for the date", () => {
  assertEquals(offer(yunnan, UNTIL, now), { price_adult: 4090, price_adult_normal: 4390, discount_per_adult: 300, promo_seats_left: 11, promo_until: "2026-12-31" });
  assertEquals(offer({ price_adult: 1499 }, UNTIL, now), { price_adult: 1499 });
  assertEquals(offer({ ...yunnan, promo_seats: 0 }, UNTIL, now), { price_adult: 4390 });
  assertEquals(offer({ ...yunnan, campaign: "NEW" }, UNTIL, now).promo_until, undefined);
});

Deno.test("a campaign ends at the end of its last day in Malaysia", () => {
  assertEquals(amountOff(yunnan, UNTIL, new Date("2026-12-31T23:30:00+08:00")), 300);
  assertEquals(amountOff(yunnan, UNTIL, new Date("2027-01-01T00:10:00+08:00")), 0);
});

// The totals TravelCRM's own quote gave on 23 Dec 2026.
Deno.test("totals match TravelCRM's quotes", () => {
  const p = { price_child_with_bed: 4390, price_child_no_bed: 3990, price_infant: 800 };
  assertEquals(totalFor({ adults: 2, children_with_bed: 1 }, { ...offer(yunnan, UNTIL, now), ...p }), 12570);
  const may = { price_adult: 4690, discount: 300, campaign: "YES2026" };
  assertEquals(totalFor({ adults: 2 }, { ...offer({ ...may, promo_seats: 1 }, UNTIL, now), ...p }), 9080);
  assertEquals(totalFor({ adults: 2 }, { ...offer({ ...may, promo_seats: 0 }, UNTIL, now), ...p }), 9380);
  assertEquals(totalFor({ adults: 2, children_bed_unknown: 1 }, { price_adult: 4390, ...p }), null);
  assertEquals(totalFor({ adults: 2, children_no_bed: 1 }, { price_adult: 4390, ...p, price_child_no_bed: null }), null);
});

Deno.test("the chosen date carries its total and promo", () => {
  const row = { group_id: "1", package: "Yunnan", start_date: "2027-04-08", end_date: "2027-04-16", airline: "AirAsia", available: 20, ...offer(yunnan, UNTIL, now), price_child_with_bed: 4390, price_child_no_bed: 3990, price_infant: 800 };
  const t = tripRecord(row, { adults: 2, children_with_bed: 1 }, "t");
  assertEquals([t.total, t.promo_until, tripRecord(row, null, "t").total], [12570, "2026-12-31", null]);
});

Deno.test("the cheaper group after discount wins a date, and the package's lowest price", () => {
  const g = (id: number, adult: number, discount: number, promoSeats: number, date = "2030-04-08") => ({ id, code: "9H7M YUNNAN", departureDate: date, price: { adult, discount }, promoSeats, promoCampaign: discount ? "YES2026" : null, capacity: 24, available: 20 });
  const rows = toProductDates([{ id: 1, name: "YUNNAN", code: "X", groups: [g(1, 4390, 0, 0), g(2, 4490, 300, 5), g(3, 4290, 300, 0, "2030-05-01")] }]);
  assertEquals(bestGroupPerDate(rows, 2).map((r) => r.group_id), ["2", "3"]);
  assertEquals(summarisePackages(rows)[0].cheapest?.group_id, "2");
});
