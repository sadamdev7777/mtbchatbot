import { assert, assertEquals } from "@std/assert";
import { pickImages } from "./images.ts";
import { transcriptToMessages, type TranscriptMessage } from "./prompt.ts";
import { packagePrices } from "./tools.ts";

const msg = (o: Partial<TranscriptMessage>): TranscriptMessage => ({ direction: "in", sender_type: "customer", body: null, type: "text", created_at: "2026-12-16T15:00:00Z", ...o });

Deno.test("only the customer's two newest pictures are loaded", () => {
  const t = [
    msg({ type: "image", media_path: "c/1.jpg", media_mime: "image/jpeg" }),
    msg({ type: "image", media_path: "c/2.jpg", media_mime: "image/jpeg" }),
    msg({ type: "image", media_path: "c/3.png", media_mime: "image/png" }),
    msg({ type: "document", media_path: "c/4.pdf", media_mime: "application/pdf" }),
    msg({ direction: "out", sender_type: "ai", type: "image", media_path: "c/5.jpg", media_mime: "image/jpeg" }),
  ];
  assertEquals(pickImages(t).map((m) => m.media_path), ["c/2.jpg", "c/3.png"]);
});

Deno.test("a loaded picture is shown with its turn; one that was not loaded is named as not shown", () => {
  const out = transcriptToMessages([
    msg({ type: "image", media_path: "c/1.jpg", media_mime: "image/jpeg", image: { mime: "image/jpeg", data: "AAAA" } }),
    msg({ body: "Tarikh bila?" }),
    msg({ direction: "out", sender_type: "ai", body: "Bulan apa tuan?" }),
    msg({ type: "image", media_path: "c/2.jpg", media_mime: "image/jpeg" }),
  ]);
  const first = out[0].content as { type: string; text?: string }[];
  assertEquals(first[0].type, "image");
  assert(first[1].text!.includes("shown to you") && first[1].text!.includes("Tarikh bila?"));
  assertEquals(out[2].content, "[image, not shown to you]");
});

Deno.test("price list of a package: every date, and the dates with the lowest price", () => {
  const row = (start_date: string, price_adult: number) => ({ product_id: "298", product_name: "47. EROPAH - SCANDINAVIA 2027", start_date, end_date: start_date, price_adult, available: 20, airline: "Emirates" });
  const p = packagePrices([row("2027-12-11", 13299), row("2027-09-11", 12499), row("2027-05-08", 12999)]);
  assertEquals(p.lowest, { price_adult: 12499, dates: ["2027-09-11"] });
  assertEquals(p.highest_price_adult, 13299);
  assertEquals(p.dates.map((d) => d.start_date), ["2027-05-08", "2027-09-11", "2027-12-11"]);
});
