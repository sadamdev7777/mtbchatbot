import { assertEquals, assertRejects } from "@std/assert";
import { daysFrom, matchesDestination, toProductDates, TravelCrmSource } from "./travelcrm.ts";
import { summarisePackages } from "./travelboost.ts";

const nextYear = new Date().getUTCFullYear() + 1;
const feed = [
  { id: 7, name: "01. DOMESTIK - KK & KUNDASANG 2027", code: "JHWIH", deposit: 300, groups: [
    { id: 4322, code: "4H3M KK & KUNDASANG", departureDate: `${nextYear}-03-19`, price: { adult: 1499, children: 1499, infant: 150 }, capacity: 20, available: 15, bookingUrl: "https://tc.my/b/4322" },
    { id: 4323, code: "4H3M KK & KUNDASANG", departureDate: `${nextYear}-03-25`, price: { adult: 1499 }, capacity: 20, available: 2, bookingUrl: "https://tc.my/b/4323" },
  ] },
  { id: 9, name: "TURKIYE 10D8N", code: "TRK", deposit: 1000, groups: [
    { id: 5001, code: "10D8N TURKIYE", departureDate: `${nextYear}-03-10`, price: { adult: 5999 }, capacity: 30, available: 30 },
  ] },
];
const fakeFetch = (() => Promise.resolve(new Response(JSON.stringify(feed), { status: 200 }))) as typeof fetch;

Deno.test("travelcrm: reads days from 4H3M and 10D8N codes", () => {
  assertEquals(daysFrom("4H3M KK & KUNDASANG"), 4);
  assertEquals(daysFrom("10D8N TURKIYE"), 10);
  assertEquals(daysFrom("no code"), 1);
});

Deno.test("travelcrm: destination matches every word, ignoring &", () => {
  assertEquals(matchesDestination("KK Kundasang", "01. DOMESTIK - KK & KUNDASANG 2027"), true);
  assertEquals(matchesDestination("KK Kundasang", "TURKIYE 10D8N"), false);
});

Deno.test("travelcrm: search by agent destination, month and pax; enough seats first", async () => {
  const crm = new TravelCrmSource("https://tc.my", fakeFetch);
  const r = await crm.searchProducts({ destination: "KK Kundasang", product_ids: ["tb-kk-kundasang"], month: `${nextYear}-03`, pax: 4 });
  assertEquals(r.total, 2);
  assertEquals(r.exactMatches, 1);
  assertEquals(r.rows.map((x) => x.group_id), ["4322", "4323"]);
  assertEquals(r.rows[0].end_date, `${nextYear}-03-22`);
  assertEquals(r.rows[0].deposit, 300);
});

Deno.test("travelcrm: lock link is the date's booking page; payments stay in TravelCRM", async () => {
  const crm = new TravelCrmSource("https://tc.my", fakeFetch);
  assertEquals((await crm.createLockLink({ group_id: "4322" })).url, "https://tc.my/b/4322");
  await assertRejects(() => crm.createLockLink({ group_id: "5001" }));
  await assertRejects(() => crm.recordPayment());
  assertEquals(await crm.getBooking(), null);
});

Deno.test("TravelCRM: rate-limited fetch falls back to the stored list; a fresh stored list skips the fetch", async () => {
  const list = [{ id: 1, name: "Test", groups: [] }];
  const stored = { data: list, fetched_at: new Date(Date.now() - 60 * 60_000).toISOString() };
  const store = { get: () => Promise.resolve(stored), set: () => Promise.resolve() };
  let calls = 0;
  const limited = (() => { calls++; return Promise.resolve(new Response("Too Many Attempts.", { status: 429 })); }) as unknown as typeof fetch;
  const crm = new TravelCrmSource("https://rate.limited", limited, store);
  const r = await crm.searchProducts({ destination: "zzz" });
  if (calls !== 2) throw new Error(`expected one retry, got ${calls} calls`);
  if (!Array.isArray(r.rows)) throw new Error("no rows array");

  let fetched = 0;
  const fresh = { get: () => Promise.resolve({ data: list, fetched_at: new Date().toISOString() }), set: () => Promise.resolve() };
  const crm2 = new TravelCrmSource("https://fresh.cache", (() => { fetched++; return Promise.resolve(new Response("[]")); }) as unknown as typeof fetch, fresh);
  await crm2.searchProducts({ destination: "zzz" });
  if (fetched !== 0) throw new Error("fresh stored list should skip the fetch");
});

Deno.test("travelcrm: the full price table comes through; missing prices stay absent", () => {
  const rows = toProductDates([{ id: 7, name: "KK & KUNDASANG", code: "JHWIH", deposit: 300, groups: [
    { id: 1, code: "4H3M KK & KUNDASANG", departureDate: "2027-01-08", price: { adult: 1499, children: 1499, childrenNoBed: 1199, infant: 150, single: 1699 }, capacity: 20, available: 12 },
    { id: 2, code: "4H3M KK & KUNDASANG", departureDate: "2027-01-15", price: { adult: 1499 }, capacity: 20, available: 13 },
  ] }]);
  assertEquals([rows[0].price_adult, rows[0].price_child, rows[0].price_child_no_bed, rows[0].price_single, rows[0].price_infant], [1499, 1499, 1199, 1699, 150]);
  assertEquals([rows[1].price_child_no_bed, rows[1].price_single], [undefined, undefined]);
});

Deno.test("travelcrm: package list has one line per package with future dates only", async () => {
  const crm = new TravelCrmSource("https://tc.my", fakeFetch);
  const list = await crm.listPackages();
  assertEquals(list.map((p) => [p.name, p.upcoming_dates, p.price_adult_from]), [["01. DOMESTIK - KK & KUNDASANG 2027", 2, 1499], ["TURKIYE 10D8N", 1, 5999]]);
  assertEquals(summarisePackages([{ group_id: "1", product_id: "9", product_name: "OLD", destination: "OLD", start_date: "2020-01-01", end_date: "2020-01-04", price_adult: 1, price_child: 1, price_infant: 0, available: 5, deposit: 0 }]), []);
});
