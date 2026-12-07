"use client";
import { useEffect, useState } from "react";
import type { Directory } from "@/lib/directory";
import { downloadMedia, mediaFileName } from "@/lib/media";
import { supabaseBrowser } from "@/lib/supabase/client";
import { stripPrefix, type Message } from "@/lib/types";
import { plainWa } from "@/lib/wa-format";
import { WaText } from "./wa-text";
import { cn, fmtTime } from "@/lib/utils";

function Ticks({ status }: { status: string }) {
  if (status === "failed") return null;
  const label = { queued: "Sending", sent: "Sent", delivered: "Delivered", read: "Read", received: "" }[status] ?? status;
  const marks = status === "sent" ? "✓" : status === "delivered" || status === "read" ? "✓✓" : status === "queued" ? "🕓" : "";
  return label ? <span title={label} className={cn(status === "read" && "text-info")}>{marks} {label}</span> : null;
}

/** One line that stands for a message when it is quoted: its text, or what kind of file it is. */
export function messageSnippet(m: Message): string {
  const text = plainWa((m.direction === "in" ? m.body : stripPrefix(m.body ?? "")) ?? "").replace(/\s+/g, " ").trim();
  if (text) return text.length > 140 ? `${text.slice(0, 140)}…` : text;
  return m.type === "image" ? "Photo" : m.type === "video" ? "Video" : m.type === "audio" ? "Voice message" : m.type === "document" ? m.media_filename ?? "Document" : m.type === "sticker" ? "Sticker" : "Message";
}

function Download({ m }: { m: Message }) {
  const [msg, setMsg] = useState("");
  if (!m.media_path) return null;
  return (
    <button type="button" className="mt-1 block text-[11px] font-semibold text-brand underline-offset-2 hover:underline"
      onClick={async () => setMsg((await downloadMedia(m.media_path!, mediaFileName(m))) ?? "")}>{msg || "⬇ Download"}</button>
  );
}

