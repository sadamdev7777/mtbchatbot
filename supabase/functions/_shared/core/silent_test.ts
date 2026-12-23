import { assertEquals } from "@std/assert";
import { closedLine, closedSince, hideHandover, hoursToday, officeMinutesWaited, withoutHandoverTalk } from "./silent.ts";
import type { OfficeHours } from "./time.ts";

const H: OfficeHours = { mon: ["08:00", "16:30"], tue: ["08:00", "16:30"], wed: ["08:00", "16:30"], thu: ["08:00", "16:30"], fri: ["08:00", "16:30"], sat: ["08:00", "12:30"], sun: null };
const at = (s: string) => new Date(`${s}:00+08:00`);

Deno.test("handover talk never reaches the customer", () => {
  for (const s of [
    "Untuk soalan ni, staf kami akan balas dalam chat ini ya cik.",
    "Baik cik. Saya serahkan kepada staf kami untuk semak ya.",
    "Staf kami akan semak dan reply di sini.",
    "Mohon tunggu sebentar, pasukan kami akan hubungi cik.",
    "Mereka akan semak dan hubungi puan hari ini.", "Farah akan balas tuan dalam waktu pejabat.",
    "Kalau tiada yang respon, maklumkan semula pada saya ya cik.", "Staf Vietnam akan menghubungi tuan di chat ini secepat mungkin ya, tuan.",
  ]) assertEquals(withoutHandoverTalk(s), "");
});

Deno.test("the answer itself stays", () => {
  assertEquals(withoutHandoverTalk("Harga dewasa RM1,649 seorang untuk 12 Mac. Staf kami akan semak promosi tu ya."), "Harga dewasa RM1,649 seorang untuk 12 Mac.");
  for (const s of [
    "Lepas cik isi borang, staf akan sahkan seat dan hantar maklumat deposit.",
    "Saya pembantu AI Muslimtravelbug. Kalau cik mahu bercakap dengan staf, saya boleh sambungkan.",
    "Semua pakej ada tour leader dari MTB.\n\nBerapa orang yang akan pergi ya cik?",
    "Boleh datang terus ke pejabat, sentiasa ada staf dalam waktu pejabat.",
  ]) assertEquals(withoutHandoverTalk(s), s);
});

Deno.test("the bot's notes to itself are not sent", () => {
  for (const s of [
    "I've left this chat without a reply. The sender is a Vietnam DMC offering hotel and transport rates to MTB.",
    "I’ve handed this to the China team.", "No message sent.", "(Tiada mesej dihantar kepada pelanggan.)",
  ]) assertEquals(hideHandover(s).text, "");
});

Deno.test("a promise means staff must be told; a condition does not", () => {
  assertEquals(hideHandover("Staf kami akan semak dan balas di sini ya.").promised, true);
  assertEquals(hideHandover("Cik nak pilih tarikh yang mana? Lepas tu staf kami akan bantu urus tempahan.").promised, false);
});

Deno.test("closed line names the next working morning", () => {
  assertEquals(closedLine(at("2026-12-22T10:00"), H), null); // Tue
  assertEquals(closedLine(at("2026-12-22T21:00"), H), "Terima kasih cik, kami balas esok pagi ya.");
  assertEquals(closedLine(at("2026-12-23T06:00"), H), "Terima kasih cik, kami balas pagi ni ya.");
  assertEquals(closedLine(at("2026-12-26T15:00"), H), "Terima kasih cik, kami balas pagi Isnin ya."); // Sat afternoon
  assertEquals(closedLine(at("2026-12-27T15:00"), H), "Terima kasih cik, kami balas esok pagi ya."); // Sun
});

Deno.test("one closed period runs from closing time", () => {
  const s = closedSince(at("2026-12-27T15:00"), H).getTime();
  assertEquals(s <= at("2026-12-26T12:30").getTime() && s >= at("2026-12-26T12:00").getTime(), true);
});

Deno.test("a wait from last night starts counting when the office opens", () => {
  assertEquals(officeMinutesWaited(at("2026-12-21T22:00"), at("2026-12-22T08:10"), H), 10);
  assertEquals(officeMinutesWaited(at("2026-12-22T09:00"), at("2026-12-22T09:20"), H), 20);
});

Deno.test("a holiday is shut all day and is one closed period with the night before", () => {
  const noon = at("2026-12-25T12:00"), h = hoursToday(H, ["2026-12-25"], noon);
  assertEquals(h.fri, null);
  assertEquals(closedSince(noon, h).getTime() < at("2026-12-24T17:00").getTime(), true);
  assertEquals(officeMinutesWaited(at("2026-12-25T09:00"), noon, h), 0);
  assertEquals(hoursToday(H, ["2026-12-25"], at("2026-12-26T10:00")), H);
});
