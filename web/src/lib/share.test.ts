import { describe, expect, it } from "vitest";
import { hashShareToken, maskPhone, maskSensitive, newShareToken } from "./share";

describe("shared chat links", () => {
  it("makes long unguessable tokens and stores only a hash", () => {
    const a = newShareToken(), b = newShareToken();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(32);
    expect(hashShareToken(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashShareToken(a)).not.toContain(a);
  });
  it("blanks identity and card numbers but leaves ordinary text and prices", () => {
    expect(maskSensitive("IC saya 900101-10-1234 ya")).toBe("IC saya •••••• •• •••• ya");
    expect(maskSensitive("ic 900101101234")).toBe("ic •••••• •• ••••");
    expect(maskSensitive("kad 4111 1111 1111 1111")).toBe("kad •••• •••• •••• ••••");
    expect(maskSensitive("passport A12345678")).toBe("passport •••••••••");
    expect(maskSensitive("RM9,990 seorang, 2-10 April 2027, 5 orang")).toBe("RM9,990 seorang, 2-10 April 2027, 5 orang");
  });
  it("hides most of a phone number", () => {
    expect(maskPhone("60109773880")).toBe("+6010 ••• ••80");
  });
});
