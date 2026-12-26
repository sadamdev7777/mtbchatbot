import { assert, assertEquals } from "@std/assert";
import { bookingForCustomer, depositDeadline, holdHours, longDateMs, mustPayInFull } from "./deposit.ts";

Deno.test("hold time by the day the form was sent", () => {
  // 21 Dec 2026 is a Monday
  assertEquals(["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"].map(holdHours), [48, 48, 48, 48, 72, 72, 48]);
  assertEquals(longDateMs(depositDeadline("2026-12-26")), "Selasa, 29 Disember 2026");
  assertEquals(depositDeadline("2026-12-30"), "2027-01-01");
});

Deno.test("under 45 days the full amount is due", () => {
  assert(mustPayInFull("2027-02-09", "2026-12-27")); // 44 days
  assert(!mustPayInFull("2027-02-10", "2026-12-27")); // 45 days
});

const B = { order_code: "ABC123XY", status: "lock_seat", departure_date: "2027-05-19", created_at: "2026-12-26" };
const bank = { bank: "Bank", name: "MTB", number: "1" };

Deno.test("an unpaid booking gives the invoice, the amount and the last day", () => {
  const r = bookingForCustomer([B], "2026-12-27", { pax: 2, depositPerPerson: 500, bank });
  assertEquals([r.invoice_url, r.pay_now, r.deposit_total, r.pay_by, r.hold_note], ["https://app.travelcrm.co/order-invoice/ABC123XY", "deposit", 1000, "Selasa, 29 Disember 2026", undefined]);
});

Deno.test("no account, a late one, a double, a near trip, a paid one and none", () => {
  assert("bank_note" in bookingForCustomer([B], "2026-12-27", { pax: 1, depositPerPerson: 500 }));
  assert("hold_note" in bookingForCustomer([B], "2026-12-30", { bank }));
  assert("duplicate_note" in bookingForCustomer([B, { ...B, order_code: "Z" }], "2026-12-27", { bank }));
  const near = bookingForCustomer([{ ...B, departure_date: "2027-01-15" }], "2026-12-27", { pax: 2, depositPerPerson: 300, bank });
  assertEquals([near.pay_now, near.deposit_total], ["full_payment", undefined]);
  assertEquals(bookingForCustomer([{ ...B, status: "paid_deposit" }], "2026-12-27").status, "paid_deposit");
  assertEquals(bookingForCustomer([{ ...B, status: "cancelled" }], "2026-12-27").found, false);
});

Deno.test("a paid booking tells what is received and the last day for the balance, never the balance itself", () => {
  const r = bookingForCustomer([{ ...B, status: "paid_deposit" }], "2026-12-27", { pax: 2, paid: 1000, bank });
  assertEquals([r.status, r.paid_so_far, r.balance_due_by, "deposit_total" in r], ["paid_deposit", 1000, "Ahad, 4 April 2027", false]);
  assertEquals("balance_due_by" in bookingForCustomer([{ ...B, status: "full_payment" }], "2026-12-27"), false);
  // an old trip does not answer for a new one
  assertEquals(bookingForCustomer([{ ...B, status: "full_payment", departure_date: "2026-05-01" }], "2026-12-27").found, false);
});
