// Silent handover. When the bot cannot answer, staff are told and the customer is not: a line such as
// "staf kami akan balas dalam chat ini" shows that a machine wrote it. The prompt says so; this makes sure of it.
import { isWithinOfficeHours, localParts, hm, DEFAULT_OFFICE_HOURS, DEFAULT_TZ, type DayKey, type OfficeHours } from "./time.ts";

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

const DAYS: DayKey[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MALAY: Record<DayKey, string> = { sun: "Ahad", mon: "Isnin", tue: "Selasa", wed: "Rabu", thu: "Khamis", fri: "Jumaat", sat: "Sabtu" };

const ENGLISH: Record<DayKey, string> = { sun: "Sunday", mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday" };

/** Outside office hours: the one line the customer gets, naming the next working morning. null while the office is open. */
export function closedLine(now: Date, hours: OfficeHours | null | undefined, tz = DEFAULT_TZ, o: { english?: boolean; holidays?: string[] } = {}): string | null {
  const h = hours ?? DEFAULT_OFFICE_HOURS;
  const off = (i: number) => (o.holidays ?? []).includes(new Date(now.getTime() + 8 * 3600_000 + i * 86400_000).toISOString().slice(0, 10));
  if (isWithinOfficeHours(now, h, tz) && !off(0)) return null;
  const p = localParts(now, tz);
  const today = DAYS.indexOf(p.weekday);
  for (let i = 0; i < 15; i++) {
    const day = DAYS[(today + i) % 7], span = h[day];
    if (!span || off(i) || (i === 0 && p.minutesOfDay >= hm(span[0]))) continue;
    if (o.english) return `Thank you, we will reply ${i === 0 ? "this morning" : i === 1 ? "tomorrow morning" : `on ${ENGLISH[day]} morning`}.`;
    return `Terima kasih cik, kami balas ${i === 0 ? "pagi ni" : i === 1 ? "esok pagi" : `pagi ${MALAY[day]}`} ya.`;
  }
  return null;
}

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
