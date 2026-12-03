import { assertEquals } from "@std/assert";
import { hasBannedPhrase } from "./scenarios.ts";

Deno.test("banned phrase: 'penuh' alone is caught", () => {
  assertEquals(hasBannedPhrase("Maaf, tarikh tu dah penuh.", "penuh"), true);
  assertEquals(hasBannedPhrase("Trip ni FULL", "full"), true);
});

Deno.test("banned phrase: full name and paid in full are not 'full'", () => {
  assertEquals(hasBannedPhrase("Boleh beri nama penuh ketua rombongan?", "penuh"), false);
  assertEquals(hasBannedPhrase("Tempahan cik telah dibayar penuh.", "penuh"), false);
  assertEquals(hasBannedPhrase("Please send your full name", "full"), false);
  assertEquals(hasBannedPhrase("Nak tengok jadual penuh dulu?", "penuh"), false);
});

Deno.test("banned phrase: multi-word phrases match across spaces", () => {
  assertEquals(hasBannedPhrase("Ada musim  tengkujuh bulan ni", "musim tengkujuh"), true);
  assertEquals(hasBannedPhrase("Cuaca baik", "cuaca buruk"), false);
});
