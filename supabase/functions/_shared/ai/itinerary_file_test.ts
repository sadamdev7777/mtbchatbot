import { assert, assertEquals } from "@std/assert";

Deno.test("itinerary file name shown to the customer", async () => {
  const { itineraryFileName } = await import("./tools.ts");
  assertEquals(itineraryFileName("KK & Kundasang", "pdf"), "KK & Kundasang.pdf");
  assertEquals(itineraryFileName(null, "pdf"), "Itinerari.pdf");
  assertEquals(itineraryFileName("Hanoi / Sapa", "docx"), "Hanoi Sapa.docx");
});

Deno.test("package name as a customer should see it", async () => {
  const { customerPackageName } = await import("./tools.ts");
  assertEquals(customerPackageName("33. CHINA - GUILIN & YANGSHUO 2027"), "Guilin & Yangshuo");
  assertEquals(customerPackageName("01. DOMESTIK - KK & KUNDASANG 2027"), "KK & Kundasang");
  assertEquals(customerPackageName("19.1 JEPUN - 7H5M TOKYO & MT FUJI (OD) 2027"), "7H5M Tokyo & MT Fuji (OD)");
  assertEquals(customerPackageName("24. 6H4M SALAM TAIWAN (1 DAY FREE AND EASY)"), "6H4M Salam Taiwan (1 Day Free And Easy)");
});

import { malaysianWords, mergeReplies, sameMessage, splitReplies } from "./prompt.ts";

Deno.test("a turn never says the same thing twice", () => {
  const a = "Baik tuan Lan, tak apa, sila bincang dulu dengan family. Tarikh bulan Mei 2027 cuti sekolah tu masih ada seat untuk 4 orang.";
  const b = "Baik tuan Lan, boleh bincang dulu dengan family. Seat bulan Mei 2027 untuk 4 orang masih ada.";
  const c = "Bila dah sedia, tuan beritahu tarikh pilihan dan saya boleh lock seat. Tuan nak saya hantar jadual perjalanan pakej Jepun tu dulu?";
  assert(sameMessage(a, b));
  assert(!sameMessage(a, c));
  assertEquals(splitReplies(`${a}\n---\n${b}\n---\n${c}`), [a, c]);
});

Deno.test("MTB says lock seat", () => {
  assertEquals(malaysianWords("Boleh saya kunci seat untuk 4 orang?"), "Boleh saya lock seat untuk 4 orang?");
  assertEquals(malaysianWords("Kunci seat sekarang, seat dikunci 24 jam."), "Lock seat sekarang, seat di-lock 24 jam.");
  assertEquals(malaysianWords("kunci pintu"), "kunci pintu");
});

Deno.test("one reply is one message; a really long one is two", () => {
  assertEquals(mergeReplies(["a", "b", "c"]), ["a\n\nb\n\nc"]);
  assertEquals(mergeReplies([]), []);
  const long = ["x".repeat(500), "y".repeat(400), "z".repeat(300)];
  assertEquals(mergeReplies(long), [long[0], `${long[1]}\n\n${long[2]}`]);
});
