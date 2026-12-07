import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** First letter of up to two words. Emoji, symbols and punctuation in a WhatsApp name are skipped ("£ MOHAMMAD BALAL" → "MB"). */
export function initials(name: string | null | undefined): string {
  const words = (name ?? "").split(/\s+/).map((w) => w.match(/[\p{L}\p{N}]/u)?.[0]).filter(Boolean) as string[];
  return words.slice(0, 2).map((c) => c.toUpperCase()).join("") || "?";
}

/** How long someone has waited, readable at a glance: "12m", "4h 43m", "1d 14h". */
export function waitLabel(since: string | null | undefined, now = Date.now()): string {
  if (!since) return "";
  const m = Math.max(0, Math.floor((now - Date.parse(since)) / 60_000));
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h ${m % 60}m`;
  return `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`;
}
/** Waiting an hour is late; waiting a day is a customer we have probably lost. */
export function waitTone(since: string | null | undefined, now = Date.now()): "ok" | "late" | "lost" {
  const m = since ? (now - Date.parse(since)) / 60_000 : 0;
  return m >= 1440 ? "lost" : m >= 60 ? "late" : "ok";
}

export function rm(n: number | null | undefined): string {
  if (n === null || n === undefined) return "–";
  return "RM" + n.toLocaleString("en-MY", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

export function timeAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "";
  const s = Math.max(0, Math.floor((now - Date.parse(iso)) / 1000));
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

/** "just now", "5m ago", "3h ago": timeAgo with wording that also reads right in the first minute. */
export function ago(iso: string | null | undefined, now = Date.now()): string {
  const t = timeAgo(iso, now);
  return !t ? "" : t === "now" ? "just now" : `${t} ago`;
}

export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleTimeString("en-MY", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kuala_Lumpur" });
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-MY", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kuala_Lumpur" });
}

/** Label chip colours with readable contrast: 10% tint background, text darkened toward black. */
export function labelStyle(colour: string): { background: string; color: string } {
  return { background: `${colour}1A`, color: `color-mix(in srgb, ${colour} 65%, #000)` };
}
