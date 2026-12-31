// When NOT to answer, and how not to say the same thing twice.
// A 👍 on a message, a sticker, "ok" or "terima kasih" after we already closed politely needs no reply:
// answering each one is what made the bot repeat itself ("Sama-sama, cik…" twice in a row).
import { sameMessage } from "../ai/prompt.ts";

export interface QuietMsg { direction: string; type: string; body: string | null; meta?: Record<string, unknown> | null }

const CORE = new Set("ok okay okey okeh oke okx okie k kk baik baiklah bek noted alright faham roger terima kasih terimakasih trimas tq tqvm tqsm ty thanks thank thankyou tkasih tenkiu sama sama2 samasama welcome amin aamiin insyaallah inshaallah".split(" "));
const FILLER = new Set("ya yer ye yaa la lah je jer dah sangat banyak banyak2 atas info maklumat bantuan cik puan tuan encik en kak bro sis dik so very much you u".split(" "));
const THANKS = /terima\s?kasih|trimas|\btq|\bty\b|thank|tkasih/i;
const NEGATIVE = /[👎😡😠🤬😢😭❓❔🤔]/u;

const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);

/** "ok", "baik tq", "👍", "terima kasih ya" – nothing in it to answer. */
export function isAcknowledgement(text: string | null | undefined): boolean {
  const raw = (text ?? "").trim();
  if (!raw || raw.includes("?") || NEGATIVE.test(raw)) return false;
  const w = words(raw);
  if (!w.length) return /\p{Extended_Pictographic}/u.test(raw);
  return w.length <= 8 && w.some((x) => CORE.has(x)) && w.every((x) => CORE.has(x) || FILLER.has(x));
}

/** A question a bare "ok" or 👍 does answer: "Nak saya teruskan untuk lock seat?", "Masih berminat?" – not "Bulan apa?". */
export function asksYesNo(text: string | null | undefined): boolean {
  return ((text ?? "").match(/[^.!?\n]+\?/g) ?? []).some((q) =>
    /\b(nak|mahu|hendak|boleh|okay|ok|setuju|sesuai|berminat|teruskan|proceed|betul|shall|want|would)\b/i.test(q)
    && !/\b(apa|bila|berapa|brp|mana|siapa|kenapa|tahu|beritahu|bagitahu|maklumkan|taip|nyatakan|bagi|beri)\b/i.test(q));
}

/** WhatsApp cannot show us these; they carry nothing new to answer (the photos of an album arrive on their own). */
const SILENT_UNSUPPORTED = new Set(["edit", "album", "pin", "reaction", "keep_in_chat", "poll_update"]);

/**
 * Does the customer's latest burst need an answer? `history` is oldest first.
 * Everything the customer sent since our last message counts, so "Bulan apa ada?" followed by 👍 is still answered.
 */
export function needsAnswer(history: QuietMsg[]): boolean {
  const h = history.filter((m) => !["event", "tool", "note"].includes(m.type));
  let i = h.length;
  while (i > 0 && h[i - 1].direction === "in") i--;
  const burst = h.slice(i);
  if (!burst.length) return true;
  let j = i;
  while (j > 0 && h[j - 1].direction === "out") j--;
  const ours = h.slice(j, i);
  if (!ours.length) return true; // first contact is always greeted
  const kind = (m: QuietMsg): "content" | "ack" | "nothing" => {
    if (m.type === "reaction") return !m.body ? "nothing" : NEGATIVE.test(m.body) ? "content" : "ack"; // no emoji = the reaction was taken back
    if (m.type === "sticker") return "ack";
    if (m.type === "unsupported") return SILENT_UNSUPPORTED.has(String(m.meta?.unsupported_type ?? "")) || burst.length > 1 ? "nothing" : "content";
    if (m.type === "text") return isAcknowledgement(m.body) ? "ack" : "content";
    return "content";
  };
  const kinds = burst.map(kind);
  if (kinds.includes("content")) return true;
  if (!kinds.includes("ack")) return false;
  if (ours.some((m) => asksYesNo(m.body))) return true;
  // One "sama-sama" is polite; a second one is the repetition we are avoiding.
  const thanked = burst.some((m) => m.type === "text" && THANKS.test(m.body ?? ""));
  const closed = ours.some((m) => /sama-sama|terima kasih|bila-bila|jumpa lagi|mesej (saja|sahaja)|sedia (bantu|membantu)|maklumkan (saja|sahaja)/i.test(m.body ?? ""));
  return thanked && !closed;
}

const norm = (s: string) => words(s.replace(/^\*[^*\n]+\*\n/, "")).join(" ");
const digits = (s: string) => new Set(s.match(/\d+/g) ?? []);

/** The same words, whatever the punctuation, capitals or the name line above it. */
export const sameText = (a: string, b: string): boolean => !!norm(a) && norm(a) === norm(b);

/** Says nothing the customer has not just been told: same words, and no date, price or number that is new. */
export function repeatsEarlier(body: string, earlier: string[]): boolean {
  const n = norm(body);
  if (!n) return true;
  return earlier.some((e) => {
    if (norm(e) === n) return true;
    const old = digits(e);
    return sameMessage(e.replace(/^\*[^*\n]+\*\n/, ""), body) && [...digits(body)].every((d) => old.has(d));
  });
}

/** "Saya dah jawab di atas ya": a short line that only points at an answer, written after the answer itself. */
export function pointsBack(body: string): boolean {
  const t = body.replace(/^\*[^*\n]+\*\n/, "").trim();
  return t.length <= 90 && /\b(dah|sudah|telah|already)\b.*\b(jawab|jelaskan|terangkan|beritahu|nyatakan|answered|explained)\b.*\b(atas|tadi|above|earlier)\b/i.test(t);
}

/** Drops the messages of a reply that repeat what was just said. If all of them do, the customer asked again and gets the answer again. */
export function withoutRepeats(parts: string[], earlier: string[]): string[] {
  const fresh = parts.filter((p) => !repeatsEarlier(p, earlier));
  return fresh.length ? fresh : parts;
}
