"use client";
import { live } from "@/lib/live";
import { useCallback, useEffect, useRef, useState, useMemo } from "react";
import { isWindowOpen, windowRemainingMs } from "@core/time.ts";
import { useMe } from "@/components/shell/me-context";
import { Button } from "@/components/ui/button";
import type { Directory } from "@/lib/directory";
import { supabaseBrowser } from "@/lib/supabase/client";
import { type Conversation as Conv, type ConversationLabel, type Draft, type Message } from "@/lib/types";
import { cn, fmtDate, waitLabel, waitTone } from "@/lib/utils";
import { AssignDialog } from "./assign-dialog";
import { Composer } from "./composer";
import { CustomerPanel } from "./customer-panel";
import { CustomerPanelV2 } from "./customer-panel-v2";
import { ShareChatDialog } from "./share-chat";
import { belongsToHandover, HandoverCard, isHandover, MessageBubble } from "./message-bubble";
import { useNotifications } from "@/components/shell/notifications-provider";
import { clearAutoOpened, markRead, wasAutoOpened } from "@/lib/reads";
import { WaText } from "./wa-text";
import { PhoneLink } from "@/components/ui/phone-link";
import { NotCustomerDialog } from "./not-customer";
import { TeachDialog } from "./teach-dialog";
import { TemplatePicker } from "./template-picker";

/** Call the customer, or open them in WhatsApp, straight from the top of the chat. */
function ContactActions({ waId, small = false }: { waId: string; small?: boolean }) {
  const digits = waId.replace(/\D/g, "");
  const box = small ? "h-7 w-7" : "h-[44px] w-[44px]";
  const size = small ? 16 : 20;
  return (
    <>
      <a href={`tel:+${digits}`} aria-label="Call the customer" title="Call" className={`flex ${box} items-center justify-center rounded-lg text-brand hover:bg-chip`}>
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.300-1.300a2 2 0 0 1 2.1-.4c.9.3 1.800.6 2.800.7a2 2 0 0 1 1.700 2z" /></svg>
      </a>
      <a href={`https://wa.me/${digits}`} target="_blank" rel="noreferrer" aria-label="Open the customer in WhatsApp" title="Open in WhatsApp" className={`flex ${box} items-center justify-center rounded-lg text-whatsapp hover:bg-chip`}>
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M12 2a10 10 0 0 0-8.600 15.100L2 22l5-1.300A10 10 0 1 0 12 2zm0 18.200a8.200 8.200 0 0 1-4.200-1.150l-.300-.180-2.960.780.790-2.890-.200-.300A8.200 8.200 0 1 1 12 20.200zm4.500-6.140c-.250-.120-1.460-.720-1.680-.800-.230-.080-.390-.120-.560.120-.160.250-.640.800-.780.970-.140.160-.290.180-.530.060a6.700 6.700 0 0 1-1.980-1.220 7.400 7.400 0 0 1-1.370-1.700c-.140-.250 0-.380.110-.500.110-.110.250-.290.370-.430.120-.140.160-.250.250-.410.080-.160.040-.310-.020-.430-.060-.120-.560-1.340-.760-1.840-.200-.480-.410-.420-.560-.420h-.480a.920.920 0 0 0-.660.310 2.800 2.800 0 0 0-.870 2.070c0 1.220.890 2.400 1.010 2.570.120.160 1.750 2.670 4.240 3.740.590.260 1.050.410 1.410.520.590.190 1.130.160 1.560.100.480-.070 1.460-.600 1.670-1.170.210-.580.210-1.070.140-1.170-.060-.110-.220-.170-.470-.290z" /></svg>
      </a>
    </>
  );
}

// Chats opened in this session, so reopening one shows it at once while the latest is fetched.
const SEEN = new Map<string, { conv: Conv | null; messages: Message[] }>();
function remember(id: string, patch: Partial<{ conv: Conv | null; messages: Message[] }>) {
  const cur = SEEN.get(id) ?? { conv: null, messages: [] };
  SEEN.delete(id);
  SEEN.set(id, { ...cur, ...patch });
  if (SEEN.size > 25) SEEN.delete(SEEN.keys().next().value as string);
}

