import { assert, assertEquals } from "@std/assert";
import { joinParts, partsToKeep } from "./agent.ts";
import { pointsBack } from "../core/quiet.ts";

const ANSWER = "Maksudnya makanan dalam penerbangan tak termasuk ya puan. Boleh beli dalam kapal.";
Deno.test("an answer written next to a note is not lost", () => {
  assertEquals(partsToKeep(ANSWER, ["note_customer_signals"]), [ANSWER]);
  assertEquals(joinParts([ANSWER], "Saya sudah jawab di atas ya puan."), ANSWER);
  assertEquals(joinParts([ANSWER], "Puan nak saya semak tarikh?"), `${ANSWER}\n---\nPuan nak saya semak tarikh?`);
  assertEquals(joinParts([ANSWER], ANSWER), ANSWER);
  assertEquals(joinParts([], "Saya sudah jawab di atas ya puan."), "Saya sudah jawab di atas ya puan.");
});
Deno.test("a line before a lookup is still left out", () => {
  assertEquals(partsToKeep("Sekejap ya, saya semak tarikh.", ["search_products", "note_customer_signals"]), []);
  assertEquals(partsToKeep("Baik puan.\n---\nSekejap ya", ["search_products"]), ["Baik puan."]);
});
Deno.test("only a bare pointer counts as pointing back", () => {
  assert(pointsBack("*Qaseh*\nSaya sudah jawab di atas ya puan."));
  assert(!pointsBack("Itinerari penuh dah saya hantar tadi ya."));
  assert(!pointsBack("Harga promo sampai 31 Disember 2026 ya, macam saya dah beritahu tadi. Untuk 5 dewasa jumlahnya RM20,450, deposit RM500 seorang."));
});
