import { describe, expect, it } from "vitest";
import { mediaFileName } from "./media";

describe("file name for something a customer sent", () => {
  it("keeps the customer's own file name", () => {
    expect(mediaFileName({ type: "document", media_mime: "application/pdf", media_filename: "Passport Ali.pdf", media_path: "c/in/x", created_at: "2026-12-07T02:00:00Z" })).toBe("Passport Ali.pdf");
  });
  it("names a photo by its date", () => {
    expect(mediaFileName({ type: "image", media_mime: "image/jpeg", media_filename: null, media_path: "c/in/abc", created_at: "2026-12-07T02:00:00Z" })).toBe("photo 2026-12-07.jpg");
  });
  it("falls back to the stored extension", () => {
    expect(mediaFileName({ type: "video", media_mime: null, media_filename: null, media_path: "c/in/abc.mov", created_at: "2026-12-07T02:00:00Z" })).toBe("video 2026-12-07.mov");
  });
});
