// Silent handover. When the bot cannot answer, staff are told and the customer is not: a line such as
// "staf kami akan balas dalam chat ini" shows that a machine wrote it. The prompt says so; this makes sure of it.
import { isWithinOfficeHours, localParts, hm, DEFAULT_OFFICE_HOURS, DEFAULT_TZ, type OfficeHours } from "./time.ts";

const WHO = /\b(staf|staff|pasukan|team|pegawai|konsultan|consultant)\b/i;
const WILL = /\b(akan|nanti|minta|biar|tunggu|sambung(kan)?|serah(kan)?|maklumkan|will)\b/i;
const DO = /\b(balas|membalas|reply|jawab|menjawab|hubungi|menghubungi|contact|sambung\w*|menyambung|serah\w*|bantu|membantu|urus\w*|semak\w*|menyemak\w*|sahkan|maklum\w*|beritahu|teruskan|follow[- ]?up|update|check|tengok|bagi|beri)\b/i;
// How booking works ("selepas isi borang, staf akan sahkan seat") is information, not a handover.
// An honest answer to "are you a bot?" may offer a person.
const FINE = /\b(borang|bayar\w*|deposit|invo\w*|resit|selepas|setelah|tour leader|AI)\b/i;
// The rest of such a promise, without the word "staf": "Mereka akan hubungi cik", "Farah akan balas", "Kalau tiada yang respon, maklumkan semula".
const SOMEONE = /\b(we|they|someone|somebody|(our|the|a) (staff|team|colleague|staff member|consultant)|staff) will (\w+ )?(get back|reply|respond|contact|reach out|follow up|assist|call you)\b|\bakan (segera |terus )?(balas|membalas|reply|hubungi|menghubungi)\b|\b(mereka|rakan saya) akan\b|\b(dah|sudah|telah) (saya |kami )?(serahkan|sampaikan|maklumkan|minta)\b.*\b(staf|staff|pasukan|team)\b|\b(staf|staff|pasukan)\b.*\bsedang (semak|menyemak)\b/i;
const CHASE = /\b(kalau|jika|jikalau)\b.*\b(tiada|tak ada|belum|lama|l+ambat)\b.*\b(respons?|balas\w*|dibalas|membalas|menghubungi|hubungi|menyambut)\b/i;
// The model reporting on its own work instead of talking to the customer.
const NOTE = /\b(i'?ve|i have|i'?ll|i will|i am|i'm) (left|leaving|marked|handed|handing|alerted|passed|passing|flagged|notified)\b|\bthe (sender|customer)\b|\bhanded (over|to)\b|\bno (reply|message|response) (is |was )?(needed|sent|written|to send)|\btiada (mesej|balasan) (dihantar|untuk dihantar|kepada)/i;
const CONDITION = /^\s*(kalau|jika|bila|apabila|lepas tu|nanti)\b/i;

const isHandoverTalk = (s: string) => SOMEONE.test(s) || CHASE.test(s) || (WHO.test(s) && WILL.test(s) && DO.test(s) && !FINE.test(s));

/** The message without its "staff will answer you" sentences ("" when nothing else was in it), and whether it promised that somebody will. */
export function hideHandover(text: string): { text: string; promised: boolean } {
  // Asked "are you a bot?", it says so and may offer a person: that answer goes out whole.
  if (/\bAI\b/.test(text)) return { text: text.trim(), promised: false };
  if (NOTE.test(text.replace(/’/g, "'"))) return { text: "", promised: false };
  let promised = false;
  const out = text.split("\n").map((line) => {
    const kept = line.split(/(?<=[.!?])\s+/).filter((s) => {
      if (!isHandoverTalk(s)) return true;
      if (!CONDITION.test(s)) promised = true;
      return false;
    });
    return line.trim() && !kept.length ? null : kept.join(" ");
  }).filter((l): l is string => l !== null).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  // Only a crumb left ("Baik cik.", "Boleh ya cik?"): not worth sending on its own.
  if (out !== text.trim() && out.replace(/[^\p{L}\p{N}]/gu, "").length < (out.includes("?") ? 14 : 25)) return { text: "", promised };
  return { text: out, promised };
}

export const withoutHandoverTalk = (text: string): string => hideHandover(text).text;

/**
 * Outside office hours: the one line the customer gets when the bot has no answer; null while the office is open.
 * It never names a day or a time: "kami balas pagi Isnin" tells a customer to go away for two days.
 */
export function closedLine(now: Date, hours: OfficeHours | null | undefined, tz = DEFAULT_TZ, o: { english?: boolean; holidays?: string[]; title?: string; /** "question": one answer is missing, the assistant itself asks. "person": the customer wants or needs somebody. null: no assistant on this chat. */ as?: "question" | "person" | null } = {}): string | null {
  if (isWithinOfficeHours(now, hoursToday(hours, o.holidays, now, tz), tz)) return null;
  const t = o.title ?? "cik";
  if (o.as === "question") return o.english ? "Good question, let me check this with my manager first. I'll update you here as soon as I have the answer :)" : `Baik ${t}, soalan ni saya check dengan manager saya dulu ya. Dapat je jawapan, saya update di sini :)`;
  if (o.as === "person") return o.english ? "Alright, let me pass this to my manager first. I'll update you here :)" : `Baik ${t}, saya bawa hal ni pada manager saya dulu ya. Nanti saya update di sini :)`;
  return o.english ? "Thank you, let us check on that and we will update you here." : `Baik ${t}, kami semak dulu ya. Nanti kami maklumkan di sini.`;
}

/** How to address a customer, from the title on their enquiry form; "cik" when it is not known. */
export function titleOf(name: string | null | undefined): string {
  const t = /^\s*(encik|en\.?|tuan|puan|pn\.?|cik)\b/i.exec(name ?? "")?.[1].toLowerCase().replace(".", "");
  return t === "encik" || t === "en" ? "encik" : t === "tuan" ? "tuan" : t === "puan" || t === "pn" ? "puan" : "cik";
}

export const CHASE_GAP_MINUTES = 10;
// Written as one person talking, in the owner's own words: "kami masih semak soalan encik" sounded like a machine.
const CHASE_LINES = [
  { ms: (_t: string) => "Maaf ya, saya masih check lagi soalan tadi dengan manager saya. Dapat je jawapan, saya update asap :)", en: "Sorry, I'm still checking this with my manager. I'll update you as soon as I have the answer :)" },
  { ms: (t: string) => `Maaf sangat buat ${t} tertunggu. Saya dah tanya manager saya sekali lagi, dapat je jawapan saya terus bagitahu ya :)`, en: "So sorry to keep you waiting. I've asked my manager again and will tell you the moment I hear back :)" },
  { ms: (t: string) => `Saya tak lupa soalan ${t} tadi ya :) Tengah tunggu jawapan manager saya. Terima kasih sebab sabar.`, en: "I haven't forgotten your question :) I'm waiting for my manager's answer. Thank you for being patient." },
];
const CHASE_SENT = /masih check lagi soalan|dah tanya manager saya sekali lagi|tak lupa soalan|still checking this with my manager|asked my manager again|haven't forgotten your question|masih semak soalan|masih dalam semakan/i;
export const isChaseLine = (body: string | null | undefined) => CHASE_SENT.test(body ?? "");

/**
 * The customer writes again while their question waits for staff and the bot has nothing to say. Silence reads as being
 * ignored, so they get one short line: at most three while the question is open, ten minutes apart, never the same words.
 */
export function chaseLine(sent: { created_at: string }[], now: Date, o: { title?: string; english?: boolean } = {}): string | null {
  const line = CHASE_LINES[sent.length];
  if (!line || sent.some((m) => now.getTime() - Date.parse(m.created_at) < CHASE_GAP_MINUTES * 60_000)) return null;
  return o.english ? line.en : line.ms(o.title ?? "cik");
}

/** "Tlg respon", "hello?", "mana jawapannya": asking for an answer, in a chat only a person may continue. */
export const isChasing = (text: string | null | undefined): boolean =>
  /\b(tlg|tolong|respon\w*|respond|reply|balas|jawab|jawapan|tunggu|lama(nya)?|hello|helo|hai|hi|update|bila|any news|waiting)\b|\?\s*$/i.test(text ?? "");

/** Office hours with today shut when today is one of the company's holidays (dates as YYYY-MM-DD, Malaysia time). */
export function hoursToday(hours: OfficeHours | null | undefined, holidays: unknown, now = new Date(), tz = DEFAULT_TZ): OfficeHours {
  const h = hours ?? DEFAULT_OFFICE_HOURS;
  const today = new Date(now.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
  return Array.isArray(holidays) && holidays.includes(today) ? { ...h, [localParts(now, tz).weekday]: null } : h;
}

/** When the office last closed (now while it is open): the line above is sent once per closed period. */
export function closedSince(now: Date, hours: OfficeHours | null | undefined, tz = DEFAULT_TZ): Date {
  const h = hours ?? DEFAULT_OFFICE_HOURS;
  let t = now.getTime();
  for (let i = 0; i < 7 * 96 && !isWithinOfficeHours(new Date(t), h, tz); i++) t -= 15 * 60_000;
  return new Date(t);
}

/** Minutes a chat has waited while the office was open today: a wait from last night starts counting this morning. */
export function officeMinutesWaited(since: string | Date, now: Date, hours: OfficeHours | null | undefined, tz = DEFAULT_TZ): number {
  const span = (hours ?? DEFAULT_OFFICE_HOURS)[localParts(now, tz).weekday];
  const total = (now.getTime() - new Date(since).getTime()) / 60_000;
  return span ? Math.floor(Math.min(total, localParts(now, tz).minutesOfDay - hm(span[0]))) : 0;
}
