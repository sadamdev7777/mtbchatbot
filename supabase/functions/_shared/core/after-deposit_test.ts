import { assert, assertEquals } from "@std/assert";
import { balanceDue, balanceReminder, type PaidTrip, paymentReceived } from "./after-deposit.ts";

const T: PaidTrip = { code: "ABC123XY", package: "Yunnan", departure: "2027-05-19", pax: 3, abroad: true, full: false, paid: 1500 };

Deno.test("after a deposit: thanks, invoice, every passport, and the last day for the balance", () => {
  const m = paymentReceived(T, "2026-12-28");
  assertEquals(balanceDue("2027-05-19"), "2027-04-04");
  for (const x of ["deposit RM1,500", "order-invoice/ABC123XY", "salinan passport semua 3 peserta", "Ahad, 4 April 2027"]) assert(m.includes(x), x);
});

Deno.test("no passport for a trip in Malaysia, no balance once all is paid or its last day has passed", () => {
  assert(!/passport/i.test(paymentReceived({ ...T, abroad: false }, "2026-12-28")));
  const full = paymentReceived({ ...T, full: true, paid: 13770 }, "2026-12-28");
  assert(full.includes("bayaran penuh RM13,770") && !full.includes("Baki"));
  assert(!paymentReceived(T, "2027-04-05").includes("Baki"));
});

Deno.test("the reminder names the day and never an amount", () => {
  const m = balanceReminder(T);
  assert(m.includes("*Ahad, 4 April 2027*") && !/RM\s?\d/.test(m));
});
