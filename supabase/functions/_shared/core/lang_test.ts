import { assertEquals } from "@std/assert";
import { writesEnglish } from "./lang.ts";
import { closedLine, hideHandover } from "./silent.ts";
import { splitReplies } from "../ai/prompt.ts";

Deno.test("English or Malay", () => {
  for (const s of ["Hi, how much is the Yunnan trip in April?", "Do you have any package for Japan", "I want to book for 2 adults please", "Is the hotel breakfast halal?"]) assertEquals([s, writesEnglish([s])], [s, true]);
  for (const s of ["Harga package bulan March berapa?", "Hi", "ok", "Assalamualaikum, nak tanya the price for Yunnan", "2 adults", "Hi, saya berminat trip Jepun"]) assertEquals([s, writesEnglish([s])], [s, false]);
});

Deno.test("English replies are sent, notes and handover talk are not", () => {
  const a = "The Yunnan trip is RM4,190 per adult, normal price RM4,390.\n\nI'll check the seats for you once you choose a date.";
  assertEquals(splitReplies(a), [a]);
  assertEquals(splitReplies("I need to check April first.\n\nHere are the April dates."), ["Here are the April dates."]);
  assertEquals(hideHandover("Our team will get back to you shortly.").text, "");
  assertEquals(hideHandover("We can assist you with Japan trips in March.").text, "We can assist you with Japan trips in March.");
  assertEquals(hideHandover("I'm not able to give a lower price.").text, "I'm not able to give a lower price.");
});

Deno.test("closed line in English and on a holiday", () => {
  const H = { thu: ["08:00", "16:30"] as [string, string], fri: ["08:00", "16:30"] as [string, string], sat: ["08:00", "12:30"] as [string, string], sun: null };
  const thu = new Date("2026-12-24T21:00:00+08:00");
  assertEquals(closedLine(thu, H, undefined, { english: true }), "Thank you, let us check on that and we will update you here.");
  assertEquals(closedLine(thu, H, undefined, { holidays: ["2026-12-25"] }), "Baik cik, kami semak dulu ya. Nanti kami maklumkan di sini.");
  assertEquals(closedLine(new Date("2026-12-25T10:00:00+08:00"), H, undefined, { holidays: ["2026-12-25"] }), "Baik cik, kami semak dulu ya. Nanti kami maklumkan di sini.");
});
