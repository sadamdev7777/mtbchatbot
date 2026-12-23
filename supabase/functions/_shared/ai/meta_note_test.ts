import { assertEquals } from "@std/assert";
import { finishedParts, malaysianWords, splitReplies, whatsappFormat } from "./prompt.ts";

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

Deno.test("a scratch sum before the reply is dropped, the Malay total stays", () => {
  const out = splitReplies("Total: 2×1649 = 3298; +1249 = 4547; +250 = 4797.\n\nHarga 11–14 Mac:\n- 2 dewasa: RM3,298\n---\nJumlah keseluruhan: RM4,797.");
  assertEquals(out, ["Harga 11–14 Mac:\n- 2 dewasa: RM3,298", "Jumlah keseluruhan: RM4,797."]);
});

Deno.test("streaming: a message counts as finished only once its separator has arrived", () => {
  assertEquals(finishedParts("Ada tuan."), []);
  assertEquals(finishedParts("Ada tuan.\n---"), []);
  assertEquals(finishedParts("Ada tuan.\n---\nHarga RM1,4"), ["Ada tuan."]);
  assertEquals(finishedParts("Ada tuan.\n---\nHarga RM1,499.\n---\nTarikh ma"), ["Ada tuan.", "Harga RM1,499."]);
  // An English planning note is dropped here exactly as it is in the final split, so the counts stay aligned.
  assertEquals(finishedParts("The customer asked for March, so I will list dates.\n\nAda tuan.\n---\nHarga"), ["Ada tuan."]);
  assertEquals(splitReplies("Ada tuan.\n---\nHarga RM1,499.\n---\nTarikh mana?").slice(2), ["Tarikh mana?"]);
});

Deno.test("markdown bold and headings become WhatsApp bold", () => {
  assertEquals(whatsappFormat("**Domestik**\n- KK & Kundasang: RM1,499\n\n## Vietnam\n*sudah betul*"), "*Domestik*\n- KK & Kundasang: RM1,499\n\n*Vietnam*\n*sudah betul*");
  assertEquals(splitReplies("**Jepun**\n- Tokyo"), ["*Jepun*\n- Tokyo"]);
});

Deno.test("a note about official answers or knowledge never reaches the customer", () => {
  assertEquals(splitReplies("Official answer tak berkaitan. Knowledge: insurans tak termasuk; tawaran insurans basic free.\n\nInsuran tak termasuk ya cik.\n---\nBulan apa cik nak pergi?"), ["Insuran tak termasuk ya cik.", "Bulan apa cik nak pergi?"]);
  assertEquals(splitReplies("Official answer is irrelevant; hand over silently."), []);
});
