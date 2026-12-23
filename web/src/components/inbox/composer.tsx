"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMe } from "@/components/shell/me-context";
import { AttachMenu, describeItinerary, type ItineraryFile } from "@/components/inbox/attach-menu";
import { Button } from "@/components/ui/button";
import type { Directory } from "@/lib/directory";
import { callFunction } from "@/lib/functions";
import { supabaseBrowser } from "@/lib/supabase/client";
import { messageSnippet } from "@/components/inbox/message-bubble";
import type { Conversation, Draft, Message } from "@/lib/types";
import { cn, fmtTime } from "@/lib/utils";

export function Composer({ conv, dir, locked, lockedBy, windowOpen, windowLeftMs, draft, onOpenTemplates, onSent, replyTo, replyToName, onCancelReply, onOptimistic, onSettled }: {
  conv: Conversation; dir: Directory; locked: boolean; lockedBy?: string; windowOpen: boolean; windowLeftMs?: number; draft: Draft | null;
  onOpenTemplates: () => void; onSent: () => void;
  /** The message staff chose to answer; WhatsApp shows it quoted above what is sent next. */
  replyTo?: Message | null; replyToName?: string; onCancelReply?: () => void;
  /** A text reply shows in the chat at once, while it is still on its way; onSettled removes that placeholder. */
  onOptimistic?: (p: { key: string; body: string }) => void; onSettled?: (key: string) => void;
}) {
  const me = useMe();
  const [mode, setMode] = useState<"reply" | "note">(locked ? "note" : "reply");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [usedDraft, setUsedDraft] = useState<Draft | null>(null);
  const [rewriting, setRewriting] = useState(false);
  const lastTyping = useRef(0);
  const fileRef = useRef<HTMLInputElement>(null);
  // One line of text on a phone (the field grows no taller than a few lines), two on desktop.
  const [isPhone, setIsPhone] = useState(false);
  useEffect(() => { setIsPhone(window.matchMedia("(max-width: 767px)").matches); }, []);
  const taRef = useRef<HTMLTextAreaElement>(null);
  // Phone: the field starts at one line and grows with the text, up to about five lines.
  useEffect(() => {
    const ta = taRef.current;
    if (!ta || !isPhone) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 128)}px`;
  }, [text, isPhone]);
  const sb = supabaseBrowser();

  useEffect(() => { setMode(locked ? "note" : "reply"); }, [locked]);
  // Choosing a message to answer puts the cursor in the reply box.
  useEffect(() => { if (replyTo && !locked) { setMode("reply"); taRef.current?.focus(); } }, [replyTo, locked]);
  const replyId = replyTo?.id ?? null;
  // Replies go out one after another in the order typed, without making staff wait for each one.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const convNow = useRef(conv.id);
  useEffect(() => { convNow.current = conv.id; }, [conv.id]);
  useEffect(() => { setText(""); setError(""); setUsedDraft(null); }, [conv.id]);

  const replyDisabled = mode === "reply" && (locked || !windowOpen);

  const quick = useMemo(() => {
    if (mode !== "reply" || !text.startsWith("/")) return [];
    const k = text.slice(1).toLowerCase();
    return dir.quickReplies.filter((q) => q.shortcut.toLowerCase().startsWith(k)).slice(0, 6);
  }, [text, mode, dir.quickReplies]);

  // Phone buttons show the quick replies this person picks most on this device, then the rest in their usual order.
  const [used, setUsed] = useState<Record<string, number>>({});
  useEffect(() => { try { setUsed(JSON.parse(localStorage.getItem("mtb_quick_used") ?? "{}")); } catch { /* storage unavailable */ } }, []);
  function countQuick(id: string) {
    setUsed((u) => { const n = { ...u, [id]: (u[id] ?? 0) + 1 }; try { localStorage.setItem("mtb_quick_used", JSON.stringify(n)); } catch { /* storage unavailable */ } return n; });
  }
  const favourites = useMemo(() => [...dir.quickReplies].sort((a, b) => (used[b.id] ?? 0) - (used[a.id] ?? 0)).slice(0, 6), [dir.quickReplies, used]);
  const mentionQuery = mode === "note" ? text.match(/@(\w*)$/)?.[1] : undefined;
  const mentionList = mentionQuery !== undefined
    ? dir.members.filter((m) => m.status === "active" && m.display_name.toLowerCase().startsWith(mentionQuery.toLowerCase())).slice(0, 6) : [];

  // The agent's draft is never put into the reply box by itself. Staff press "AI draft" when they want one:
  // a ready, current draft is used at once; otherwise the agent writes one now.
  const [asking, setAsking] = useState(false);
  const draftFresh = !!draft && (!conv.last_inbound_at || Date.parse(draft.created_at) >= Date.parse(conv.last_inbound_at));
  useEffect(() => {
    if (!asking || !draft || !draftFresh) return;
    setText(draft.body);
    setUsedDraft(draft);
    setAsking(false);
    taRef.current?.focus();
  }, [asking, draft?.id, draftFresh]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setAsking(false); }, [conv.id]);
  async function aiDraft() {
    setError("");
    if (draft && draftFresh) { setText(draft.body); setUsedDraft(draft); taRef.current?.focus(); return; }
    setAsking(true);
    try {
      const r = await callFunction<{ decision?: string; reason?: string }>("ai-orchestrator", { action: "draft_now", conversation_id: conv.id });
      if (r.decision !== "draft") {
        setAsking(false);
        setError(r.reason === "no_agent" ? "No AI agent is looking after this chat, so there is no draft." : r.reason === "spend_cap_reached" ? "The monthly AI budget is used up." : "The agent had no reply to suggest for this chat.");
      }
    } catch (e) {
      setAsking(false);
      setError((e as Error).message);
    }
  }
  const canDraft = mode === "reply" && !locked && windowOpen && !!conv.agent_id;
  const draftButton = (phone: boolean) => canDraft ? (
    <button type="button" onClick={aiDraft} disabled={asking}
      className={cn("inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#C4B5FD] bg-[#F5F3FF] font-semibold text-ai-dark disabled:opacity-60", phone ? "h-[38px] px-2.5 text-[13px] md:hidden" : "h-10 px-4 text-sm")}>
      <span aria-hidden>✨</span>{asking ? "Writing…" : "AI draft"}
      {draftFresh && usedDraft?.id !== draft?.id && !asking ? <span className="h-2 w-2 rounded-full bg-ai" role="img" aria-label="A draft is ready" /> : null}
    </button>
  ) : null;

  function onType(v: string) {
    setText(v);
    // Rule 3: typing blocks the AI for 2 minutes (refreshed at most every 30s).
    if (mode === "reply" && v.trim() && Date.now() - lastTyping.current > 30_000) {
      lastTyping.current = Date.now();
      sb.rpc("rpc_set_typing", { p_conv: conv.id });
    }
  }

  async function send() {
    const body = text.trim();
    if (!body || busy) return;
    setError("");
    if (mode !== "note") {
      // Clear the box and show the message straight away; WhatsApp is called in the background.
      const key = crypto.randomUUID();
      const convId = conv.id, rid = replyId, d = usedDraft;
      setText("");
      setUsedDraft(null);
      onOptimistic?.({ key, body });
      onCancelReply?.();
      taRef.current?.focus();
      queue.current = queue.current.then(async () => {
        try {
          await callFunction("wa-send", { conversation_id: convId, kind: "text", body, sender_type: "staff", reply_to_message_id: rid });
          // The real message normally replaces the placeholder by itself; this only clears one that was never matched.
          setTimeout(() => onSettled?.(key), 4000);
          if (d) void sb.rpc("rpc_draft_decision", { p_draft: d.id, p_decision: body === d.body.trim() ? "used" : "edited", p_final: body });
          if (convNow.current === convId) onSent();
        } catch (e) {
          onSettled?.(key);
          if (convNow.current !== convId) return;
          setError(`Not sent: ${(e as Error).message}`);
          setText((t) => (t.trim() ? t : body));
        }
      });
      return;
    }
    setBusy(true);
    try {
      if (mode === "note") {
        const mentions = dir.members.filter((m) => body.includes("@" + m.display_name)).map((m) => m.id);
        const { error: e } = await sb.rpc("rpc_add_note", { p_conv: conv.id, p_body: body, p_mentions: mentions });
        if (e) throw new Error(e.message);
      }
      setText("");
      setUsedDraft(null);
      onSent();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /** Sends the bot's draft as it is, in one tap. */
  async function sendDraft(d: Draft) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await callFunction("wa-send", { conversation_id: conv.id, kind: "text", body: d.body.trim(), sender_type: "staff" });
      await sb.rpc("rpc_draft_decision", { p_draft: d.id, p_decision: "used", p_final: d.body.trim() });
      setText("");
      setUsedDraft(null);
      onSent();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function attach(file: File) {
    setBusy(true);
    setError("");
    try {
      const path = `${me.company_id}/outbound/${crypto.randomUUID()}-${file.name.replace(/[^\w.-]/g, "_")}`;
      const { error: up } = await sb.storage.from("media").upload(path, file, { contentType: file.type });
      if (up) throw new Error(up.message);
      await callFunction("wa-send", {
        conversation_id: conv.id, kind: "media", sender_type: "staff", reply_to_message_id: replyId,
        media: { path, mime: file.type || "application/octet-stream", filename: file.name, caption: text.trim() || undefined },
      });
      setText("");
      onCancelReply?.();
      onSent();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  /** Sends an itinerary we already hold. Returns the problem as text, or null when it went out. */
  async function sendItinerary(f: ItineraryFile): Promise<string | null> {
    const d = describeItinerary(f);
    try {
      await callFunction("wa-send", {
        conversation_id: conv.id, kind: "media", sender_type: "staff", reply_to_message_id: replyId,
        media: { path: f.file_path, mime: d.mime, filename: d.filename, caption: text.trim() || undefined },
      });
      setText("");
      onCancelReply?.();
      onSent();
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  }

  async function discardDraft() {
    if (!draft) return;
    await sb.rpc("rpc_draft_decision", { p_draft: draft.id, p_decision: "discarded", p_final: null });
    onSent();
  }

  async function rewrite() {
    if (!draft) return;
    setRewriting(true);
    setError("");
    try {
      await callFunction("ai-orchestrator", { action: "rewrite_draft", draft_id: draft.id, instruction: "shorter" });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRewriting(false);
    }
  }

  const agentName = dir.agent(draft?.agent_id ?? conv.agent_id)?.name ?? "AI";
  // A draft written before the customer's latest message answers an older question.
  const staleDraft = !!draft && !!conv.last_inbound_at && Date.parse(draft.created_at) < Date.parse(conv.last_inbound_at);

  return (
    <div className="flex flex-col gap-2 border-t border-line bg-white px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 md:gap-2.5 md:px-4 md:py-3">
      <div className="flex items-center justify-between gap-2">
      <div role="tablist" aria-label="Message type" className="flex shrink-0 gap-1">
        {(["reply", "note"] as const).map((k) => (
          <button key={k} type="button" role="tab" aria-selected={mode === k} onClick={() => setMode(k)} disabled={k === "reply" && locked}
            className={cn("h-[38px] shrink-0 whitespace-nowrap px-2.5 text-[13px] disabled:opacity-40 md:h-8", mode === k ? "border-b-2 border-brand font-semibold text-brand-darker" : "font-medium text-muted")}>
            {k === "reply" ? "Reply" : <><span className="md:hidden">Note</span><span className="hidden md:inline">Internal note</span></>}
          </button>
        ))}
      </div>
        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] md:flex-none md:overflow-visible">
          <WindowPill open={windowOpen} leftMs={windowLeftMs ?? 0} />
          {draftButton(true)}
          {/* Phone: a template is only needed once the free-reply window is closed or about to close. */}
          {!windowOpen || (windowLeftMs ?? 0) < 2 * 3600_000 ? <button type="button" onClick={onOpenTemplates} disabled={locked} className="h-[38px] shrink-0 rounded-lg px-2.5 text-[13px] font-semibold text-brand-darker disabled:opacity-40 md:hidden">Template</button> : null}
          {/* Phone: the most used quick replies as buttons, since typing "/" on a phone keyboard is awkward. */}
          {mode === "reply" && !replyDisabled && !text ? favourites.map((q) => (
            <button key={q.id} type="button" aria-label={`Quick reply ${q.shortcut}`} onClick={() => { countQuick(q.id); onType(q.body); }} className="h-[38px] shrink-0 rounded-full border border-input bg-white px-3 text-[13px] font-medium text-body md:hidden">/{q.shortcut}</button>
          )) : null}
        </div>
      </div>

      {locked && lockedBy ? (
        <p className="rounded-lg bg-panel px-3 py-2 text-[13px] text-muted"><strong className="text-ink">{lockedBy} owns this chat.</strong> You can write internal notes, or take over to reply.</p>
      ) : mode === "reply" && conv.holder_type === "ai" && windowOpen ? (
        <p className="hidden rounded-lg bg-panel px-3 py-2 text-[13px] text-muted md:block">Start typing to take over automatically. The bot stops when you type, and its unsent reply is cancelled.</p>
      ) : null}

      {mode === "reply" && !windowOpen && !locked ? (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warn-line bg-warn-soft px-3 py-2 text-[13px] text-warn-ink">
          <span>The 24-hour window has closed. Only Meta-approved templates can be sent.</span>
          <Button size="sm" onClick={onOpenTemplates}>Choose template</Button>
        </div>
      ) : null}

      {draft && usedDraft?.id === draft.id && text && mode === "reply" && !locked ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[10px] border border-[#C4B5FD] bg-[#F5F3FF] px-3 py-1.5 text-[13px]" aria-label="AI draft">
          <span className="min-w-0 flex-1"><strong className="text-ai-dark">Draft by {agentName}</strong><span className="text-muted"> · check it, edit it, then press Send{staleDraft ? " · written before the customer's latest message" : ""}</span></span>
          <Button size="sm" variant="secondary" onClick={rewrite} disabled={rewriting}>{rewriting ? "Rewriting…" : "Shorter"}</Button>
          <Button size="sm" variant="ghost" onClick={() => { setText(""); setUsedDraft(null); discardDraft(); }}>Discard</Button>
        </div>
      ) : null}

      {replyTo && mode === "reply" ? (
        <div className="flex items-center gap-2 rounded-lg border-l-[3px] border-brand bg-panel px-3 py-1.5">
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold text-brand-darker">Replying to {replyToName ?? "this message"}</p>
            <p className="truncate text-[13px] text-body">{messageSnippet(replyTo)}</p>
          </div>
          <button type="button" aria-label="Cancel reply" onClick={onCancelReply} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-chip">✕</button>
        </div>
      ) : null}
      <div className="relative flex items-end gap-1.5 md:block">
        <div className="md:hidden"><AttachMenu compact disabled={replyDisabled || mode === "note" || busy} onPickFile={() => fileRef.current?.click()} onSendItinerary={sendItinerary} /></div>
        <label htmlFor="reply" className="sr-only">{mode === "note" ? "Internal note" : "Message"}</label>
        <textarea id="reply" ref={taRef} rows={usedDraft && text ? (isPhone ? 4 : 5) : isPhone ? 1 : 2} value={text} disabled={replyDisabled}
          onChange={(e) => onType(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !quick.length && !mentionList.length) { e.preventDefault(); send(); } }}
          placeholder={mode === "note" ? "Internal note… use @ to mention" : replyDisabled ? "Free text is disabled" : conv.holder_type === "ai" ? "Type to take over from the bot…" : "Type a reply…"}
          className={cn(usedDraft && text ? "max-h-56" : "max-h-32", "min-h-11 w-full min-w-0 flex-1 resize-none rounded-[22px] border px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 disabled:bg-chip md:rounded-lg md:px-3",
            mode === "note" ? "border-warn-line bg-[#FFFDF2] focus:ring-warn-line/50" : "border-input focus:ring-brand/20")} />
        <button type="button" onClick={send} disabled={busy || !text.trim() || replyDisabled} aria-label={mode === "note" ? "Add note" : "Send"}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand text-white disabled:opacity-40 md:hidden">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 12l16-8-6 16-3-7z" /></svg>
        </button>
        {quick.length ? (
          <ul className="absolute bottom-full left-0 z-10 mb-1 w-full rounded-lg border border-line bg-white shadow-lg" aria-label="Quick replies">
            {quick.map((q) => (
              <li key={q.id}><button type="button" className="block w-full px-3 py-2 text-left text-sm hover:bg-panel" onClick={() => { countQuick(q.id); setText(q.body); }}>
                <strong>/{q.shortcut}</strong> <span className="text-muted">{q.body.slice(0, 80)}</span></button></li>
            ))}
          </ul>
        ) : null}
        {mentionList.length ? (
          <ul className="absolute bottom-full left-0 z-10 mb-1 w-64 rounded-lg border border-line bg-white shadow-lg" aria-label="Mention">
            {mentionList.map((m) => (
              <li key={m.id}><button type="button" className="block w-full px-3 py-2 text-left text-sm hover:bg-panel"
                onClick={() => setText(text.replace(/@(\w*)$/, `@${m.display_name} `))}>@{m.display_name}</button></li>
            ))}
          </ul>
        ) : null}
      </div>
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      <input ref={fileRef} type="file" className="hidden" onChange={(e) => e.target.files?.[0] && attach(e.target.files[0])} />
      <div className="hidden flex-wrap items-center justify-between gap-2 md:flex">
        <div className="flex flex-wrap gap-1.5">
          <AttachMenu disabled={replyDisabled || mode === "note" || busy} onPickFile={() => fileRef.current?.click()} onSendItinerary={sendItinerary} />
          <Button variant="secondary" onClick={onOpenTemplates} disabled={locked}>Template</Button>
          <Button variant="secondary" className="hidden md:inline-flex" onClick={() => setText("/")} disabled={replyDisabled || mode === "note"}>Quick reply</Button>
          {draftButton(false)}
        </div>
        <Button onClick={send} disabled={busy || !text.trim() || replyDisabled} className="h-11 min-w-24 text-[15px] md:h-10 md:min-w-20 md:text-sm">{mode === "note" ? "Add note" : "Send"}</Button>
      </div>
    </div>
  );
}

/**
 * WhatsApp lets a business write freely for 24 hours after the customer's last message; after that
 * only approved templates go through. Shown beside where staff type, because that is where it matters.
 * Calm while there is plenty of time (a phone leaves it out until then), amber in the last 4 hours, red in the last hour and when closed.
 */
function WindowPill({ open, leftMs }: { open: boolean; leftMs: number }) {
  const mins = Math.max(0, Math.floor(leftMs / 60_000));
  const left = mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`;
  const tone = !open ? "bg-danger-soft text-danger" : mins <= 60 ? "bg-danger-soft text-danger" : mins <= 240 ? "bg-warn-soft text-warn-ink" : "bg-chip text-body";
  return (
    <span role="status" title="After the customer's last message you can reply freely for 24 hours. When it closes, only Meta-approved templates can be sent."
      className={cn("h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold", open && mins > 240 ? "hidden md:inline-flex" : "inline-flex", tone)}>
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden className="shrink-0"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
      <span className="whitespace-nowrap">{open
        ? <><span className="hidden lg:inline">Free reply closes in </span><span className="tabular-nums">{left}</span><span className="lg:hidden"> left</span></>
        : <><span className="lg:hidden">Window closed</span><span className="hidden lg:inline">24-hour window closed · templates only</span></>}</span>
    </span>
  );
}
