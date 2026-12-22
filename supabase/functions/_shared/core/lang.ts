// Which language the customer writes in: Malay unless it is plainly English. Many Malaysians mix the two
// ("harga package bulan March?"), and that stays Malay.
const ENGLISH = new Set("the is are was what when where which who how much many does do did can could would should will i i'm im we my our you your for and with have has any please want need like looking there this that of in to from about if it be not good morning afternoon evening hello hi yes interested travel trip price".split(" "));
const MALAY = new Set("saya nak ada tak apa berapa bila mana boleh ke kat untuk dan dengan yang ni tu ini itu dalam pakej bulan orang harga salam assalamualaikum nanti kalau macam camne dah belum lagi juga je sahaja kami kita cik puan tuan encik terima kasih baik ya dewasa anak pergi dari di dekat brp ade x yg utk tarikh cuti tolong minta mahu bagi".split(" "));

export function writesEnglish(messages: (string | null | undefined)[]): boolean {
  const w = messages.join(" ").toLowerCase().replace(/[’]/g, "'").replace(/[^\p{L}'\s]/gu, " ").split(/\s+/).filter(Boolean);
  const en = w.filter((x) => ENGLISH.has(x)).length, ms = w.filter((x) => MALAY.has(x)).length;
  return en >= 2 && en > ms * 2;
}

/** From a chat, oldest first: judged on the customer's last three written messages. */
export function customerWritesEnglish(t: { direction: string; type: string; body: string | null }[]): boolean {
  return writesEnglish(t.filter((m) => m.direction === "in" && ["text", "audio"].includes(m.type) && m.body).slice(-3).map((m) => m.body));
}
