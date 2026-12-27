import { assert, assertEquals } from "@std/assert";
import { chaseLine, isChaseLine, isChasing, titleOf } from "../core/silent.ts";
import { describeQuote, transcriptToMessages } from "./prompt.ts";
import { countryOf, packagesAtPrice } from "./tools.ts";

const at = (min: number) => new Date(Date.parse("2026-12-27T00:00:00Z") + min * 60_000);
Deno.test("the assistant sees which file or message the customer points at", () => {
  assertEquals(describeQuote({ direction: "out", type: "document", body: null, media_filename: "Korea Musim Bunga.pdf" }), 'our file "Korea Musim Bunga.pdf"');
  assertEquals(describeQuote({ direction: "out", type: "text", body: "*Qaseh*\nHarga RM4,290 [x]" }), 'our message: "Harga RM4,290 x"');
  const m = transcriptToMessages([{ direction: "in", sender_type: "customer", type: "text", body: "Yg ni👆", quoted: 'our file "A.pdf"', created_at: "x" }]);
  assertEquals(m[0].content, '[replying to our file "A.pdf"] Yg ni👆');
});
Deno.test("a chasing customer gets one short line, ten minutes apart, three at most, never the same", () => {
  const sent: { created_at: string }[] = [], lines: string[] = [];
  for (const min of [0, 4, 12, 30, 60]) { const l = chaseLine(sent, at(min), { title: "encik" }); if (l) { lines.push(l); sent.push({ created_at: at(min).toISOString() }); } }
  assertEquals([lines.length, new Set(lines).size, lines.every(isChaseLine)], [3, 3, true]);
  assertEquals(lines[0], "Maaf ya, saya masih check lagi soalan tadi dengan manager saya. Dapat je jawapan, saya update asap :)");
  assert(lines[1].includes("encik") && !/isnin|esok|staf|\bkami\b/i.test(lines.join(" ")));
  assert(!isChaseLine("Baik cik, soalan ni saya check dengan manager saya dulu ya. Dapat je jawapan, saya update di sini :)"));
  assertEquals(["Tlg respon", "hello", "dah ada jawapan?", "ok terima kasih"].map(isChasing), [true, true, true, false]);
  assertEquals(["Encik Hasman", "Puan A", "Pn. B", "Aminah", null].map(titleOf), ["encik", "puan", "puan", "cik", "cik"]);
});
Deno.test("a price is looked up in the other packages of the same country only", async () => {
  const row = (id: string, name: string, date: string, price: number, discount = 0) => ({ group_id: id + date, product_id: id, product_name: name, destination: "", start_date: date, end_date: date, price_adult: price, price_child: 0, price_infant: 0, available: 20, deposit: 500, ...(discount ? { discount, promo_seats: 9 } : {}) });
  const rows = [row("1", "16. KOREA - KOREA MUSIM BUNGA (MAR - JUNE) 2027", "2027-04-20", 4290), row("2", "17. KOREA - SEOUL EVERLAND (JUNE - AUGUST) 2027", "2027-06-10", 3990), row("2", "17. KOREA - SEOUL EVERLAND (JUNE - AUGUST) 2027", "2027-07-10", 4490), row("3", "32. CHINA - SHANGHAI 2027", "2027-04-05", 3990)];
  const tb = {
    listPackages: () => Promise.resolve([...new Set(rows.map((r) => r.product_id))].map((id) => ({ product_id: id, name: rows.find((r) => r.product_id === id)!.product_name, upcoming_dates: 1, first_date: "", last_date: "", price_adult_from: 1 }))),
    searchProducts: (q: { product_ids?: string[] }) => { const r = rows.filter((x) => q.product_ids!.includes(x.product_id)); return Promise.resolve({ rows: r, total: r.length, exactMatches: r.length }); },
  };
  // deno-lint-ignore no-explicit-any
  const hit = await packagesAtPrice(tb as any, "1", 3990, {} as any);
  assertEquals(hit.map((h) => [h.product_id, h.dates.map((d) => d.start_date)]), [["2", ["2027-06-10"]]]);
  // deno-lint-ignore no-explicit-any
  assertEquals(await packagesAtPrice(tb as any, "1", 2000, {} as any), []);
  assertEquals([countryOf("51. KOREA - KOREA PROMO 2027"), countryOf("16. KOREA SELATAN - X"), countryOf("Tanpa negara")], ["korea", "korea", ""]);
});
