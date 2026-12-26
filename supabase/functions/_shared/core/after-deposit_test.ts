import { assert, assertEquals } from "@std/assert";
import { balanceDue, balanceReminder, depositReminder, holdMoments, type PaidTrip, paymentReceived } from "./after-deposit.ts";

const T: PaidTrip = { code: "ABC123XY", package: "Yunnan", departure: "2027-05-19", pax: 3, abroad: true, full: false, paid: 1500 };

Deno.test("after a deposit: thanks, invoice, every passport, and the last day for the balance", () => {
  const m = paymentReceived(T, "2026-12-28");
  assertEquals(balanceDue("2027-05-19"), "2027-04-04");
  for (const x of ["deposit RM1,500", "order-invoice/ABC123XY", "salinan passport semua 3 peserta", "Ahad, 4 April 2027"]) assert(m.includes(x), x);
});

Deno.test("the IC instead of the passport for a trip in Malaysia, no balance once all is paid or its last day has passed", () => {
  assert(!/passport/i.test(paymentReceived({ ...T, abroad: false }, "2026-12-28")));
  const full = paymentReceived({ ...T, full: true, paid: 13770 }, "2026-12-28");
  assert(full.includes("bayaran penuh RM13,770") && !full.includes("Baki"));
  assert(!paymentReceived(T, "2027-04-05").includes("Baki"));
});

Deno.test("the reminder names the day and never an amount", () => {
  const m = balanceReminder(T);
  assert(m.includes("*Ahad, 4 April 2027*") && !/RM\s?\d/.test(m));
});

Deno.test("an unpaid booking is reminded the morning before the last day, and staff hear the morning after", () => {
  // form on Saturday 26 Dec: held until Tuesday 29 Dec
  const m = holdMoments("2026-12-26");
  assertEquals([m.remind.toISOString(), m.late.toISOString()], ["2026-12-28T02:00:00.000Z", "2026-12-30T02:00:00.000Z"]);
  const t = { code: "ABC123XY", package: "Yunnan", departure: "2027-05-19", bookedOn: "2026-12-26", amount: 1000, full: false };
  const text = depositReminder(t, null);
  assert(text.includes("Deposit RM1,000") && text.includes("*Selasa, 29 Disember 2026*") && !text.includes("Bank"));
  assert(depositReminder({ ...t, full: true, amount: null }, { bank: "Bank X", name: "N", number: "1" }).includes("Bayaran penuh untuk Yunnan"));
});
