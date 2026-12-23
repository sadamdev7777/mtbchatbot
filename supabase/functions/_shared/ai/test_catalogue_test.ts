import { assert, assertEquals } from "@std/assert";
import { dateRange, fillScenario, testCatalogue } from "./test-catalogue.ts";

const row = (id: string, start: string, available = 3) => ({ group_id: id, product_id: "274", product_name: "YUNNAN", destination: "YUNNAN", start_date: start, end_date: start.slice(0, 8) + "28",
  price_adult: 4690, price_child: 4690, price_infant: 800, price_child_no_bed: 4390, available, deposit: 500 });
const live = (rows: any[]) => ({ mode: "real", searchProducts: () => Promise.resolve({ rows, total: rows.length, exactMatches: rows.length }), getProduct: () => Promise.resolve(null) }) as any;
const NOW = Date.parse("2026-12-24T00:00:00Z");

Deno.test("dates read as MTB writes them", () => {
  assertEquals(dateRange("2027-04-08", "2027-04-16"), "8–16 April 2027");
  assertEquals(dateRange("2027-03-29", "2027-04-04"), "29 Mac – 4 April 2027");
});

Deno.test("uses the package's own dates, with one date at 8 seats", async () => {
  const c = (await testCatalogue(live([row("a", "2027-01-05"), row("b", "2027-04-08"), row("c", "2027-04-15"), row("d", "2027-04-15"), row("e", "2027-05-02")]), ["274"], NOW))!;
  assertEquals(c.vars, { month: "April 2027", date: "15–28 April 2027", child_no_bed: "4,390" });
  const april = await c.tb.searchProducts({ product_ids: ["274"], month: "2027-04", pax: 9 });
  assertEquals(april.rows.map((r) => [r.group_id, r.available]), [["b", 20], ["c", 8]]);
  assertEquals(april.exactMatches, 1);
});

Deno.test("no package or no dates: nothing to test with", async () => {
  assertEquals(await testCatalogue(live([]), ["274"], NOW), null);
  assertEquals(await testCatalogue(live([row("b", "2027-04-08")]), [], NOW), null);
});

Deno.test("placeholders are filled, and a scenario without a value is left out", () => {
  const s = { customer_messages: ["Nak {date}"], rubric: "gives {child_no_bed}", checks: { must_include_any: ["{child_no_bed}"], max_rows: 8 } };
  assertEquals(fillScenario(s, { date: "8 April", child_no_bed: "4,390" }), { customer_messages: ["Nak 8 April"], rubric: "gives 4,390", checks: { must_include_any: ["4,390"], max_rows: 8 } });
  assertEquals(fillScenario(s, { date: "8 April" }), null);
  assert(fillScenario({ ...s, rubric: "", checks: {} }, { date: "x" }));
});
