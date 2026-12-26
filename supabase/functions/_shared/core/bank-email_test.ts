import { assert, assertEquals } from "@std/assert";
import { autoVerify } from "./rules.ts";
import { parseBankEmail } from "../payments.ts";
import { cameFrom, extractText } from "../providers/others.ts";

// Same shape as Maybank's real email; invented numbers.
const HEAD = (bank: string) => `Received: from nova.example.my\r\n by nova.example.my with LMTP\r\n id x; Sat, 26 Dec 2026 16:33:14 +0800\r\nReceived: from out1.antispamcloud.com ([10.0.0.1]:41924)\r\n by nova.example.my with esmtps\r\nReceived: from ${bank}\r\n by mx3.antispamcloud.com with esmtps\r\nReceived: from mail5.maybank.com by forged.example\r\nContent-Type: text/html; charset=utf-8\r\nFrom: m2u@maybank.com.my\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n`;
const REAL = HEAD("mail5.maybank.com ([10.0.0.2] helo=ms2.maybank.com)");
const BODY = "<p>Hi COMPANY,</p><p>You have received RM 1,890.00 in your account ***1234 on 6 Dec =\r\n2026 16:32:22. Please log in.</p>";
const parse = () => parseBankEmail({ raw_id: "x", from: "m2u@maybank.com.my", subject: "You've received money in your Maybank account", received_at: "2026-12-06T08:33:14Z", text: extractText(REAL + BODY) });

Deno.test("Maybank email: amount, moment and account; no name or reference", () => {
  const f = parse();
  assertEquals([f.amount, f.date, f.time, f.accountTail, f.reference, f.senderName], [1890, "2026-12-06", "16:32:22", "1234", null, null]);
});

Deno.test("only email handed over by the bank's own server counts", () => {
  assert(cameFrom(REAL + BODY, "maybank.com.my"));
  assert(!cameFrom(HEAD("evil.example ([10.0.0.9])") + BODY, "maybank.com.my"));
  assert(!cameFrom(HEAD("[10.0.0.9] (helo=mail5.maybank.com)") + BODY, "maybank.com.my"));
  assert(!cameFrom(HEAD("notmaybank.com ([10.0.0.9])") + BODY, "maybank.com.my"));
  assert(!cameFrom("Received: from evil.example ([1.1.1.1]) by nova.example.my with esmtps\r\n" + REAL.slice(REAL.indexOf("Received: from out1")) + BODY, "maybank.com.my"));
});

Deno.test("without a name, the time must match within 3 minutes", () => {
  const inv = { amount: 1890, bookingRef: "ABC", leadGuestName: "Ali" };
  const rc = { amount: 1890, date: "2026-12-06", reference: "77", sender: "SITI", editedSuspect: false };
  const ok = (time: string | null, date = "2026-12-06") => autoVerify(inv, { ...rc, time, date }, parse(), ["m2u@maybank.com.my"]).ok;
  assertEquals([ok("16:32"), ok("16:32:21"), ok("16:35:00"), ok("16:36:00"), ok("04:32"), ok(null), ok("16:32", "2026-12-05")], [true, true, true, false, false, false, false]);
});
