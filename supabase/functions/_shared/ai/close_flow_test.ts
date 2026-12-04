import { assert, assertEquals } from "@std/assert";
import { normalizeFlow, paceText, PRESETS, styleOf } from "./close-flow.ts";

Deno.test("close flow: empty or junk input is the balanced preset", () => {
  for (const raw of [undefined, null, {}, "x", { nudge: "loud", max_offers: 9 }]) {
    const f = normalizeFlow(raw);
    assertEquals(f.style, "balanced");
    assertEquals([f.nudge, f.max_offers, f.ask_details, f.think_first], ["every", 2, "after_agree", "summary"]);
  }
});

Deno.test("close flow: a preset name fills the settings; changing one makes it custom", () => {
  assertEquals(normalizeFlow({ style: "active" }).max_offers, 3);
  assertEquals(styleOf(normalizeFlow({ ...PRESETS.soft, style: "soft" })), "soft");
  assertEquals(normalizeFlow({ style: "soft", max_offers: 2 }).style, "custom");
});

Deno.test("close flow: phrases are trimmed, capped and kept out of the style check", () => {
  const f = normalizeFlow({ phrases: ["  Nak saya   bantu tempah?  ", "", "x", ...Array(20).fill("Boleh saya teruskan tempahan?")] });
  assertEquals(f.phrases[0], "Nak saya bantu tempah?");
  assertEquals(f.phrases.length, 8);
  assertEquals(f.style, "balanced");
});

Deno.test("close flow: the prompt text follows the settings", () => {
  const soft = paceText(normalizeFlow({ style: "soft" }));
  assert(soft.includes("stop at the answer") && soft.includes("at most once") && soft.includes("10 travellers") && soft.includes("discount"));
  const active = paceText(normalizeFlow({ style: "active", phrases: ["Jom saya tempahkan?"] }));
  assert(active.includes("three times") && active.includes("As soon as the customer picks a date") && active.includes("call them") && active.includes('"Jom saya tempahkan?"'));
  const balanced = paceText(normalizeFlow({}));
  assert(balanced.includes("at most twice") && balanced.includes("only after the customer agrees") && !balanced.includes("discount"));
  for (const t of [soft, active, balanced]) assert(t.includes("never use urgency"));
});
