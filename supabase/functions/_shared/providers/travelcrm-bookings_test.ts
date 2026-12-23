import { assertEquals } from "@std/assert";
import { bookingValue, checkDue, nextStage } from "../jobs/crm-bookings.ts";
import { connectorKey, TravelCrmBookings } from "./travelcrm-bookings.ts";

const reply = (result: unknown, sse = false) => () => {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, result });
  return Promise.resolve(new Response(sse ? `event: message\ndata: ${body}\n\n` : body));
};

Deno.test("the link or only the key can be pasted", () => {
  assertEquals(connectorKey(" https://mcp.travelcrm.co/mcp?key=abc123 "), "abc123");
  assertEquals(connectorKey("abc123"), "abc123");
});

Deno.test("reads both answer formats, and only the exact booking code", async () => {
  const text = JSON.stringify({ rows: [{ id: 1, code: "ABCDX", status: "lock_seat" }, { id: 2, code: "ABCD", status: "paid_deposit" }] });
  for (const sse of [true, false]) {
    const crm = new TravelCrmBookings("k", reply({ content: [{ type: "text", text }] }, sse) as unknown as typeof fetch);
    assertEquals((await crm.byCode("abcd"))?.id, 2);
    assertEquals(await crm.byCode("ABC"), null);
  }
});

Deno.test("an error never carries the key", async () => {
  const crm = new TravelCrmBookings("secretkey", (() => Promise.reject(new Error("failed https://mcp.travelcrm.co/mcp?key=secretkey"))) as unknown as typeof fetch);
  const message = await crm.tools().then(() => "", (e: Error) => e.message);
  assertEquals(message, "TravelCRM did not answer");
});

Deno.test("the stage only moves forward", () => {
  assertEquals(nextStage("lead", "lock_seat"), "booking");
  assertEquals(nextStage("booking", "paid_deposit"), "deposit");
  assertEquals(nextStage("full_payment", "paid_deposit"), null);
  assertEquals(nextStage("deposit", "cancelled"), null);
  assertEquals(nextStage("lost", "paid_deposit"), "deposit");
  assertEquals(nextStage("trip_done", "full_payment"), null);
});

Deno.test("value and check times", () => {
  assertEquals(bookingValue(3, 3890, 600), 11070);
  assertEquals(bookingValue(3, null, 0), null);
  assertEquals([checkDue(new Date("2026-12-24T09:05:00+08:00")), checkDue(new Date("2026-12-24T09:06:00+08:00")), checkDue(new Date("2026-12-24T03:05:00+08:00"))], [true, false, false]);
});
