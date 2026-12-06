import { assert, assertEquals } from "@std/assert";
import { enquiryContext, matchPackage, parseEnquiryForm, samePhone } from "./enquiry-form.ts";
import { DEFAULT_OPENING, normalizeFlow, normalizeOpening, openingText } from "./close-flow.ts";

const WITH_DATE = `Pertanyaan Pakej Pelancongan

Nama: Puan Zarina Zakaria
No Tel: 0192192344
Bilangan Peserta: 2 Dewasa
Destinasi: Vietnam
Pakej: 5H4M Hanoi, Sapa & Ha Long Bay (Alpine Coaster) 2026
Tarikh Perlepasan: 26 Mac 2027
Baki Tempat: 9+`;

const NO_DATE = `*Pertanyaan Pakej Pelancongan*

*Nama:* Encik ANUAR BIN ABDUL WAHAB
*No Tel:* 0199337361
*Bilangan Peserta:* 4 Dewasa, 2 Kanak-kanak
*Destinasi:* Sabah
*Pakej:* 4H3M Kota Kinabalu & Kundasang`;

Deno.test("reads the landing-page form with a date", () => {
  const f = parseEnquiryForm(WITH_DATE)!;
  assertEquals(f.name, "Puan Zarina Zakaria");
  assertEquals(f.phone, "0192192344");
  assertEquals(f.pax.adults, 2);
  assertEquals(f.total, 2);
  assertEquals(f.package, "5H4M Hanoi, Sapa & Ha Long Bay (Alpine Coaster) 2026");
  assertEquals(f.date, "2027-03-26");
  assertEquals(f.seats_text, "9+");
});

Deno.test("reads the bold form without a date, children not split", () => {
  const f = parseEnquiryForm(NO_DATE)!;
  assertEquals(f.name, "Encik ANUAR BIN ABDUL WAHAB");
  assertEquals(f.pax.adults, 4);
  assertEquals(f.pax.children_unspecified, 2);
  assertEquals(f.total, 6);
  assertEquals(f.destination, "Sabah");
  assertEquals(f.date, null);
  assert(enquiryContext(f, "60199337361").includes("none chosen"));
  assert(!enquiryContext(f, "60199337361").includes("different from this WhatsApp"));
  assert(enquiryContext(f, "60123456789").includes("different from this WhatsApp"));
});

Deno.test("child and room types", () => {
  const f = parseEnquiryForm("Pertanyaan Pakej Pelancongan\nBilangan Peserta: 2 Dewasa, 1 Kanak-kanak Berkatil, 1 Kanak-kanak Tidak Berkatil, 1 Bayi, 1 Single Supp\nPakej: X")!;
  assertEquals(f.pax, { adults: 2, children_with_bed: 1, children_no_bed: 1, children_unspecified: 0, infants: 1, single_rooms: 1 });
});

Deno.test("an ordinary message is not a form", () => {
  assertEquals(parseEnquiryForm("Salam, ada pakej Kundasang bulan Mac?"), null);
  assertEquals(parseEnquiryForm("Pertanyaan pakej: ada tak ke Jepun?"), null);
});

Deno.test("phone formats", () => {
  assert(samePhone("0192192344", "60192192344"));
  assert(samePhone("+60 19-219 2344", "60192192344"));
  assert(!samePhone("0192192344", "60123456789"));
});

Deno.test("opening steps: defaults, edits and the prompt text", () => {
  assertEquals(normalizeFlow({}).opening, DEFAULT_OPENING);
  const o = normalizeOpening({ on: true, price_after_yes: false, steps: [{ key: "greet", on: true, text: "Hi {nama ejen}" }, { key: "greet", on: true, text: "dup" }, { key: "custom", on: true, text: "Kami ada promo hujung tahun." }, { key: "custom", on: true, text: "" }, { key: "seats", on: false, text: "" }] });
  assertEquals(o.steps.map((s) => s.key), ["greet", "custom", "seats"]);
  const text = openingText(o, "Nura");
  assert(text.includes('"Hi Nura"'));
  assert(text.includes("promo hujung tahun"));
  assert(!text.includes("search_products"), "a step switched off is left out");
  assert(!text.includes("do not state any price"));
  assertEquals(openingText({ ...o, on: false }, "Nura"), "");
});

Deno.test("what the customer says later replaces the form", async () => {
  const { travellersLabel } = await import("./tools.ts");
  const f = parseEnquiryForm(NO_DATE)!;
  const said = travellersLabel({ adults: 2, children_with_bed: 1, children_no_bed: 0, children_bed_unknown: 0, infants: 1, note: "" });
  assertEquals(said, "2 adults, 1 child with bed, 1 infant");
  const ctx = enquiryContext(f, "60199337361", said);
  assert(ctx.includes("OUT OF DATE"));
  assert(!ctx.includes("use pax = 6"));
});

Deno.test("a WhatsApp Business away message is not the customer", async () => {
  const { isAutoReply } = await import("../core/rules.ts");
  assert(isAutoReply("Hai ! Saya Sakinah dari Tour Consultant ✈️\nSekarang saya sedang tidak online atau di luar waktu kerja, tapi jangan risau, saya akan balas mesej anda sebaik sahaja saya kembali."));
  assert(isAutoReply("This is an automatic reply. We will get back to you soon."));
  assert(!isAutoReply("ok nanti saya bincang dengan family dulu"));
  assert(!isAutoReply("Saya nak booking untuk tarikh 6 Mei"));
  assert(!isAutoReply("tak online"));
});

Deno.test("the form's package is matched to the booking system's package", () => {
  const pk = [
    { product_id: "341", names: ["01. DOMESTIK - KK & KUNDASANG 2027", "4H3M KK & KUNDASANG"] },
    { product_id: "342", names: ["02. DOMESTIK - MABUL & SEMPORNA 2027", "4H3M MABUL & SEMPORNA"] },
    { product_id: "285", names: ["13. VIETNAM - HANOI, SAPA & HALONG BAY 2027", "5H4M HANOI & SAPA FANSIPAN", "5H4M HANOI, SAPA & HA LONG BAY (CAT CAT VILLAGE)"] },
    { product_id: "284", names: ["11. VIETNAM - DA NANG, HOI AN & BANA HILLS 2027", "4H3M DA NANG, HOI AN & BANA HILLS"] },
    { product_id: "283", names: ["41. TURKIYE - TURKIYE CLASSIC 2027", "9H7M EKSPLORASI TURKIYE EMIRATES (MUSIM BUNGA)"] },
    { product_id: "291", names: ["19. JEPUN - 6H4M TOKYO, MT FUJI & HAKONE 2027", "6H4M TOKYO, MT FUJI & HAKONE"] },
    { product_id: "438", names: ["19.1 JEPUN - 7H5M TOKYO & MT FUJI (OD) 2027", "7H5M TOKYO & MT FUJI"] },
  ];
  assertEquals(matchPackage({ package: "4H3M Kota Kinabalu & Kundasang", destination: "Sabah" }, pk), "341");
  assertEquals(matchPackage({ package: "5H4M Hanoi, Sapa & Ha Long Bay (Alpine Coaster) 2026", destination: "Vietnam" }, pk), "285");
  assertEquals(matchPackage({ package: "9H7M Turki Classic", destination: "Turki" }, pk), "283");
  assertEquals(matchPackage({ package: "7H5M Tokyo & Mt Fuji", destination: "Jepun" }, pk), "438");
  assertEquals(matchPackage({ package: "Pakej Umrah Ramadan", destination: "Makkah" }, pk), null);
  assertEquals(matchPackage({ package: null, destination: "Sabah" }, pk), null);
});