export function ConversationView({ id, dir, onBack, flags }: { id: string; dir: Directory; onBack?: () => void; flags: Record<string, string> }) {
  const me = useMe();
  const sb = supabaseBrowser();
  const [conv, setConv] = useState<Conv | null>(() => SEEN.get(id)?.conv ?? null);
  const [messages, setMessages] = useState<Message[]>(() => SEEN.get(id)?.messages ?? []);
  useEffect(() => { if (conv && conv.id === id) remember(id, { conv }); }, [id, conv]);
  useEffect(() => { if (messages.length && messages[0].conversation_id === id) remember(id, { messages }); }, [id, messages]);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  // Replies just sent that WhatsApp has not confirmed yet: shown at once so sending feels instant.
  const [pending, setPending] = useState<{ key: string; body: string; known: Set<string> }[]>([]);
  useEffect(() => { setReplyTo(null); setPending([]); }, [id]);
  // "Tool: search_products …" lines are for debugging; staff see them only when they ask.
  const [showSteps, setShowSteps] = useState(false);
  useEffect(() => { try { setShowSteps(localStorage.getItem("mtb.showBotSteps") === "1"); } catch { /* storage unavailable */ } }, []);
  const toggleSteps = (v: boolean) => { setShowSteps(v); try { localStorage.setItem("mtb.showBotSteps", v ? "1" : "0"); } catch { /* storage unavailable */ } };
  const [labels, setLabels] = useState<ConversationLabel[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [viewers, setViewers] = useState<{ member_id: string; name: string }[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const [tplOpen, setTplOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [whoOpen, setWhoOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const v2 = !!me.new_design;
  const deskMenu = useRef<HTMLDetailsElement>(null);
  const deskDo = (fn: () => void) => { if (deskMenu.current) deskMenu.current.open = false; fn(); };
  // "Teach" on a reply: the lesson form opens with the customer's message and that reply filled in.
  const [teach, setTeach] = useState<Message | null>(null);
  const canTeach = ["owner", "admin", "team_lead"].includes(me.role) && dir.agents.length > 0;
  const menuRef = useRef<HTMLDetailsElement>(null);
  const menuDo = (fn: () => void) => { if (menuRef.current) menuRef.current.open = false; fn(); };
  const [error, setError] = useState("");
  const bottom = useRef<HTMLDivElement>(null);

  const loadConv = useCallback(async () => {
    const { data, error } = await sb.from("conversations").select("*, contact:contacts(*)").eq("id", id).maybeSingle();
    if (!error) setConv(data as Conv | null);
  }, [id, sb]);
  const loadMessages = useCallback(async () => {
    const { data } = await sb.from("messages").select("*").eq("conversation_id", id).order("created_at", { ascending: false }).limit(500);
    // Newest 500: a long chat used to stop at its oldest 500 messages. A failed read keeps what is on screen.
    if (data) setMessages((data as Message[]).reverse());
  }, [id, sb]);
  const loadLabels = useCallback(async () => {
    const { data } = await sb.from("conversation_labels").select("*").eq("conversation_id", id);
    setLabels((data ?? []) as ConversationLabel[]);
  }, [id, sb]);
  const loadDraft = useCallback(async () => {
    const { data } = await sb.from("ai_drafts").select("*").eq("conversation_id", id).eq("status", "pending").order("created_at", { ascending: false }).limit(1).maybeSingle();
    setDraft((data as Draft | null) ?? null);
  }, [id, sb]);

  const shown = useRef(new Set<string>());
  useEffect(() => { shown.current = new Set(messages.map((m) => m.id)); }, [messages]);
  useEffect(() => {
    loadConv(); loadMessages(); loadLabels(); loadDraft();
    const stop = live(sb, `conv-${id}`, {
      shared: true, options: { config: { presence: { key: me.member_id } } }, everyMs: 20_000,
      refresh: async (full) => {
        if (!full) {
          // The regular check only asks for the newest message, and reads the chat again when it is not on screen yet.
          const { data } = await sb.from("messages").select("id").eq("conversation_id", id).order("created_at", { ascending: false }).limit(1).maybeSingle();
          if (!data || shown.current.has(data.id)) return;
        }
        loadConv(); loadMessages(); loadLabels(); loadDraft();
      },
      onReady: (ch) => { ch.track({ member_id: me.member_id, name: me.display_name }); },
      listen: (ch) => ch
      .on("postgres_changes", { event: "*", schema: "public", table: "messages", filter: `conversation_id=eq.${id}` }, (p) => {
        const row = p.new as Message;
        setMessages((list) => {
          const i = list.findIndex((m) => m.id === row.id);
          if (i >= 0) { const copy = list.slice(); copy[i] = row; return copy; }
          return [...list, row];
        });
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "conversations", filter: `id=eq.${id}` }, () => loadConv())
      .on("postgres_changes", { event: "*", schema: "public", table: "conversation_labels", filter: `conversation_id=eq.${id}` }, () => loadLabels())
      .on("postgres_changes", { event: "*", schema: "public", table: "ai_drafts", filter: `conversation_id=eq.${id}` }, () => loadDraft())
      .on("presence", { event: "sync" }, () => {
        const state = ch.presenceState<{ member_id: string; name: string }>();
        setViewers(Object.values(state).flat().filter((v) => v.member_id !== me.member_id));
      }),
    });
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => { stop(); clearInterval(t); };
  }, [id, sb, me.member_id, me.display_name, loadConv, loadMessages, loadLabels, loadDraft]);

  useEffect(() => { bottom.current?.scrollIntoView({ block: "end" }); }, [messages.length, pending.length]);
  // Search inside this chat: step through the messages that contain the words, newest first.
  const [shareOpen, setShareOpen] = useState(false);
  const [find, setFind] = useState<string | null>(null);
  const [findAt, setFindAt] = useState(0);
  const found = useMemo(() => {
    const q = (find ?? "").trim().toLowerCase();
    if (q.length < 2) return [] as string[];
    return messages.filter((x) => x.type !== "tool" && x.type !== "event" && (x.body ?? "").toLowerCase().includes(q)).map((x) => x.id).reverse();
  }, [find, messages]);
  useEffect(() => { setFindAt(0); }, [find]);
  useEffect(() => { setFind(null); }, [id]);
  useEffect(() => {
    const target = found[findAt];
    if (!target) return;
    const el = document.getElementById(`m-${target}`);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.classList.add("rounded-xl", "ring-2", "ring-orange", "ring-offset-2");
    return () => el.classList.remove("rounded-xl", "ring-2", "ring-orange", "ring-offset-2");
  }, [found, findAt]);
  // Far from the newest message: offer a way straight back down.
  const [away, setAway] = useState(false);
  const onScroll = (e: React.UIEvent<HTMLDivElement>) => { const el = e.currentTarget; setAway(el.scrollHeight - el.scrollTop - el.clientHeight > 400); };
  // Having the chat open counts as having read it: clear its unread mark and the alerts that pointed here.
  const { markChat } = useNotifications();
  const lastInbound = conv?.last_inbound_at ?? null;
  // A chat the inbox opened by itself is only "read" once the person clicks, scrolls or types in it.
  const [engaged, setEngaged] = useState(() => !wasAutoOpened(id));
  const engage = () => { if (!engaged) { clearAutoOpened(id); setEngaged(true); } };
  useEffect(() => {
    const onEngage = (e: Event) => { if ((e as CustomEvent).detail === id) { clearAutoOpened(id); setEngaged(true); } };
    const onUnread = (e: Event) => { if ((e as CustomEvent).detail === id) setEngaged(false); };
    window.addEventListener("mtb:engage", onEngage);
    window.addEventListener("mtb:unread", onUnread);
    return () => { window.removeEventListener("mtb:engage", onEngage); window.removeEventListener("mtb:unread", onUnread); };
  }, [id]);
  useEffect(() => {
    if (!engaged || !conv || conv.id !== id || document.visibilityState !== "visible") return;
    markRead(me, id);
    markChat(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, conv?.id, lastInbound, engaged]);

  if (!conv) return <div className="flex flex-1 items-center justify-center text-sm text-muted">Loading chat…</div>;

  const contact = conv.contact!;
  const windowOpen = isWindowOpen(conv.last_inbound_at, new Date(now));
  const remaining = windowRemainingMs(conv.last_inbound_at, new Date(now));
  const holderName = conv.holder_type === "staff" ? dir.member(conv.holder_member_id)?.display_name : conv.holder_type === "ai" ? `${dir.agent(conv.agent_id)?.name ?? "AI"} (AI)` : "Not assigned";
  const heldByOther = conv.holder_type === "staff" && conv.holder_member_id !== me.member_id;
  const iHold = conv.holder_type === "staff" && conv.holder_member_id === me.member_id;
  const agent = dir.agent(conv.agent_id);
  const channel = dir.channels.find((c) => c.id === conv.channel_id);

  async function act(fn: string, args: Record<string, unknown>) {
    setError("");
    const { error: e } = await sb.rpc(fn, args);
    if (e) setError(e.message);
    else loadConv();
  }

  const byWa = new Map(messages.filter((x) => x.wa_message_id).map((x) => [x.wa_message_id as string, x]));
  // A placeholder steps aside as soon as the real message arrives.
  const sending = pending.filter((p) => !messages.some((x) => !p.known.has(x.id) && x.direction === "out" && (x.body ?? "").trimEnd().endsWith(p.body)));
  // What is drawn: each message, except that a handover and the notes that came with it become one card.
  const visible = messages.filter((m) => m.type !== "tool" || showSteps);
  const items: { m: Message; day: string; sep: boolean; summary?: Message; queue?: Message }[] = [];
  for (let i = 0; i < visible.length; i++) {
    const m = visible[i];
    const item: (typeof items)[number] = { m, day: fmtDate(m.created_at), sep: i === 0 || fmtDate(visible[i - 1].created_at) !== fmtDate(m.created_at) };
    if (isHandover(m)) {
      while (i + 1 < visible.length && Date.parse(visible[i + 1].created_at) - Date.parse(m.created_at) < 120_000) {
        // The same handover logged twice in a row is shown once.
        if (isHandover(visible[i + 1]) && visible[i + 1].body === m.body) { i++; continue; }
        const kind = belongsToHandover(visible[i + 1]);
        if (!kind || item[kind]) break;
        item[kind] = visible[++i];
      }
    }
    items.push(item);
  }
  return (
    // min-w-0: without it the one-line (truncated) header text sets a minimum width wider than a phone screen.
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1">
      <section aria-label="Conversation" onPointerDown={engage} onWheel={engage} onKeyDown={engage} onTouchMove={engage} className="flex min-w-0 flex-1 flex-col bg-chat-bg">
        <header className="border-b border-line bg-white md:hidden">
          <div className="flex items-center gap-1 px-1 py-1">
            {onBack ? <button type="button" onClick={onBack} aria-label="Back to inbox" className="flex h-11 w-11 items-center justify-center rounded-lg text-lg hover:bg-chip">←</button> : null}
            {/* As in WhatsApp, the name opens the customer's profile. */}
            <button type="button" onClick={() => setPanelOpen(true)} aria-label={`${contact.name ?? `+${contact.wa_id}`}, open profile`} className="min-h-[44px] min-w-0 flex-1 rounded-lg text-left hover:bg-chip">
              <span className="block truncate text-[15px] font-bold">{contact.name ?? `+${contact.wa_id}`}</span>
              <span className="block truncate text-xs text-muted">{conv.key_details?.destination ? `${conv.key_details.destination} · ` : ""}{holderName}</span>
            </button>
            <ContactActions waId={contact.wa_id} />
            <details className="relative" ref={menuRef}>
              <summary aria-label="More actions" className="flex h-[44px] w-[44px] cursor-pointer list-none items-center justify-center rounded-lg text-xl hover:bg-chip [&::-webkit-details-marker]:hidden">⋯</summary>
              <div className="absolute right-1 top-12 z-10 flex w-52 flex-col rounded-lg border border-line bg-white py-1 shadow-lg">
                <button type="button" className="min-h-12 px-4 text-left text-[15px]" onClick={() => menuDo(() => setPanelOpen(true))}>Customer profile</button>
                {conv.holder_type !== "staff" || heldByOther ? <button type="button" className="min-h-12 px-4 text-left text-[15px]" onClick={() => menuDo(() => act("rpc_take_over", { p_conv: conv.id }))}>Take over</button> : null}
                {conv.agent_id && (iHold || conv.holder_type === "none") ? <button type="button" className="min-h-12 px-4 text-left text-[15px]" onClick={() => menuDo(() => act("rpc_return_to_bot", { p_conv: conv.id }))}>Return to bot</button> : null}
                <button type="button" className="min-h-12 px-4 text-left text-[15px]" onClick={() => menuDo(() => setAssignOpen(true))}>Assign</button>
                {me.role !== "accounts" ? <button type="button" className="min-h-12 px-4 text-left text-[15px]" onClick={() => menuDo(() => setWhoOpen(true))}>{conv.not_customer ? "Change type" : "Not a customer"}</button> : null}
                <button type="button" className="min-h-12 px-4 text-left text-[15px]" onClick={() => menuDo(() => setFind(""))}>Search in chat</button>
                {me.role !== "accounts" ? <button type="button" className="min-h-12 px-4 text-left text-[15px]" onClick={() => menuDo(() => setShareOpen(true))}>Share this chat</button> : null}
                {conv.status === "closed"
                  ? <button type="button" className="min-h-12 px-4 text-left text-[15px]" onClick={() => menuDo(() => act("rpc_reopen", { p_conv: conv.id }))}>Reopen chat</button>
                  : <button type="button" className="min-h-12 px-4 text-left text-[15px]" onClick={() => menuDo(() => act("rpc_close", { p_conv: conv.id }))}>Close chat</button>}
              </div>
            </details>
          </div>
          {/* Phone: a banner only when someone must act. While the bot is simply handling the chat, typing takes over (and ⋯ has Take over). */}
          {conv.needs_staff || heldByOther ? (
            <div className="flex items-center gap-2 border-t border-warn-line bg-warn-soft px-3 py-1.5">
              <p className="min-w-0 flex-1 text-[13px] leading-snug text-warn-ink">{conv.needs_staff
                ? <><strong className="block">Waiting for staff {waitLabel(conv.needs_staff_since, now)}</strong><span className="block truncate">{conv.needs_staff_reason}</span></>
                : `${holderName} owns this chat`}</p>
              <Button variant={conv.needs_staff ? "warn" : "secondary"} size="sm" className="h-9 shrink-0 px-3 text-sm" onClick={() => act("rpc_take_over", { p_conv: conv.id })}>Take over</Button>
            </div>
          ) : conv.holder_type === "staff" && agent ? <div className="flex items-center gap-2 border-t border-[#A6D8CB] bg-brand-soft px-3 py-1.5 text-[13px] text-brand-darker"><p className="min-w-0 flex-1">You own this chat. {agent.name} prepares drafts.</p>{v2 ? <button type="button" onClick={() => act("rpc_return_to_bot", { p_conv: conv.id })} className="h-9 shrink-0 rounded-lg bg-white px-3 text-sm font-semibold">Return to bot</button> : null}</div> : null}
        </header>
        {v2 ? (
          <header className="hidden flex-wrap items-center gap-2 border-b border-line bg-white px-5 py-3 md:flex lg:flex-nowrap">
            {/* A tablet has no room for the name beside the buttons, so it gets its own line. */}
            <div className="min-w-0 shrink-0 grow basis-full lg:shrink lg:basis-0">
              <p className="truncate text-base font-bold">{contact.name ?? `+${contact.wa_id}`}</p>
              {conv.needs_staff
                ? <p className="truncate text-[13px] text-danger"><strong>Waiting for staff {waitLabel(conv.needs_staff_since, now)}</strong>{conv.needs_staff_reason ? ` · ${conv.needs_staff_reason}` : ""}</p>
                : <p className="truncate text-[13px] text-muted">{iHold ? "You are answering. The bot stays quiet." : heldByOther ? `${holderName} is answering` : conv.holder_type === "ai" && conv.needs_staff && conv.needs_staff_reason?.startsWith("Reply needed: ") ? "Office hours: the customer waits for your reply. The bot wrote a draft." : conv.holder_type === "ai" ? `${agent?.name ?? "The bot"} is answering` : "Nobody is answering"}{viewers.length ? ` · ${viewers.map((v) => v.name).join(", ")} viewing` : ""}</p>}
            </div>
            {conv.holder_type !== "staff" || heldByOther ? <Button className="shrink-0" onClick={() => act("rpc_take_over", { p_conv: conv.id })}>Take over</Button> : null}
            {conv.agent_id && (iHold || conv.holder_type === "none") ? <Button variant="secondary" className="shrink-0" onClick={() => act("rpc_return_to_bot", { p_conv: conv.id })}>Return to bot</Button> : null}
            <button type="button" aria-label="Search in this chat" title="Search in this chat" onClick={() => setFind(find === null ? "" : null)} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-chip text-body hover:bg-line">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.500-3.500" /></svg>
            </button>
            <button type="button" aria-label="Customer profile" title="Customer profile" onClick={() => setPanelOpen((o) => !o)} aria-expanded={panelOpen} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-chip text-body hover:bg-line xl:hidden">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></svg>
            </button>
            <details ref={deskMenu} className="relative shrink-0" onKeyDown={(e) => { if (e.key === "Escape" && deskMenu.current) deskMenu.current.open = false; }}
              onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) e.currentTarget.open = false; }}>
              <summary aria-label="More actions" title="More actions" className="flex h-10 w-10 cursor-pointer list-none items-center justify-center rounded-lg bg-chip text-lg font-bold text-body hover:bg-line [&::-webkit-details-marker]:hidden">⋯</summary>
              <div className="absolute right-0 top-11 z-30 flex w-52 flex-col rounded-xl border border-line bg-white py-1 text-sm shadow-xl">
                {[
                  { t: "Assign to someone", fn: () => setAssignOpen(true) },
                  ...(me.role !== "accounts" ? [{ t: "Share this chat", fn: () => setShareOpen(true) }, { t: conv.not_customer ? "Change type" : "Not a customer", fn: () => setWhoOpen(true) }] : []),
                  conv.status === "closed" ? { t: "Reopen chat", fn: () => { act("rpc_reopen", { p_conv: conv.id }); } } : { t: "Close chat", fn: () => { act("rpc_close", { p_conv: conv.id }); } },
                ].map((x) => <button key={x.t} type="button" onClick={() => deskDo(x.fn)} className="min-h-10 px-4 text-left hover:bg-panel">{x.t}</button>)}
              </div>
            </details>
          </header>
        ) : null}
        <header className={cn("hidden flex-wrap items-center justify-between gap-3 border-b border-line bg-white px-4 py-3 md:px-5", !v2 && "md:flex")}>
          <div className="flex min-w-0 items-center gap-2">
            <div className="min-w-0">
              <p className="truncate text-base font-bold">{contact.name ?? `+${contact.wa_id}`}</p>
              <p className="text-[13px] text-muted">
                <PhoneLink waId={contact.wa_id} className="font-normal text-muted" /> · {channel?.display_name ?? "WhatsApp"}
                <span className="ml-2 inline-flex align-middle"><ContactActions waId={contact.wa_id} small /></span>
              </p>
              <p className="text-[13px] text-muted">Owner: <strong className="text-ink">{holderName}</strong>
                {viewers.length ? <span className="ml-2">· {viewers.map((v) => v.name).join(", ")} viewing</span> : null}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {conv.holder_type !== "staff" || heldByOther ? (
              <Button variant={conv.needs_staff ? "warn" : "secondary"} className="h-11 md:h-10" onClick={() => act("rpc_take_over", { p_conv: conv.id })}>Take over</Button>
            ) : null}
            {/* Also when nobody holds it (e.g. the bot handed over with Needs staff): give it back to the bot. */}
            {conv.agent_id && (iHold || conv.holder_type === "none") ? <Button variant="secondary" onClick={() => act("rpc_return_to_bot", { p_conv: conv.id })}>Return to bot</Button> : null}
            <Button variant="secondary" onClick={() => setAssignOpen(true)}>Assign</Button>
            <Button variant="secondary" aria-label="Search in this chat" title="Search in this chat" className="w-10 px-0" onClick={() => setFind(find === null ? "" : null)}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.500-3.500" /></svg>
            </Button>
            {me.role !== "accounts" ? <Button variant="secondary" onClick={() => setShareOpen(true)}>Share</Button> : null}
            {conv.status === "closed"
              ? <Button variant="secondary" onClick={() => act("rpc_reopen", { p_conv: conv.id })}>Reopen</Button>
              : <Button variant="secondary" onClick={() => act("rpc_close", { p_conv: conv.id })}>Close chat</Button>}
            <Button variant="ghost" className="xl:hidden" onClick={() => setPanelOpen((o) => !o)} aria-expanded={panelOpen}>Info</Button>
          </div>
        </header>

        {v2 ? null : conv.needs_staff && !iHold ? (
          <div role="status" className={cn("hidden items-center gap-3 border-b px-5 py-2.5 text-sm md:flex", waitTone(conv.needs_staff_since, now) === "ok" ? "border-warn-line bg-warn-soft text-warn-ink" : "border-danger/30 bg-danger-soft text-danger")}>
            <span className="min-w-0 flex-1">
              <strong>Waiting for staff {waitLabel(conv.needs_staff_since, now)}</strong>
              {conv.holder_type !== "staff" ? <> · nobody in {dir.team(conv.team_id)?.name ?? "the team"} has picked this up</> : <> · assigned to {holderName}</>}
              <span className="block truncate text-body">{conv.needs_staff_reason}</span>
            </span>
            <Button variant="warn" size="sm" className="shrink-0" onClick={() => act("rpc_take_over", { p_conv: conv.id })}>Take over</Button>
          </div>
        ) : iHold && agent ? (
          <div role="status" className="hidden flex-wrap justify-between gap-3 border-b border-[#A6D8CB] md:flex bg-brand-soft px-5 py-2.5 text-sm text-brand-darker">
            <span>You own this chat. {agent.name} stays quiet here. Press <strong>AI draft</strong> when you want a suggested reply.</span>
            {viewers.length ? <span className="text-body">{viewers.map((v) => v.name).join(", ")} viewing · notes only</span> : null}
          </div>
        ) : heldByOther ? (
          <div role="status" className="hidden border-b border-line bg-panel px-5 py-2.5 text-sm text-body md:block">
            <strong>{holderName} owns this chat.</strong> You can add internal notes; take over to reply.
          </div>
        ) : null}
        {conv.not_customer ? <p role="status" className="border-b border-line bg-panel px-4 py-2 text-[13px] text-body md:px-5 md:text-sm"><strong>Not a customer.</strong> The bot does not answer or follow up here.</p> : null}
        {error ? <p role="alert" className="bg-danger-soft px-5 py-2 text-sm text-danger">{error}</p> : null}

        {find !== null ? (
          <div className="flex items-center gap-2 border-b border-line bg-white px-3 py-2">
            <input autoFocus type="search" aria-label="Search in this chat" placeholder="Search in this chat" value={find} onChange={(e) => setFind(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && found.length) setFindAt((findAt + 1) % found.length); if (e.key === "Escape") setFind(null); }}
              className="h-9 min-w-0 flex-1 rounded-lg border border-input px-3 text-sm outline-none focus:border-brand" />
            <span className="shrink-0 text-xs text-muted" aria-live="polite">{find.trim().length < 2 ? "" : found.length ? `${findAt + 1} of ${found.length}` : "No match"}</span>
            <button type="button" aria-label="Older match" disabled={found.length < 2} onClick={() => setFindAt((findAt + 1) % found.length)} className="flex h-9 w-9 items-center justify-center rounded-lg border border-input disabled:opacity-40">↑</button>
            <button type="button" aria-label="Newer match" disabled={found.length < 2} onClick={() => setFindAt((findAt - 1 + found.length) % found.length)} className="flex h-9 w-9 items-center justify-center rounded-lg border border-input disabled:opacity-40">↓</button>
            <button type="button" aria-label="Close search" onClick={() => setFind(null)} className="flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-chip">✕</button>
          </div>
        ) : null}
        <div className="relative flex min-h-0 flex-1 flex-col">
        <div onScroll={onScroll} className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-4 md:p-5" aria-live="polite">
          {messages.some((m) => m.type === "tool") ? (
            <label className="flex items-center gap-1.5 self-end text-[11px] text-muted">
              <input type="checkbox" checked={showSteps} onChange={(e) => toggleSteps(e.target.checked)} /> Show bot steps
            </label>
          ) : null}
          {items.map(({ m, day, sep, summary, queue }) => (
            <div key={m.id} className="contents">
              {sep ? <div className="self-center rounded-md bg-white px-2.5 py-1 text-xs text-muted">{day}</div> : null}
              {isHandover(m) ? <HandoverCard event={m} summary={summary} queue={queue} /> : <MessageBubble m={m} dir={dir} onTeach={canTeach ? setTeach : undefined} contactName={contact.name ?? undefined}
                quoted={m.reply_to_wa_id ? byWa.get(m.reply_to_wa_id) ?? null : null} onReply={heldByOther || conv.status === "closed" ? undefined : setReplyTo} />}
            </div>
          ))}
          {sending.map((p) => (
            <div key={p.key} className="flex max-w-[92%] flex-col items-end gap-1 self-end md:max-w-[75%]">
              <div className="rounded-[10px] bg-bubble-out px-3 py-2.5 text-sm leading-normal opacity-70">
                <WaText text={p.body} />
                <p className="mt-1 text-right text-[11px] text-muted">Sending…</p>
              </div>
            </div>
          ))}
          <div ref={bottom} />
        </div>
        {away ? (
          <button type="button" aria-label="Go to the latest message" onClick={() => bottom.current?.scrollIntoView({ block: "end", behavior: "smooth" })}
            className="absolute bottom-3 right-3 flex h-10 w-10 items-center justify-center rounded-full border border-line bg-white text-body shadow-lg">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 9l6 6 6-6" /></svg>
          </button>
        ) : null}
        </div>

        <Composer conv={conv} dir={dir} locked={heldByOther} lockedBy={heldByOther ? holderName : undefined} windowOpen={windowOpen} windowLeftMs={remaining}
          draft={draft} onOpenTemplates={() => setTplOpen(true)} onSent={() => { loadConv(); loadDraft(); }}
          onOptimistic={(p) => setPending((list) => [...list, { ...p, known: new Set(messages.map((x) => x.id)) }])}
          onSettled={(key) => setPending((list) => list.filter((p) => p.key !== key))}
          replyTo={replyTo} replyToName={replyTo?.direction === "in" ? contact.name ?? "Customer" : "Us"} onCancelReply={() => setReplyTo(null)} />
      </section>

      {shareOpen ? <ShareChatDialog conversationId={conv.id} customer={contact.name ?? "pelanggan"} onClose={() => setShareOpen(false)} /> : null}
      {teach ? <TeachDialog m={teach} messages={messages} dir={dir} agentId={conv?.agent_id ?? null} onClose={() => setTeach(null)} /> : null}
      <div className={cn("w-80 shrink-0", panelOpen ? "fixed inset-0 z-40 w-full bg-white xl:static xl:w-80" : "hidden xl:block")}>
        {panelOpen ? <div className="flex justify-end border-b border-line p-2 xl:hidden"><Button variant="ghost" onClick={() => setPanelOpen(false)}>Close</Button></div> : null}
        {v2 ? <CustomerPanelV2 key={conv.id} conv={conv} dir={dir} labels={labels} /> : <CustomerPanel conv={conv} dir={dir} labels={labels} stageEditable />}
      </div>

      <TemplatePicker open={tplOpen} onClose={() => setTplOpen(false)} conversationId={conv.id} customerName={contact.name ?? "Cik"}
        destination={conv.key_details?.destination} staffName={me.display_name} onSent={loadConv} />
      {whoOpen ? <NotCustomerDialog conv={conv} onClose={() => { setWhoOpen(false); loadConv(); }} /> : null}
      {assignOpen ? <AssignDialog open onClose={() => { setAssignOpen(false); loadConv(); }} conv={conv} dir={dir} /> : null}
    </div>
  );
}
