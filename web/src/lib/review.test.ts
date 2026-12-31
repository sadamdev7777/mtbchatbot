import { describe, expect, it } from "vitest";
import { canWrite, conversationOf, stepOf, stepToShow } from "./review";

const item = (review?: string) => ({ payload: review ? { review } : {} });
describe("bot review", () => {
  it("puts each item in its step, and older proposals under approve", () => {
    expect(["answer", "fix", "tell", undefined, "other"].map((r) => stepOf(item(r)))).toEqual(["answer", "fix", "tell", "learned", "learned"]);
  });
  it("moves on to the next step with work", () => {
    expect(stepToShow([item("fix"), item("tell")], null)).toBe("fix");
    expect(stepToShow([item("fix"), item("tell")], "tell")).toBe("tell");
    expect(stepToShow([item("tell")], "fix")).toBe("tell");
    expect(stepToShow([], null)).toBe("answer");
  });
  it("knows when WhatsApp still allows a message", () => {
    const now = Date.parse("2027-01-01T08:00:00Z");
    expect(canWrite("2026-12-31T09:00:00Z", now)).toBe(true);
    expect(canWrite("2026-12-31T07:00:00Z", now)).toBe(false);
    expect(canWrite(null, now)).toBe(false);
  });
  it("finds the chat", () => {
    expect(conversationOf({ payload: {}, evidence: ["quote", { conversation_id: "a" }] })).toBe("a");
    expect(conversationOf({ payload: {}, evidence: [] })).toBeNull();
  });
});
