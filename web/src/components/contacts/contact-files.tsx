"use client";
import { Skeleton } from "@/components/ui/misc";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { downloadMedia, mediaFileName, openMedia } from "@/lib/media";
import { cn, fmtDate } from "@/lib/utils";

interface FileRow { id: string; type: string; media_path: string; media_mime: string | null; media_filename: string | null; created_at: string; body: string | null }

const ICON: Record<string, string> = { document: "📄", image: "🖼️", video: "🎬" };

/** Every document, photo and video this customer has sent us, across all their chats. Nobody has to save them here: they appear on their own. */
export function ContactFiles({ contactId, compact = false, refreshKey }: { contactId: string; compact?: boolean; refreshKey?: string | number }) {
  const [rows, setRows] = useState<FileRow[] | null>(null);
  const [all, setAll] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    let off = false;
    supabaseBrowser().from("messages")
      .select("id, type, media_path, media_mime, media_filename, created_at, body, conversation:conversations!inner(contact_id)")
      .eq("conversation.contact_id", contactId).eq("direction", "in").in("type", ["document", "image", "video"]).not("media_path", "is", null)
      .order("created_at", { ascending: false }).limit(100)
      .then(({ data, error }) => { if (!off) { setRows((data ?? []) as unknown as FileRow[]); setMsg(error?.message ?? ""); } });
    return () => { off = true; };
  }, [contactId, refreshKey]);
  if (rows === null) return <Skeleton rows={compact ? 2 : 3} className={compact ? "" : "p-5"} />;
  if (!rows.length) return <p className={cn("text-muted", compact ? "text-[13px]" : "p-5 text-sm")}>{msg || "Nothing yet. Documents and photos the customer sends appear here."}</p>;
  const limit = compact ? 4 : 12;
  const shown = all ? rows : rows.slice(0, limit);
  return (
    <div className={compact ? "flex flex-col gap-1.5" : ""}>
      <ul className={compact ? "flex flex-col gap-1.5" : "divide-y divide-line"}>
        {shown.map((r) => {
          const name = mediaFileName(r);
          return (
            <li key={r.id} className={cn("flex items-center gap-2.5", compact ? "text-[13px]" : "px-5 py-2.5 text-sm")}>
              <span aria-hidden>{ICON[r.type] ?? "📎"}</span>
              <button type="button" title="Open" className="min-w-0 flex-1 text-left" onClick={async () => setMsg((await openMedia(r.media_path)) ?? "")}>
                <span className="block truncate font-semibold text-ink hover:underline">{name}</span>
                <span className="block truncate text-xs text-muted">{fmtDate(r.created_at)}{!compact && r.body ? ` · ${r.body}` : ""}</span>
              </button>
              <button type="button" aria-label={`Download ${name}`} title="Download" className="flex h-8 shrink-0 items-center rounded-lg border border-input bg-white px-2.5 text-xs font-semibold text-body hover:bg-panel"
                onClick={async () => setMsg((await downloadMedia(r.media_path, name)) ?? "")}>{compact ? "⬇" : "⬇ Download"}</button>
            </li>
          );
        })}
      </ul>
      {rows.length > limit ? <button type="button" className={cn("text-left text-xs font-semibold text-brand", !compact && "px-5 py-3")} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${rows.length}`}</button> : null}
      {msg ? <p role="alert" className={cn("text-xs text-danger", !compact && "px-5 pb-3")}>{msg}</p> : null}
    </div>
  );
}