function Media({ m }: { m: Message }) {
  const [url, setUrl] = useState<string | null>(null);
  const [zoom, setZoom] = useState(false);
  useEffect(() => {
    if (!m.media_path) return;
    supabaseBrowser().storage.from("media").createSignedUrl(m.media_path, 3600).then(({ data }) => setUrl(data?.signedUrl ?? null));
  }, [m.media_path]);
  if (!m.media_path) return <p className="text-xs italic text-muted">[{m.type}] media not available</p>;
  if (!url) return <p className="text-xs text-muted">Loading {m.type}…</p>;
  if (m.type === "image" || m.type === "sticker") {
    return (
      <>
        <button type="button" onClick={() => setZoom(true)} aria-label="Open image full screen" className="block"><img src={url} alt={m.media_filename ?? "Image from chat"} className="max-h-64 rounded-md" /></button>
        {zoom ? (
          <div role="dialog" aria-modal="true" aria-label="Image" className="fixed inset-0 z-[70] flex flex-col bg-black/95 pt-[env(safe-area-inset-top)]" onClick={() => setZoom(false)}>
            <div className="flex justify-between p-2">
              <a href={url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="flex h-11 items-center rounded-lg px-3 text-sm font-semibold text-white no-underline hover:text-white">Open original</a>
              <button type="button" onClick={() => setZoom(false)} className="flex h-11 items-center rounded-lg px-3 text-sm font-semibold text-white">Close</button>
            </div>
            <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-2"><img src={url} alt={m.media_filename ?? "Image from chat"} className="max-h-full max-w-full object-contain" /></div>
          </div>
        ) : null}
        {m.type === "image" ? <Download m={m} /> : null}
      </>
    );
  }
  if (m.type === "audio") return <audio controls src={url} className="max-w-full" />;
  if (m.type === "video") return <><video controls src={url} className="max-h-64 rounded-md" /><Download m={m} /></>;
  return <><a href={url} target="_blank" rel="noreferrer" className="text-sm font-semibold">📄 {m.media_filename ?? "Document"}</a><Download m={m} /></>;
}

export function MessageBubble({ m, dir, onTeach, quoted, onReply, contactName }: {
  m: Message; dir: Directory; onTeach?: (m: Message) => void;
  /** The message this one answers, when it is still in view. */ quoted?: Message | null;
  onReply?: (m: Message) => void; contactName?: string;
}) {
  if (m.type === "event") {
    const handover = m.meta?.kind === "needs_staff" || m.meta?.kind === "handover";
    return (
      <div className={cn("self-center max-w-[80%] rounded-lg px-3 py-2 text-center text-[13px]", handover ? "bg-note text-warn-ink" : "bg-white text-muted")}>
        {m.body} <span className="ml-1 text-[11px] opacity-70">{fmtTime(m.created_at)}</span>
      </div>
    );
  }
  if (m.type === "tool") {
    return <p className="self-end text-[11px] text-muted">{m.body}</p>;
  }
  if (m.is_internal_note) {
    const who = dir.member(m.sender_member_id)?.display_name ?? "Staff";
    const mentions: string[] = m.meta?.mentions ?? [];
    return (
      <div className="self-stretch rounded-lg border border-dashed border-[#EAAA08] bg-[#FFF8D6] px-3 py-2.5 text-[13px] text-[#713B12]">
        {/^AI summary:/i.test(m.body ?? "") && !m.sender_member_id
          ? <><strong>AI summary for staff:</strong> <span className="whitespace-pre-wrap">{(m.body ?? "").replace(/^AI summary:\s*/i, "")}</span></>
          : <><strong>Internal note · {who}:</strong> <span className="whitespace-pre-wrap">{m.body}</span></>}
        {mentions.length ? <span className="ml-1 text-[11px]">({mentions.map((id) => "@" + (dir.member(id)?.display_name ?? "?")).join(", ")})</span> : null}
        <span className="ml-2 text-[11px] opacity-70">{fmtTime(m.created_at)}</span>
      </div>
    );
  }
  const inbound = m.direction === "in";
  const label = m.sender_type === "ai"
    ? `${dir.agent(m.sender_agent_id)?.name ?? "AI"} (AI)`
    : m.sender_type === "staff" ? dir.member(m.sender_member_id)?.display_name ?? "Staff"
    : m.sender_type === "system" && !inbound ? "System" : null;
  const isMedia = ["image", "video", "audio", "document", "sticker"].includes(m.type);
  const canReply = !!onReply && !!m.wa_message_id && m.status !== "failed";
  const replyButton = canReply ? (
    <button type="button" aria-label="Reply to this message" title="Reply to this message" onClick={() => onReply!(m)}
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/80 text-muted shadow-sm hover:text-brand md:opacity-0 md:transition-opacity md:focus:opacity-100 md:group-hover:opacity-100">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 6 6v4" /></svg>
    </button>
  ) : null;
  return (
    <div id={`m-${m.id}`} className={cn("group flex max-w-[92%] scroll-mt-4 flex-col gap-1 md:max-w-[75%]", inbound ? "self-start" : "self-end items-end")}>
      {label ? <span className={cn("text-[11px] font-semibold", m.sender_type === "ai" ? "text-ai" : "text-muted")}>{label}</span> : null}
      <div className={cn("flex min-w-0 max-w-full items-center gap-1.5", inbound ? "flex-row" : "flex-row-reverse")}>
      <div className={cn("min-w-0 rounded-[10px] px-3 py-2.5 text-sm leading-normal", inbound ? "bg-white" : "bg-bubble-out", m.status === "failed" && "border border-danger")}>
        {quoted ? (
          <button type="button" title="Go to this message" onClick={() => document.getElementById(`m-${quoted.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" })}
            className="mb-1.5 block w-full rounded-md border-l-[3px] border-brand bg-black/5 px-2 py-1 text-left">
            <span className="block text-[11px] font-semibold text-brand-darker">{quoted.direction === "in" ? contactName ?? "Customer" : "Us"}</span>
            <span className="line-clamp-2 block text-[13px] text-body [overflow-wrap:anywhere]">{messageSnippet(quoted)}</span>
          </button>
        ) : m.reply_to_wa_id ? <p className="mb-1.5 rounded-md border-l-[3px] border-line bg-black/5 px-2 py-1 text-[12px] italic text-muted">Reply to an earlier message</p> : null}
        {m.type === "template" ? <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">Template · {m.template_name}</p> : null}
        {isMedia ? <Media m={m} /> : null}
        {m.body ? <WaText text={inbound ? m.body : stripPrefix(m.body)} /> : null}
        {m.type === "interactive" && m.meta?.button_id ? <p className="mt-1 text-[11px] text-muted">Button reply</p> : null}
        {m.direction === "out" && m.type === "interactive" && m.interactive?.buttons ? (
          <div className="mt-2 flex flex-wrap gap-1">{m.interactive.buttons.map((b: any) => <span key={b.id} className="rounded-md border border-line bg-white px-2 py-1 text-xs font-semibold text-info">{b.title}</span>)}</div>
        ) : null}
        <p className="mt-1 text-right text-[11px] text-muted">{fmtTime(m.created_at)}{!inbound ? <> · <Ticks status={m.status} /></> : null}</p>
      </div>
      {replyButton}
      </div>
      {/* Turn a real reply into a lesson: a bot reply that should have been different, or a staff reply worth copying. */}
      {onTeach && !inbound && m.type === "text" && (m.sender_type === "ai" || m.sender_type === "staff") && m.status !== "failed" ? (
        <button type="button" onClick={() => onTeach(m)} className="text-[11px] font-semibold text-ai underline-offset-2 hover:underline">{m.sender_type === "ai" ? "Teach a better reply" : "Teach the bot this reply"}</button>
      ) : null}
      {m.status === "failed" ? (
        <p role="alert" className="text-xs font-semibold text-danger">
          Failed to send{m.error_code ? ` (${m.error_code})` : ""}{m.error_text ? `: ${m.error_text}` : ""}{m.error_code === "131047" ? " · Use a template." : ""}
        </p>
      ) : null}
    </div>
  );
}
