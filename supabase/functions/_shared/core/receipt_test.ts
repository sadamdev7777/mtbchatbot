import { assertEquals } from "@std/assert";
import { type EarlierReceipt, receiptProblems, recheckDue } from "./receipt.ts";

const R = { amount: 1000, date: "2026-12-28", reference: "M2U-123 456 789", sender: "Ali", recipient_account: "XXXX1234", editedSuspect: false };
const O = { expected: 1000, account: "9999 0000 1234", bookedOn: "2026-12-27", today: "2026-12-28", earlier: [] as EarlierReceipt[] };
const old: EarlierReceipt = { booking_ref: "ABC", receipt_amount: "1000.00", receipt_date: "2026-12-28", receipt_reference: "m2u123456789", receipt_sender: "ALI" };

Deno.test("a good receipt has nothing to report, also when more than the deposit is paid", () => {
  assertEquals(receiptProblems(R, O), []);
  assertEquals(receiptProblems({ ...R, amount: 5000 }, O), []);
});

Deno.test("the same receipt twice, by reference or by amount, day and sender", () => {
  assertEquals(receiptProblems(R, { ...O, earlier: [old] }), ["This receipt was sent before for ABC"]);
  assertEquals(receiptProblems({ ...R, reference: null }, { ...O, earlier: [old] }), ["This receipt was sent before for ABC"]);
  assertEquals(receiptProblems({ ...R, reference: "OTHER99999" }, { ...O, earlier: [old] }), []);
});

Deno.test("wrong account, too little, wrong dates, edited, unreadable", () => {
  assertEquals(receiptProblems({ ...R, recipient_account: "****9876" }, O), ["Paid to an account that is not ours"]);
  assertEquals(receiptProblems({ ...R, amount: 500 }, O), ["RM500 is less than the RM1,000 deposit"]);
  assertEquals(receiptProblems({ ...R, date: "2026-12-30" }, O), ["The receipt is dated in the future"]);
  assertEquals(receiptProblems({ ...R, date: "2026-11-01" }, O), ["The receipt is older than the booking (2026-12-27)"]);
  assertEquals(receiptProblems({ ...R, amount: null, editedSuspect: true, edited_reasons: ["two fonts"] }, O), ["The amount cannot be read", "May be edited: two fonts"]);
});

Deno.test("the bank inbox is looked at again 5, 30 and 120 minutes after a receipt only", () => {
  const at = "2026-12-27T03:00:20Z";
  const due = Array.from({ length: 200 }, (_, m) => m).filter((m) => recheckDue(at, new Date(Date.parse("2026-12-27T03:00:30Z") + m * 60_000)));
  assertEquals(due, [5, 30, 120]);
});
