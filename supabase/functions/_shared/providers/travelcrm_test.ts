import { assertEquals, assertRejects } from "@std/assert";
import { daysFrom, matchesDestination, TravelCrmSource } from "./travelcrm.ts";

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
