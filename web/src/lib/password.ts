export const MIN_PASSWORD = 10;

/**
 * Turns the sign-in service's password errors into words staff can act on. A rejected password is
 * NOT saved, so every message says so: people used to miss the refusal and then could not log in.
 */
export function passwordError(message: string): string {
  if (/weak|easy to guess|pwned|compromised|leaked/i.test(message)) {
    return "Password not changed: it is weak and easy to guess. Avoid common ones such as 12345678, password123 or a name with a year. Try three unrelated words and a number.";
  }
  if (/different from the old|same.*password/i.test(message)) return "Password not changed: this is already the current password. Pick a new one.";
  const n = /at least (\d+) characters/i.exec(message);
  if (n) return `Password not changed: use at least ${n[1]} characters.`;
  if (/session|jwt|expired|not authenticated/i.test(message)) return "Password not changed: this link has expired. Ask for a new one.";
  return `Password not changed: ${message}`;
}

const WORDS = "amber anchor basket bridge candle canyon carbon cedar copper coral cotton desert dolphin ember falcon forest garden ginger harbor hazel island jacket jungle kettle ladder lantern lemon maple marble meadow mirror monsoon mango orchid paddle pepper pillow planet pocket quartz ribbon river rocket saddle saffron silver summit tiger timber tulip tunnel velvet violet walnut willow window yellow zebra".split(" ");

/** Four random words and a number: easy to read out over the phone, hard to guess. */
export function suggestPassword(): string {
  const r = crypto.getRandomValues(new Uint32Array(5));
  return [0, 1, 2, 3].map((i) => WORDS[r[i] % WORDS.length]).join("-") + `-${10 + (r[4] % 90)}`;
}
