import { supabaseBrowser } from "@/lib/supabase/client";

const EXT: Record<string, string> = {
  "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "video/mp4": "mp4", "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp4": "m4a",
  "application/msword": "doc", "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
};

/** A sensible file name for something a customer sent: their own name for it, or "photo 2026-12-07.jpg". */
export function mediaFileName(m: { type: string; media_mime: string | null; media_filename: string | null; media_path: string | null; created_at: string }): string {
  if (m.media_filename) return m.media_filename;
  const mime = (m.media_mime ?? "").split(";")[0].trim();
  const fromPath = /\.([a-z0-9]{2,5})$/i.exec(m.media_path ?? "")?.[1];
  const ext = EXT[mime] ?? fromPath ?? "bin";
  const kind = m.type === "image" ? "photo" : m.type;
  return `${kind} ${m.created_at.slice(0, 10)}.${ext}`;
}

/** Saves a stored chat file to the device under the given name. */
export async function downloadMedia(path: string, filename: string): Promise<string | null> {
  const { data, error } = await supabaseBrowser().storage.from("media").createSignedUrl(path, 300, { download: filename });
  if (error || !data?.signedUrl) return error?.message ?? "The file could not be opened";
  const a = document.createElement("a");
  a.href = data.signedUrl;
  a.download = filename;
  a.rel = "noreferrer";
  document.body.appendChild(a);
  a.click();
  a.remove();
  return null;
}

export async function openMedia(path: string): Promise<string | null> {
  const { data, error } = await supabaseBrowser().storage.from("media").createSignedUrl(path, 300);
  if (error || !data?.signedUrl) return error?.message ?? "The file could not be opened";
  window.open(data.signedUrl, "_blank", "noreferrer");
  return null;
}
