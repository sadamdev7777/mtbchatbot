import { describe, expect, it } from "vitest";
import { MIN_PASSWORD, passwordError, suggestPassword } from "./password";

describe("passwordError", () => {
  it("explains a weak password and says nothing was changed", () => {
    const t = passwordError("Password is known to be weak and easy to guess, please choose a different one.");
    expect(t).toMatch(/^Password not changed/);
    expect(t).toContain("weak and easy to guess");
  });
  it("explains reuse, length and expired links", () => {
    expect(passwordError("New password should be different from the old password.")).toContain("already the current password");
    expect(passwordError("Password should be at least 8 characters.")).toContain("at least 8");
    expect(passwordError("Auth session missing!")).toContain("expired");
  });
  it("keeps an unknown reason", () => expect(passwordError("Database is down")).toBe("Password not changed: Database is down"));
});

describe("suggestPassword", () => {
  it("is long enough and different each time", () => {
    const a = suggestPassword();
    expect(a.length).toBeGreaterThan(MIN_PASSWORD);
    expect(a).not.toBe(suggestPassword());
  });
});
