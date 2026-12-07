import { describe, expect, it } from "vitest";
import { isUnread, previewSender } from "./reads";

describe("unread chats", () => {
  it("is unread when the customer wrote after the last open", () => {
    expect(isUnread("2026-12-07T10:00:00Z", "2026-12-07T10:05:00Z")).toBe(true);
    expect(isUnread("2026-12-07T10:10:00Z", "2026-12-07T10:05:00Z")).toBe(false);
    expect(isUnread(undefined, "2026-12-07T10:05:00Z")).toBe(true);
    expect(isUnread(undefined, null)).toBe(false);
  });
});

describe("who wrote last", () => {
  it("names the bot or says You for our own messages", () => {
    expect(previewSender("*Nura*\nBaik puan", "2026-12-07T10:00:00Z", "2026-12-07T10:01:00Z", "Sadam")).toBe("Nura: ");
    expect(previewSender("*Sadam*\nok", "2026-12-07T10:00:00Z", "2026-12-07T10:01:00Z", "sadam")).toBe("You: ");
  });
  it("says nothing when the customer wrote last", () => {
    expect(previewSender("Date ni ok ke?", "2026-12-07T10:01:00Z", "2026-12-07T10:01:00Z", "Sadam")).toBe("");
  });
});
