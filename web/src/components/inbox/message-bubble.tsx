"use client";
import { useEffect, useState, useRef } from "react";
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

/** Is this the "Needs staff: …" line the bot leaves when it hands a chat over? */
export function isHandover(m: Message): boolean {
  return m.type === "event" && (m.meta?.kind === "needs_staff" || m.meta?.kind === "handover");
}
/** The lines that follow a handover and belong to it: the summary for staff and the "waiting in queue" note. */
export function belongsToHandover(m: Message): "summary" | "queue" | null {
  if (m.is_internal_note && !m.sender_member_id && /^AI summary:/i.test(m.body ?? "")) return "summary";
  if (m.type === "event" && !isHandover(m) && /^Waiting\b/i.test(m.body ?? "")) return "queue";
  return null;
}

/** One compact card for a handover instead of three separate boxes: why, the summary (opens on tap), and where it waits. */
export function HandoverCard({ event, summary, queue }: { event: Message; summary?: Message; queue?: Message }) {
  const [open, setOpen] = useState(false);
  const reason = (event.body ?? "").replace(/^Needs staff:\s*/i, "");
  const text = (summary?.body ?? "").replace(/^AI summary:\s*/i, "");
  return (
    <div className="self-stretch rounded-lg border border-[#F0C36D] bg-[#FFF8E1] px-3 py-2 text-[13px] text-[#713B12]">
      <p><strong>Needs staff</strong><span className="ml-1.5 text-[11px] opacity-70">{fmtTime(event.created_at)}</span></p>
      <p className="mt-0.5 [overflow-wrap:anywhere]">{reason}</p>
      {text ? (
        <>
          <p className={cn("mt-1.5 whitespace-pre-wrap border-t border-[#F0C36D]/60 pt-1.5 [overflow-wrap:anywhere]", !open && "line-clamp-2")}><strong>AI summary:</strong> {text}</p>
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="mt-0.5 text-xs font-semibold underline-offset-2 hover:underline">{open ? "Show less" : "Show all"}</button>
        </>
      ) : null}
      {queue ? <p className="mt-1 text-[11px] opacity-80">{queue.body}</p> : null}
    </div>
  );
}

