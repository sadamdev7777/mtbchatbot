import { assert, assertEquals } from "@std/assert";

function errorOf(fn: () => unknown): string {
  try { fn(); } catch (e) { return (e as Error).message; }
  return "";
}
import { lessonsText, normalizeLesson } from "./lessons.ts";

Deno.test("lesson: an example needs both sides; a rule needs its text", () => {
  assert(errorOf(() => normalizeLesson({ kind: "example", reply_text: "Boleh tuan." })).includes("customer"));
  assert(errorOf(() => normalizeLesson({ kind: "rule", reply_text: "  " })).includes("rule"));
  const l = normalizeLesson({ kind: "example", situation: "nonsense", customer_text: "  Boleh  ansuran? ", reply_text: "*Pembantu AI · Nura*\nBoleh tuan." });
  assertEquals([l.situation, l.customer_text, l.reply_text], ["other", "Boleh ansuran?", "Boleh tuan."]);
});

Deno.test("lesson: the prompt block lists rules and examples and keeps the hard rules on top", () => {
  assertEquals(lessonsText([]), "");
  const t = lessonsText([
    normalizeLesson({ kind: "rule", reply_text: "Sebut deposit bila bagi jumlah." }),
    normalizeLesson({ kind: "example", situation: "price", customer_text: "Mahal la", reply_text: "Faham tuan.\nNak saya tunjuk apa yang termasuk?" }),
  ]);
  assert(t.includes("hard rule wins") && t.includes("- Sebut deposit bila bagi jumlah.") && t.includes('Customer: "Mahal la"') && t.includes("Faham tuan. / Nak saya"));
});
