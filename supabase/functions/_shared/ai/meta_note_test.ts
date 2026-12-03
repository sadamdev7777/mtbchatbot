import { assertEquals } from "@std/assert";
import { malaysianWords, splitReplies } from "./prompt.ts";

Deno.test("drops an English planning note before the Malay reply", () => {
  const r = splitReplies("Rules say one month at a time. The customer hasn't given a specific month, so I'll ask for it.\n\nSalam, saya Nura 😊\n---\nBulan apa yang cik berminat?");
  assertEquals(r, ["Salam, saya Nura 😊", "Bulan apa yang cik berminat?"]);
});

Deno.test("keeps normal Malay replies untouched", () => {
  const r = splitReplies("Untuk 9 pax, kurang 1 seat.\n\nStaf MTB akan mohon seat tambahan.\n---\nCik nak teruskan?");
  assertEquals(r, ["Untuk 9 pax, kurang 1 seat.\n\nStaf MTB akan mohon seat tambahan.", "Cik nak teruskan?"]);
});

Deno.test("silakan becomes sila before a reply is sent", () => {
  assertEquals(malaysianWords("Baik cik, silakan bincang dulu. Silakan mesej bila sedia."), "Baik cik, sila bincang dulu. Sila mesej bila sedia.");
  assertEquals(splitReplies("Silakan pilih tarikh."), ["Sila pilih tarikh."]);
});
