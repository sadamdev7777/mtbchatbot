import { createHash, randomBytes } from "node:crypto";

export const SHARE_DAYS = [1, 7, 30] as const;
export function newShareToken(): string { return randomBytes(24).toString("base64url"); }
export function hashShareToken(token: string): string { return createHash("sha256").update(token).digest("hex"); }

/**
 * What an outside reader must not get from a shared chat: identity card numbers, card numbers and other long
 * digit runs are blanked, keeping only enough shape to follow the conversation.
 */
export function maskSensitive(text: string): string {
  return text
    // Malaysian IC: 6 digits, 2, 4 (with or without dashes or spaces)
    .replace(/\b\d{6}[-\s]?\d{2}[-\s]?\d{4}\b/g, "•••••• •• ••••")
    // Card numbers and other 13 to 19 digit runs, with or without separators
    .replace(/\b(?:\d[ -]?){13,19}\b/g, (m) => (m.replace(/\D/g, "").length >= 13 ? "•••• •••• •••• ••••" : m))
    // Passport-style: a letter followed by 7 or 8 digits
    .replace(/\b[A-Z]\d{7,8}\b/g, "•••••••••");
}

/** +60 10-977 3880 → +60 10-••• ••80: enough to recognise the customer, not enough to contact them. */
export function maskPhone(waId: string): string {
  const d = waId.replace(/\D/g, "");
  return d.length < 6 ? "•••" : `+${d.slice(0, 4)} ••• ••${d.slice(-2)}`;
}
