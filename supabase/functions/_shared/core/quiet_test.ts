import { assert, assertEquals } from "@std/assert";
import { asksYesNo, isAcknowledgement, needsAnswer, type QuietMsg, repeatsEarlier, sameText, withoutRepeats } from "./quiet.ts";

const c = (body: string | null, type = "text", meta = {}): QuietMsg => ({ direction: "in", type, body, meta });
const b = (body: string): QuietMsg => ({ direction: "out", type: "text", body });

Deno.test("acknowledgements", () => {
  for (const t of ["ok", "Ok baik", "Baik terima kasih", "tq", "👍", "🙏💕", "Terima kasih ya", "Ok tqvm", "Terima kasih atas info dan bantuan".replace(" dan", "")]) assert(isAcknowledgement(t), t);
  for (const t of ["???", "ok bila?", "Boleh", "Ya", "2 pax", "ok brp harga", "👎", "", "ok saya nak 4 org"]) assert(!isAcknowledgement(t), t);
});

Deno.test("yes/no questions, not open ones", () => {
  for (const t of ["Cik nak saya teruskan untuk lock seat ke?", "Saya tak perasan mesej ni 🙏 Masih berminat?", "Tarikh ini sesuai ke untuk cik? Kalau ya, berapa orang yang akan ikut ya?", "so tuan nak sy sharekan pakej nye juga tak?"]) assert(asksYesNo(t), t);
  for (const t of ["Boleh saya tahu destinasi yang cik berminat?", "Tarikh mana yang sesuai dengan cik?", "Cik nak pergi bulan apa, dan berapa orang?", "Sama-sama, cik."]) assert(!asksYesNo(t), t);
});

Deno.test("real chats: a thumbs-up after a goodbye is not answered (Julia, City, Eximious)", () => {
  assert(!needsAnswer([c("Terima kasih ya"), b("Sama-sama, cik Julia. Bila-bila cik sedia, mesej saja di sini ya."), c("👍", "reaction")]));
  assert(!needsAnswer([b("Terima kasih, cik/puan/tuan. Jumpa lagi sekitar April 2027 ya."), c("👍")]));
  assert(!needsAnswer([b("Staf kami akan semak dan hubungi tuan jika sesuai."), c("🙏", "reaction")]));
  assert(!needsAnswer([b("Baik cik, tiada masalah. Bila-bila cik dah sedia, maklumkan saja."), c(null, "sticker")]));
});

Deno.test("a thumbs-up that means yes is answered (Susy: lock seat; Humanity: masih berminat)", () => {
  assert(needsAnswer([b("Seat masih mencukupi untuk 4 orang ya."), b("Cik nak saya teruskan untuk lock seat ke?"), c("👍", "reaction")]));
  assert(needsAnswer([b("Cik masih berminat dengan pakej ini? Kami boleh semak tarikh."), c("👍", "reaction")]));
});

Deno.test("anything with content is answered, also next to an ok", () => {
  assert(needsAnswer([b("Baik cik."), c("Ok"), c("Berapa harga pakej")]));
  assert(needsAnswer([b("Baik cik."), c("Bulan 5 ada?"), c("👍", "reaction")]));
  assert(needsAnswer([c("👍")])); // first contact
  assert(needsAnswer([b("Harga RM4,390 seorang."), c("Terima kasih")])); // one polite "sama-sama"
});

Deno.test("edited messages and albums are not answered; an unknown one on its own is", () => {
  assert(!needsAnswer([b("Boleh saya tahu destinasi?"), c("[x]", "unsupported", { unsupported_type: "edit" })]));
  assert(needsAnswer([b("Boleh saya tahu destinasi?"), c("[x]", "unsupported")]));
  assert(needsAnswer([b("Boleh saya tahu destinasi?"), c("[x]", "unsupported", { unsupported_type: "album" }), c(null, "image")]));
});

Deno.test("repeats are dropped, new figures are not", () => {
  const q = "Cik berminat untuk bulan apa, dan berapa orang yang akan ikut?";
  assertEquals(withoutRepeats(["Betul cik, 1 malam sahaja di water chalet.", q], ["*MTB*\n" + q]), ["Betul cik, 1 malam sahaja di water chalet."]);
  assertEquals(withoutRepeats([q], [q]), [q]); // the only answer there is
  assert(!repeatsEarlier("Untuk 15–18 Januari 2027, jumlahnya RM4,197 untuk cik sekeluarga ya.", ["Untuk 15–18 Januari 2027, jumlahnya RM2,998 untuk cik sekeluarga ya."]));
});

Deno.test("a message written again after a tool call is a repeat; the rest of the reply is not", () => {
  const date = "Tarikh yang ada dalam sistem kita untuk pakej ni ialah 17–20 Mei 2027 dengan AirAsia ya encik.";
  assert(repeatsEarlier(date, [date]));
  assert(sameText("*Aina*\n" + date, date));
  assert(!sameText("", ""));
  assert(repeatsEarlier("Betul cik, private trip biasanya lebih tinggi harganya sebab kos tidak dikongsi dengan peserta lain. Trip berkumpulan lebih jimat.",
    ["Betul cik, private trip biasanya lebih tinggi sebab kos tak dikongsi dengan peserta lain. Trip berkumpulan lebih jimat."]));
  assert(!repeatsEarlier("Cik ada destinasi yang berkenan, contohnya KK, Phu Quoc atau luar negara lain ke?", ["Boleh cik, private trip untuk 3 orang pada 10–16 Januari 2027 boleh diatur."]));
});
