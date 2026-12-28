import { describe, expect, it } from "vitest";
import { holdText, type MorningData, planFor, topTrips, tripName } from "@/lib/morning";

const base: MorningData = { day: "2026-12-27", new_customers: 5, promo_ends: "2026-12-31", forms: { customers: 1, pax: 2, value: 100 }, paid: { customers: 0, value: 0 }, paid_month: { customers: 1, value: 50 },
  waiting: [{ trip: "A", pax: 1, value: 100, booked_on: "2026-12-23", hold_until: "2026-12-25" }, { trip: "B", pax: 1, value: 50, booked_on: "2026-12-28", hold_until: "2026-12-30" }],
  trips: [], people: [{ temp: "HOT", has_form: true }, { temp: "HOT" }, { temp: "WARM" }, { temp: "NEW" }] };
describe("morning report", () => {
  it("plans the closest to money first and leaves out empty groups", () => {
    const p = planFor(base, "2026-12-28", (n) => `RM${n}`);
    expect(p.map((r) => [r.key, r.n])).toEqual([["waiting", 2], ["HOT", 2], ["WARM", 1]]);
    expect([p[0].fact, p[0].todo, p[1].fact, p[2].todo]).toEqual(["RM150", "Call them today. One seat hold has already ended.", "1 has the form", "Remind them the promo price ends in 3 days."]);
  });
  it("does not mention a promo that is far away or over", () => {
    expect(planFor({ ...base, promo_ends: null }, "2026-12-28", String).at(-1)!.todo).toBe("Answer their last question and offer a date.");
  });
  it("drops the number of days from a trip name", () => {
    expect([tripName("6H4M Korea Musim Bunga"), tripName(null)]).toEqual(["Korea Musim Bunga", "No trip chosen yet"]);
  });
  it("names the hold and groups the small trips", () => {
    expect([holdText("2026-12-27", "2026-12-28"), holdText("2026-12-28", "2026-12-28"), holdText("2026-12-29", "2026-12-28")]).toEqual(["Hold ended", "Ends today", "Ends 29 Dec"]);
    expect(topTrips([{ trip: "Korea", n: 3 }, { trip: "Japan", n: 2 }, { trip: null, n: 4 }, { trip: "Taiwan", n: 1 }], 2)).toEqual([{ name: "Korea", n: 3 }, { name: "Japan", n: 2 }, { name: "Other trips", n: 5, rest: true }]);
  });
});
