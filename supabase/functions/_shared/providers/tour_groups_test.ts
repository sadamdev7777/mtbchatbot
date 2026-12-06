import { assertEquals } from "@std/assert";
import { airlineName, bestGroupPerDate, tourName } from "./travelcrm.ts";
import type { ProductDate } from "./travelboost.ts";

const row = (o: Partial<ProductDate>): ProductDate => ({ group_id: "1", product_id: "341", product_name: "KK", destination: "4H3M KK & KUNDASANG", start_date: "2027-08-28", end_date: "2027-08-31", price_adult: 1499, price_child: 1499, price_infant: 150, available: 10, deposit: 300, ...o });

Deno.test("group labels are not part of the tour name", () => {
  assertEquals(tourName("4H3M KK & KUNDASANG GROUP 🅰️"), "4H3M KK & KUNDASANG");
  assertEquals(tourName("4H3M KK & KUNDASANG  GROUP 🅱️"), "4H3M KK & KUNDASANG");
  assertEquals(tourName("6H4M - SHANGHAI DISNEYLAND (MUSIM BUNGA)"), "6H4M SHANGHAI DISNEYLAND (MUSIM BUNGA)");
  assertEquals(tourName("9H7M TURKIYE CLASSIC (MUSIM BUNGA)"), "9H7M TURKIYE CLASSIC (MUSIM BUNGA)");
});

Deno.test("two groups on one date: the cheapest that fits the party", () => {
  const a = row({ group_id: "A", destination: "4H3M KK & KUNDASANG GROUP 🅰️", price_adult: 1499, available: 3 });
  const b = row({ group_id: "B", destination: "4H3M KK & KUNDASANG GROUP 🅱️", price_adult: 1599, available: 12 });
  assertEquals(bestGroupPerDate([a, b], 2).map((r) => r.group_id), ["A"]); // both fit: cheaper
  assertEquals(bestGroupPerDate([a, b], 4).map((r) => r.group_id), ["B"]); // only B has room
  assertEquals(bestGroupPerDate([a, b], 20).map((r) => r.group_id), ["B"]); // neither fits: most seats
});

Deno.test("different tours on the same date stay separate", () => {
  const classic = row({ group_id: "C", product_id: "283", destination: "9H7M TURKIYE CLASSIC (MUSIM BUNGA)", start_date: "2027-03-26" });
  const explore = row({ group_id: "E", product_id: "283", destination: "9H7M EKSPLORASI TURKIYE EMIRATES (MUSIM BUNGA)", start_date: "2027-03-26" });
  assertEquals(bestGroupPerDate([classic, explore], 2).length, 2);
});

Deno.test("airline from TravelCRM's logo file", () => {
  assertEquals(airlineName("https://app.travelcrm.co/assets/airlines/air-asia-x.svg"), "AirAsia X");
  assertEquals(airlineName("https://app.travelcrm.co/assets/airlines/emirates.svg"), "Emirates");
  assertEquals(airlineName("https://app.travelcrm.co/assets/airlines/some-new-air.svg"), "Some New Air");
  assertEquals(airlineName(null), undefined);
});
