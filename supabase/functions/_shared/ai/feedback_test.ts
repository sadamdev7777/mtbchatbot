import { assertEquals } from "@std/assert";
import { feedbackLines } from "./feedback.ts";

Deno.test("feedback lines: only replies with 👎 or a comment, plus the overall comment", () => {
  const lines = feedbackLines({
    agent_id: "a",
    transcript: [
      { role: "customer", text: "Salam" },
      { role: "bot", text: "Waalaikumussalam", rating: "up" },
      { role: "customer", text: "Harga?" },
      { role: "bot", text: "RM1,499", rating: "down", comment: "Sebut harga kanak-kanak sekali" },
      { role: "bot", text: "Nak kunci seat?", comment: "Ok tapi terlalu cepat" },
    ],
    overall: { rating: "down", comment: "Terlalu panjang" },
  });
  assertEquals(lines, [
    "Reply #4 (👎): Sebut harga kanak-kanak sekali",
    "Reply #5: Ok tapi terlalu cepat",
    "Whole chat (👎): Terlalu panjang",
  ]);
});

Deno.test("feedback lines: all thumbs up means nothing to learn", () => {
  assertEquals(feedbackLines({ agent_id: "a", transcript: [{ role: "bot", text: "x", rating: "up" }], overall: { rating: "up", comment: "" } }), []);
});
