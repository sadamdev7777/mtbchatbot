import { assert, assertEquals } from "@std/assert";
import { nameKey, passportLine, passportsLeft, received, runsOutEarly } from "./passport.ts";
import { balanceReminder, paymentReceived } from "./after-deposit.ts";

Deno.test("the same person sent twice is one passport", () => {
  assertEquals(nameKey("AHMAD BIN CONTOH"), nameKey("Ahmad  Contoh"));
  assert(nameKey("SITI BINTI CONTOH") !== nameKey("AHMAD BIN CONTOH"));
});
Deno.test("a passport must last six months after departure", () => {
  assertEquals([runsOutEarly("2027-11-18", "2027-05-19"), runsOutEarly("2027-11-19", "2027-05-19"), runsOutEarly("2028-02-29", "2027-08-31"), runsOutEarly(null, "2027-05-19")], [true, false, false, false]);
});
Deno.test("what is still missing", () => {
  const c = { need: "passport" as const, pax: 4, received: 2, unclear: 0, done: false };
  assertEquals([passportsLeft(c), passportsLeft({ ...c, received: 5 }), passportsLeft({ ...c, done: true }), passportsLeft({ ...c, pax: null })], [2, 0, 0, null]);
  assert(passportLine(c, null).includes("2 of 4 received, 2 still to come"));
  assert(passportLine(c, { passports: 1, unclear: 1 }).includes("NOT clear"));
  assert(passportLine({ ...c, pax: null }, null).includes("do not say how many"));
});
Deno.test("messages ask only for what is missing", () => {
  const T = { code: "ABC123XY", package: "Yunnan", departure: "2027-05-19", pax: 4, abroad: true, full: false, paid: 1500 };
  assert(balanceReminder({ ...T, passportsLeft: 2 }).includes("2 lagi salinan passport"));
  assert(!/passport/i.test(balanceReminder({ ...T, passportsLeft: 0 })));
  assert(paymentReceived({ ...T, passportsLeft: 4 }, "2026-12-28").includes("semua 4 peserta"));
  assert(paymentReceived({ ...T, passportsLeft: 1 }, "2026-12-28").includes("1 lagi salinan passport"));
  assert(!/passport/i.test(paymentReceived({ ...T, passportsLeft: 0 }, "2026-12-28")));
});
Deno.test("abroad only passports count; in Malaysia the IC does, and a foreigner's passport", () => {
  const l = [{ doc_type: "passport" as const, name_key: "ahmad", readable: true }, { doc_type: "ic" as const, name_key: "ic:ahmad", readable: true }, { doc_type: "ic" as const, name_key: "ic:siti", readable: true }, { doc_type: "ic" as const, name_key: "unclear:x:0", readable: false }];
  assertEquals([received(l, "passport"), received(l, "ic")], [1, 2]);
  assert(passportLine({ need: "ic", pax: 3, received: 2, unclear: 0, done: false }, null).startsWith("IC COPIES: 2 of 3"));
});
Deno.test("a trip in Malaysia asks for the IC and says why", () => {
  const T = { code: "ABC123XY", package: "KK Kundasang", departure: "2027-05-19", pax: 3, abroad: false, full: false, paid: 600 };
  const m = paymentReceived(T, "2026-12-28");
  for (const x of ["salinan IC (bahagian depan) semua 3 peserta", "nama penuh dan no. IC", "tiket"]) assert(m.includes(x), x);
  assert(!/passport/i.test(m) && !/salinan IC/.test(paymentReceived({ ...T, passportsLeft: 0 }, "2026-12-28")));
  assert(balanceReminder({ ...T, passportsLeft: 1 }).includes("1 lagi salinan IC"));
});
