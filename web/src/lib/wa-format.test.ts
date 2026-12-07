import { describe, expect, it } from "vitest";
import { parseWa, plainWa } from "./wa-format";

describe("WhatsApp formatting", () => {
  it("reads bold, italic and strike", () => {
    expect(parseWa("*Pilihan Utama* dan _nota_ ~lama~")).toEqual([
      { t: "bold", c: [{ t: "text", v: "Pilihan Utama" }] }, { t: "text", v: " dan " },
      { t: "italic", c: [{ t: "text", v: "nota" }] }, { t: "text", v: " " }, { t: "strike", c: [{ t: "text", v: "lama" }] },
    ]);
  });
  it("keeps a heading with brackets and numbers bold", () => {
    expect(parseWa("*1. 5H4M Hanoi, Sapa & Ha Long Bay (Alpine Coaster) (5H 4M)*")).toEqual([{ t: "bold", c: [{ t: "text", v: "1. 5H4M Hanoi, Sapa & Ha Long Bay (Alpine Coaster) (5H 4M)" }] }]);
  });
  it("turns addresses into links and leaves their symbols alone", () => {
    const n = parseWa("Lihat https://ourtrip.my/pakej/5h4m_hanoi?berlepas=2027-01-28. Terima kasih");
    expect(n[1]).toEqual({ t: "link", v: "https://ourtrip.my/pakej/5h4m_hanoi?berlepas=2027-01-28", href: "https://ourtrip.my/pakej/5h4m_hanoi?berlepas=2027-01-28" });
    expect(n[2]).toEqual({ t: "text", v: ". Terima kasih" });
    expect(parseWa("www.muslimtravelbug.com")[0]).toMatchObject({ t: "link", href: "https://www.muslimtravelbug.com" });
  });
  it("does not format inside ordinary words or sums", () => {
    expect(parseWa("fail_nama_baru dan 2*3*4")).toEqual([{ t: "text", v: "fail_nama_baru dan 2*3*4" }]);
    expect(parseWa("* bukan bold *")).toEqual([{ t: "text", v: "* bukan bold *" }]);
  });
  it("draws a line for a row of underscores, and keeps line breaks", () => {
    expect(parseWa("A\n______________\nB")).toEqual([{ t: "text", v: "A" }, { t: "br" }, { t: "rule" }, { t: "text", v: "B" }]);
  });
  it("reads quotes and code", () => {
    expect(parseWa("> petikan\n`kod`")).toEqual([{ t: "quote", c: [{ t: "text", v: "petikan" }] }, { t: "code", v: "kod" }]);
    expect(parseWa("```a\nb```")).toEqual([{ t: "block", v: "a\nb" }]);
  });
  it("gives a clean preview", () => {
    expect(plainWa("*Hai* _awak_, buka https://a.my")).toBe("Hai awak, buka https://a.my");
  });
});
