import { assertEquals } from "@std/assert";
import { packageLabel, paidTemplate, senderLabel, templateParams } from "./followups.ts";

Deno.test("template names read well", () => {
  assertEquals(packageLabel("General enquiries", null), "percutian kami");
  assertEquals(packageLabel("General enquiries", "Pakej Hanoi Sapa"), "Hanoi Sapa");
  assertEquals(senderLabel("Muslimtravelbug", null, "Nura"), "Nura");
  assertEquals(senderLabel("Muslimtravelbug", null, "MTB"), "customer service");
  assertEquals(templateParams("susulan_pertanyaan_v1", { contact: { name: "Aminah" }, key_details: {} }, "Nura"), ["Aminah", "Nura", "percutian kami"]);
});

Deno.test("the template after a payment asks for the right document, and never waits for one Meta has not approved", () => {
  const all = ["minta_passport_v1", "minta_ic_v1", "pengesahan_tempahan_v1", "peringatan_bayaran_penuh_v1"];
  assertEquals(paidTemplate(true, { abroad: false }, all), "minta_ic_v1");
  assertEquals(paidTemplate(true, { abroad: false }, ["pengesahan_tempahan_v1"]), "pengesahan_tempahan_v1");
  assertEquals(paidTemplate(true, { abroad: true, passportsLeft: 2 }, all), "minta_passport_v1");
  assertEquals(paidTemplate(true, { abroad: true, passportsLeft: 0 }, all), "pengesahan_tempahan_v1");
  assertEquals(paidTemplate(false, { abroad: false }, all), "peringatan_bayaran_penuh_v1");
  assertEquals(paidTemplate(false, { abroad: true }, []), null);
});
