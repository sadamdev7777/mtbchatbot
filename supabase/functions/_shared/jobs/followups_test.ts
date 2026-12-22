import { assertEquals } from "@std/assert";
import { packageLabel, senderLabel, templateParams } from "./followups.ts";

Deno.test("template names read well", () => {
  assertEquals(packageLabel("General enquiries", null), "percutian kami");
  assertEquals(packageLabel("General enquiries", "Pakej Hanoi Sapa"), "Hanoi Sapa");
  assertEquals(senderLabel("Muslimtravelbug", null, "Nura"), "Nura");
  assertEquals(senderLabel("Muslimtravelbug", null, "MTB"), "customer service");
  assertEquals(templateParams("susulan_pertanyaan_v1", { contact: { name: "Aminah" }, key_details: {} }, "Nura"), ["Aminah", "Nura", "percutian kami"]);
});
