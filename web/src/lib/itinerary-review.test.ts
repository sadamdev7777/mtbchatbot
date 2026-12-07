import { describe, expect, it } from "vitest";
import { reviewLabel, reviewState, reviewTotals, type ReviewRow } from "./itinerary-review";

const row = (p: Partial<ReviewRow>): ReviewRow => ({ agent_id: "a", files: 1, questions: 10, answered: 0, applied: false, next_itinerary_id: "i", ...p });

describe("itinerary review progress", () => {
  it("knows each stage", () => {
    expect(reviewState(undefined)).toBe("no_file");
    expect(reviewState(row({ files: 0, questions: 0 }))).toBe("no_file");
    expect(reviewState(row({}))).toBe("not_started");
    expect(reviewState(row({ answered: 4 }))).toBe("partly");
    expect(reviewState(row({ answered: 10 }))).toBe("not_sent");
    expect(reviewState(row({ answered: 10, applied: true }))).toBe("done");
    expect(reviewState(row({ questions: 0, applied: true }))).toBe("done");
  });
  it("labels progress in plain words", () => {
    expect(reviewLabel(row({ answered: 4 }))).toBe("Itinerary: 4/10 answered");
    expect(reviewLabel(row({ answered: 10, applied: true }))).toBe("Itinerary reviewed");
  });
  it("adds up the team", () => {
    const rows = { a: row({ answered: 10, applied: true }), b: row({ agent_id: "b", answered: 3 }) };
    expect(reviewTotals(["a", "b", "c"], rows)).toEqual({ agents: 3, done: 1, todo: 2, questionsLeft: 7 });
  });
});