export function MessageBubble({ m, dir, onTeach, quoted, onReply, contactName }: {
  m: Message; dir: Directory; onTeach?: (m: Message) => void;
  /** The message this one answers, when it is still in view. */ quoted?: Message | null;
  onReply?: (m: Message) => void; contactName?: string;
}) {
  const slide = useRef<{ x: number; y: number; dx: number } | null>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState(false);
  const [copied, setCopied] = useState(false);
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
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
  // Phone: slide a message to the right to reply to it, as in WhatsApp. The arrow button is for a mouse.
  const move = (dx: number, animate: boolean) => { if (bubble.current) { bubble.current.style.transition = animate ? "transform 150ms ease-out" : "none"; bubble.current.style.transform = dx ? `translateX(${dx}px)` : ""; } };
  // Press and hold (or right-click) for the message's own menu: copy its text, reply to it, save its file.
  const stopHold = () => { if (hold.current) { clearTimeout(hold.current); hold.current = null; } };
  const plain = plainWa((inbound ? m.body : stripPrefix(m.body ?? "")) ?? "").trim();
  const touch = {
    onTouchStart: (e: React.TouchEvent) => {
      const t = e.touches[0];
      // Not from the very edge of the screen: that swipe belongs to the phone's Back gesture.
      slide.current = canReply && t.clientX > 32 ? { x: t.clientX, y: t.clientY, dx: 0 } : null;
      stopHold();
      hold.current = setTimeout(() => { hold.current = null; slide.current = null; move(0, true); setMenu(true); }, 550);
    },
    onTouchMove: (e: React.TouchEvent) => {
      const s = slide.current;
      const t = e.touches[0];
      if (!s) { stopHold(); return; }
      const dx = t.clientX - s.x, dy = Math.abs(t.clientY - s.y);
      if (Math.abs(dx) > 8 || dy > 8) stopHold();
      if (dy > 24 && s.dx < 16) { slide.current = null; move(0, true); return; }
      s.dx = Math.max(0, Math.min(dx, 84));
      if (s.dx > 10) move(s.dx, false);
    },
    onTouchEnd: () => { stopHold(); const s = slide.current; slide.current = null; move(0, true); if (s && s.dx >= 56) onReply!(m); },
    onTouchCancel: () => { stopHold(); slide.current = null; move(0, true); },
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); setMenu(true); },
  };
  const item = "flex min-h-12 w-full items-center gap-3 px-4 text-left text-[15px] font-medium text-ink hover:bg-panel";
  const sheet = menu ? (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 md:items-center" onClick={() => setMenu(false)}>
      <div role="menu" aria-label="Message actions" className="w-full overflow-hidden rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl md:w-72 md:rounded-2xl md:pb-0" onClick={(e) => e.stopPropagation()}>
        <p className="line-clamp-2 border-b border-line px-4 py-3 text-[13px] text-muted">{messageSnippet(m)}</p>
        {plain ? (
          <button type="button" role="menuitem" className={item} onClick={async () => { try { await navigator.clipboard.writeText(plain); setCopied(true); setTimeout(() => { setCopied(false); setMenu(false); }, 700); } catch { setMenu(false); } }}>
            <span aria-hidden>📋</span>{copied ? "Copied" : "Copy text"}
          </button>
        ) : null}
        {canReply ? <button type="button" role="menuitem" className={item} onClick={() => { setMenu(false); onReply!(m); }}><span aria-hidden>↩️</span>Reply</button> : null}
        {onTeach && !inbound && m.type === "text" && m.sender_type === "staff" && m.status !== "failed" ? <button type="button" role="menuitem" className={item} onClick={() => { setMenu(false); onTeach(m); }}><span aria-hidden>🎓</span>Teach the bot this reply</button> : null}
        {m.media_path ? <button type="button" role="menuitem" className={item} onClick={async () => { setMenu(false); await downloadMedia(m.media_path!, mediaFileName(m)); }}><span aria-hidden>⬇️</span>Download</button> : null}
        <button type="button" role="menuitem" className={cn(item, "border-t border-line text-muted")} onClick={() => setMenu(false)}>Cancel</button>
      </div>
    </div>
  ) : null;
  const replyButton = canReply ? (
    <button type="button" aria-label="Reply to this message" title="Reply to this message" onClick={() => onReply!(m)}
      className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/80 text-muted opacity-0 shadow-sm transition-opacity hover:text-brand focus:opacity-100 group-hover:opacity-100 md:flex">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 6 6v4" /></svg>
    </button>
  ) : null;
  return (
    <div id={`m-${m.id}`} className={cn("group flex max-w-[92%] scroll-mt-4 flex-col gap-1 md:max-w-[75%]", inbound ? "self-start" : "self-end items-end")}>
      {label ? <span className={cn("text-[11px] font-semibold", m.sender_type === "ai" ? "text-ai" : "text-muted")}>{label}</span> : null}
      {sheet}
      <div ref={bubble} {...touch} className={cn("flex min-w-0 max-w-full select-none items-center gap-1.5 [-webkit-touch-callout:none] md:select-text", inbound ? "flex-row" : "flex-row-reverse")}>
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
        {m.type === "audio" && m.meta?.transcribed ? <p className="mt-1 text-[11px] font-semibold text-muted">Voice note as text</p> : null}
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
      {/* Only under the bot's own replies. A staff reply can still be taught from its press-and-hold menu. */}
      {onTeach && !inbound && m.type === "text" && m.sender_type === "ai" && m.status !== "failed" ? (
        <button type="button" onClick={() => onTeach(m)} className="text-[11px] font-semibold text-ai underline-offset-2 hover:underline">Teach a better reply</button>
      ) : null}
      {m.status === "failed" ? (
        <p role="alert" className="text-xs font-semibold text-danger">
          Failed to send{m.error_code ? ` (${m.error_code})` : ""}{m.error_text ? `: ${m.error_text}` : ""}{m.error_code === "131047" ? " · Use a template." : ""}
        </p>
      ) : null}
    </div>
  );
}
