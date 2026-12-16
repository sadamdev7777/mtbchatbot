// Pictures a customer sends (an ad, a poster, a screenshot) are shown to the agent so it can read them.
import { db } from "../db.ts";
import type { TranscriptMessage } from "./prompt.ts";

const SHOWABLE = ["image/jpeg", "image/png", "image/webp", "image/gif"];
/** Only the newest pictures are shown, and only while they are still part of the current exchange: each one is paid for on every turn. */
export const MAX_IMAGES = 2;
const LOOKBACK = 12;
const MAX_BYTES = 4_000_000;

const b64 = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

/** Which messages get their picture loaded: the customer's newest pictures among the last few messages. */
export function pickImages<T extends { direction: string; type: string; media_path?: string | null; media_mime?: string | null }>(t: T[]): T[] {
  return t.slice(-LOOKBACK).filter((m) => m.direction === "in" && m.type === "image" && !!m.media_path && SHOWABLE.includes(String(m.media_mime ?? "").toLowerCase())).slice(-MAX_IMAGES);
}

/** Loads those pictures from storage. A picture that cannot be loaded is simply left out; the agent then says it cannot open it. */
export async function attachImages(t: TranscriptMessage[], companyId: string): Promise<TranscriptMessage[]> {
  for (const m of pickImages(t)) {
    // Media is kept under the company's own folder; never read anything outside it.
    if (!m.media_path!.startsWith(`${companyId}/`)) continue;
    try {
      const { data: file } = await db().storage.from("media").download(m.media_path!);
      if (!file) continue;
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!bytes.length || bytes.length > MAX_BYTES) continue;
      m.image = { mime: String(m.media_mime).toLowerCase(), data: b64(bytes) };
    } catch { /* shown as a picture that could not be opened */ }
  }
  return t;
}
