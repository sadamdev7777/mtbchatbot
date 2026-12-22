"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMe } from "@/components/shell/me-context";
import { Avatar } from "@/components/ui/misc";
import type { Directory } from "@/lib/directory";
import { supabaseBrowser } from "@/lib/supabase/client";
import { NOT_CUSTOMER, STAGES, type Conversation } from "@/lib/types";
import { MobileBell } from "@/components/shell/app-shell";
import { PhoneSetup } from "@/components/shell/phone-setup";
import { isUnread, loadReads, markRead, markUnread, noteAutoOpened, previewSender, useReads, wasAutoOpened } from "@/lib/reads";
import { plainWa } from "@/lib/wa-format";
import { labelStyle, cn, timeAgo, waitLabel } from "@/lib/utils";

export type InboxTab = "mine" | "team" | "needs" | "bot" | "unassigned" | "all" | "others";
// Four tabs in one row; "My team" and "Unassigned" are narrower views under Filters.
const TABS: { key: InboxTab; label: string }[] = [
  { key: "mine", label: "Mine" }, { key: "needs", label: "Needs staff" }, { key: "bot", label: "Bot" }, { key: "all", label: "All" }, { key: "others", label: "Not customers" },
];

export interface ListFilters { channel: string; label: string; stage: string; agent: string; q: string; showClosed: boolean; scope: "" | "team" | "unassigned" }

type Row = Conversation & { contact: NonNullable<Conversation["contact"]>; conversation_labels: { label_id: string }[] };

/** The same rule as applyTab, applied to rows already on screen, so a tab switches before the server answers. */
function inTab(r: Row, tab: InboxTab, me: { member_id: string; team_ids: string[] }): boolean {
  if (tab === "others") return !!r.not_customer;
  if (r.not_customer) return false;
  switch (tab) {
    case "mine": return r.holder_member_id === me.member_id;
    case "team": return !!r.team_id && me.team_ids.includes(r.team_id);
    case "needs": return !!r.needs_staff;
    case "bot": return r.holder_type === "ai" && !r.needs_staff;
    case "unassigned": return !r.team_id && r.holder_type !== "staff";
    default: return true;
  }
}

function applyTab(query: any, tab: InboxTab, me: { member_id: string; team_ids: string[] }) {
  if (tab === "others") return query.not("not_customer", "is", null);
  query = query.is("not_customer", null);
  switch (tab) {
    case "mine": return query.eq("holder_member_id", me.member_id);
    case "team": return me.team_ids.length ? query.in("team_id", me.team_ids) : query.eq("id", "00000000-0000-0000-0000-000000000000");
    case "needs": return query.eq("needs_staff", true);
    case "bot": return query.eq("holder_type", "ai").eq("needs_staff", false);
    case "unassigned": return query.is("team_id", null).neq("holder_type", "staff");
    default: return query;
  }
}

export function ChatList({ dir, selected, onSelect, tab, setTab }: {
  dir: Directory; selected: string | null; onSelect: (id: string) => void; tab: InboxTab; setTab: (t: InboxTab) => void;
}) {
  const me = useMe();
  const [rows, setRows] = useState<Row[]>([]);
  const [counts, setCounts] = useState<Partial<Record<InboxTab, number>>>({});
  const [f, setF] = useState<ListFilters>({ channel: "", label: "", stage: "", agent: "", q: "", showClosed: false, scope: "" });
  const [now, setNow] = useState(() => Date.now());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // What each tab showed last time, so going back to it is instant; the fresh list then replaces it.
  const reads = useReads();
  // "Unread" narrows whatever tab is open to chats with a customer message this person has not opened yet.
  const [unreadOnly, setUnreadOnly] = useState(false);
  // The one row slid open on a phone to show its Read / Unread button.
  const [swiped, setSwiped] = useState<string | null>(null);
  useEffect(() => { loadReads(me.member_id); }, [me.member_id]);
  const cache = useRef(new Map<string, Row[]>());
  const seq = useRef(0);
  const key = `${tab}|${JSON.stringify(f)}`;
  useEffect(() => {
    setRows((prev) => cache.current.get(key) ?? (f.q.trim() ? prev : prev.filter((r) => inTab(r, tab, me))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const load = useCallback(async () => {
    const sb = supabaseBrowser();
    const mine = ++seq.current;
    let q = sb.from("conversations")
      .select("*, contact:contacts!inner(id, wa_id, name), conversation_labels(label_id)")
      .order("needs_staff", { ascending: false })
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .limit(200);
    // A search looks through every chat, closed ones too: the tab only narrows the list while browsing.
    const searching = !!f.q.trim();
    // A link to an old tab (?tab=team) still works: it is treated as that scope.
    const scope = f.scope || (tab === "team" || tab === "unassigned" ? tab : "");
    if (!searching) q = applyTab(q, TABS.some((t) => t.key === tab) ? tab : "all", me);
    if (!searching && scope && tab !== "others") q = applyTab(q, scope, me);
    if (!f.showClosed && !searching) q = q.neq("status", "closed");
    if (f.channel) q = q.eq("channel_id", f.channel);
    if (f.stage) q = q.eq("stage", f.stage);
    if (f.agent) q = q.eq("agent_id", f.agent);
    if (f.q.trim()) {
      const s = f.q.trim().replace(/[%,()]/g, "");
      // Numbers are stored as 60198100010: accept "019-810 0010", "+60 19 810 0010" or just the last digits.
      const digits = s.replace(/\D/g, "").replace(/^0+/, "");
      const number = digits.length >= 3 && /^[\d\s+\-]+$/.test(s) ? digits : s;
      q = q.or(`name.ilike.%${s}%,wa_id.ilike.%${number}%`, { referencedTable: "contacts" });
    }
    const { data } = await q;
    // A slower answer for a tab the person has already left must not overwrite the current one.
    if (mine !== seq.current) return;
    // Needs staff on top, the longest wait first; everything else by latest message.
    let list = ((data ?? []) as Row[]).sort((a, b) => a.needs_staff && b.needs_staff ? String(a.needs_staff_since).localeCompare(String(b.needs_staff_since)) : Number(b.needs_staff) - Number(a.needs_staff));
    if (f.label) list = list.filter((r) => r.conversation_labels.some((l) => l.label_id === f.label));
    cache.current.set(key, list);
    setRows(list);
    // tab counts (open chats only)
    const entries = await Promise.all(TABS.map(async (t) => {
      const { count } = await applyTab(sb.from("conversations").select("id", { count: "exact", head: true }).neq("status", "closed"), t.key, me);
      return [t.key, count ?? 0] as const;
    }));
    if (mine === seq.current) setCounts(Object.fromEntries(entries));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, f, me, key]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const sb = supabaseBrowser();
    const ch = sb.channel("inbox-list")
      .on("postgres_changes", { event: "*", schema: "public", table: "conversations" }, () => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(load, 300);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "conversation_labels" }, () => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(load, 300);
      })
      .subscribe();
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => { sb.removeChannel(ch); clearInterval(t); };
  }, [load]);

  const labelsById = useMemo(() => new Map(dir.labels.map((l) => [l.id, l])), [dir.labels]);

  // Desktop: there is room for a chat beside the list, so the first one opens by itself instead of an empty pane.
  // (On a phone the list is the whole screen, so nothing opens until it is tapped.)
  const firstId = rows[0]?.id ?? null;
  useEffect(() => {
    if (selected || !firstId || !window.matchMedia("(min-width: 768px)").matches) return;
    noteAutoOpened(firstId);
    onSelect(firstId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, firstId]);
  // The open chat counts as read, unless it opened by itself and has not been touched yet.
  const unreadOf = (r: Row) => r.status !== "closed" && isUnread(reads.get(r.id), r.last_inbound_at) && (selected !== r.id || wasAutoOpened(r.id));
  const unreadCount = rows.filter(unreadOf).length;
  const shownRows = unreadOnly ? rows.filter((r) => unreadOf(r) || r.id === selected) : rows;
  return (
    <section aria-label="Chat list" className="flex h-full min-h-0 flex-col border-r border-line bg-white">
      <div className="flex flex-col gap-3 border-b border-line p-4">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-xl font-bold"><span className="md:hidden">Chats</span><span className="hidden md:inline">Inbox</span></h1>
          <span className="ml-auto md:hidden"><MobileBell /></span>
          {/* Only worth showing when there is more than one WhatsApp number to choose from. */}
          {dir.channels.length > 1 ? (
            <>
              <label htmlFor="chan" className="sr-only">Number</label>
              <select id="chan" value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value })}
                className="h-9 rounded-lg border border-input bg-white px-2 text-[13px] font-medium">
                <option value="">All numbers</option>
                {dir.channels.map((c) => <option key={c.id} value={c.id}>{c.display_name}</option>)}
              </select>
            </>
          ) : null}
        </div>
        <label htmlFor="q" className="sr-only">Search chats</label>
        <input id="q" type="search" placeholder="Search name or number" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })}
          className="h-10 rounded-lg border border-input px-3 text-sm" />
        {f.q.trim() ? <p className="text-xs text-muted">Searching all chats, closed ones too.</p> : null}
        <div role="tablist" aria-label="Filter chats" className="-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:gap-1 md:px-0">
          {TABS.filter((t) => t.key !== "others" || counts.others || tab === "others").map((t) => {
            const on = tab === t.key;
            const warn = t.key === "needs", late = warn && !!counts.needs;
            return (
              <button key={t.key} type="button" role="tab" aria-selected={on} onClick={() => setTab(t.key)}
                className={cn("h-9 shrink-0 whitespace-nowrap rounded-full border px-3.5 text-[13px] md:h-8 md:px-2.5",
                  late ? cn("border-danger font-semibold text-danger", on ? "bg-danger-soft" : "bg-white")
                    : on && warn ? "border-warn bg-warn-soft font-semibold text-warn-ink"
                    : on ? "border-brand bg-brand-soft font-semibold text-brand-darker"
                    : "border-input bg-white font-medium text-body")}>
                {t.label}{counts[t.key] !== undefined ? ` ${counts[t.key]}` : ""}
              </button>
            );
          })}
        </div>
        <div className="flex items-start justify-between gap-3">
        <details className="min-w-0 flex-1 text-[13px]">
          <summary className="cursor-pointer font-semibold text-muted">Filters{[f.label, f.stage, f.agent, f.scope, f.showClosed ? "1" : ""].filter(Boolean).length ? ` (${[f.label, f.stage, f.agent, f.scope, f.showClosed ? "1" : ""].filter(Boolean).length} on)` : ""}</summary>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <select aria-label="Label" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} className="h-9 rounded-lg border border-input px-2">
              <option value="">Any label</option>
              {dir.labels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
            <select aria-label="Stage" value={f.stage} onChange={(e) => setF({ ...f, stage: e.target.value })} className="h-9 rounded-lg border border-input px-2">
              <option value="">Any stage</option>
              {STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
            <select aria-label="Agent" value={f.agent} onChange={(e) => setF({ ...f, agent: e.target.value })} className="h-9 rounded-lg border border-input px-2">
              <option value="">Any agent</option>
              {dir.agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
            <select aria-label="Team or unassigned" value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value as ListFilters["scope"] })} className="h-9 rounded-lg border border-input px-2">
              <option value="">Any team</option><option value="team">My team only</option><option value="unassigned">Unassigned only</option>
            </select>
            <label className="flex items-center gap-2"><input type="checkbox" checked={f.showClosed} onChange={(e) => setF({ ...f, showClosed: e.target.checked })} /> Show closed</label>
          </div>
        </details>
          {unreadCount || unreadOnly ? (
            <button type="button" aria-pressed={unreadOnly} onClick={() => setUnreadOnly(!unreadOnly)}
              className={cn("inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold", unreadOnly ? "border-brand bg-brand-soft text-brand-darker" : "border-input bg-white text-body")}>
              <span aria-hidden className="h-2 w-2 rounded-full bg-whatsapp" />Unread{unreadCount ? ` ${unreadCount}` : ""}
            </button>
          ) : null}
        </div>
      </div>
      <PhoneSetup />
      <ul className="min-h-0 flex-1 overflow-y-auto" aria-label="Chats">
        {shownRows.length === 0 ? <li className="p-6 text-center text-sm text-muted">{unreadOnly ? "Nothing unread here. You have opened every chat in this tab." : "No chats here."}</li> : null}
        {shownRows.map((r) => {
          const owner = r.holder_type === "staff" ? dir.member(r.holder_member_id)?.display_name : r.holder_type === "ai" ? `${dir.agent(r.agent_id)?.name ?? "AI"} (AI)` : null;
          const temp = r.conversation_labels.map((l) => labelsById.get(l.label_id)).find((l) => l?.group === "temperature");
          const waitMin = r.needs_staff_since ? Math.floor((now - Date.parse(r.needs_staff_since)) / 60000) : 0;
          // The customer wrote last and nobody has answered yet: this is what a staff member scans the list for.
          const lastOut = (r as { last_outbound_at?: string | null }).last_outbound_at ?? null;
          const waiting = r.status !== "closed" && !!r.last_inbound_at && (!lastOut || r.last_inbound_at > lastOut);
          const waitedMin = waiting ? Math.max(0, Math.floor((now - Date.parse(r.last_inbound_at!)) / 60000)) : 0;
          // New from the customer since this person last opened the chat.
          const unread = unreadOf(r);
          const from = previewSender(r.last_message_preview, r.last_inbound_at, r.last_message_at, me.display_name);
          const waitedText = waitedMin < 60 ? `${waitedMin}m` : waitedMin < 1440 ? `${Math.floor(waitedMin / 60)}h` : `${Math.floor(waitedMin / 1440)}d`;
          const toggleRead = () => { setSwiped(null); if (unread) { if (selected === r.id) window.dispatchEvent(new CustomEvent("mtb:engage", { detail: r.id })); markRead(me, r.id); } else markUnread(me, r.id); };
          return (
            <SwipeRow key={r.id} open={swiped === r.id} onOpen={(o) => setSwiped(o ? r.id : null)}
              action={<button type="button" onClick={toggleRead} className="flex h-full w-24 flex-col items-center justify-center gap-1 bg-brand text-xs font-semibold text-white">
                <span aria-hidden className={cn("h-3 w-3 rounded-full", unread ? "border-2 border-white" : "bg-white")} />{unread ? "Read" : "Unread"}</button>}
              hoverAction={<button type="button" onClick={toggleRead} title={unread ? "Mark as read" : "Mark as unread"} className="rounded-full border border-input bg-white px-2 py-0.5 text-[11px] font-semibold text-body shadow-sm hover:bg-panel">{unread ? "Mark read" : "Mark unread"}</button>}>
              <button type="button" onClick={() => { if (selected === r.id) window.dispatchEvent(new CustomEvent("mtb:engage", { detail: r.id })); onSelect(r.id); }} aria-current={selected === r.id ? "true" : undefined}
                className={cn("flex min-h-16 w-full gap-3 border-b border-line bg-white px-4 py-3 text-left hover:bg-panel", r.needs_staff && "border-l-4 border-l-danger pl-3", selected === r.id && "bg-brand-tint hover:bg-brand-tint")}>
                <Avatar name={r.contact.name ?? r.contact.wa_id} light />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className={cn("truncate text-[15px] text-ink md:text-sm", unread || waiting ? "font-bold" : "font-semibold")}>{r.contact.name ?? `+${r.contact.wa_id}`}</span>
                    <span className={cn("flex shrink-0 items-center gap-1.5 text-xs", unread ? "font-semibold text-brand" : "text-muted")}>
                      {timeAgo(r.last_message_at, now)}
                      {unread ? <span className="h-2.5 w-2.5 rounded-full bg-whatsapp" role="img" aria-label="New message" /> : null}
                    </span>
                  </span>
                  <span className={cn("mt-0.5 block truncate text-sm md:text-[13px]", unread ? "font-semibold text-ink" : waiting ? "font-medium text-ink" : "text-muted")}>{from ? <span className="font-normal text-muted">{from}</span> : null}{plainWa(r.last_message_preview?.replace(/^\*[^*\n]+\*\n/, "") ?? "")}</span>
                  <span className="mt-1.5 flex flex-wrap gap-1">
                    {r.needs_staff ? <span className="rounded bg-danger-soft px-1.5 py-0.5 text-[11px] font-semibold text-danger">Needs staff · {waitLabel(r.needs_staff_since, now)}</span> : null}
                    {r.not_customer ? <span className="rounded bg-chip px-1.5 py-0.5 text-[11px] font-semibold text-body">{NOT_CUSTOMER.find((t) => t.key === r.not_customer)?.label}</span> : null}
                    {waiting && !r.needs_staff && !r.not_customer ? <span className="rounded bg-brand-soft px-1.5 py-0.5 text-[11px] font-semibold text-brand-darker">Waiting {waitedText}</span> : null}
                    {temp ? <span className="rounded px-1.5 py-0.5 text-[11px] font-bold" style={labelStyle(temp.colour)}>{temp.name}</span> : null}
                    {r.status === "closed" ? <span className="rounded bg-chip px-1.5 py-0.5 text-[11px] font-semibold text-muted">Closed</span> : null}
                    {owner ? <span className="rounded bg-chip px-1.5 py-0.5 text-[11px] font-medium text-body">{owner}</span> : null}
                    {r.team_id ? <span className="rounded bg-chip px-1.5 py-0.5 text-[11px] font-medium text-body">{dir.team(r.team_id)?.name}</span> : null}
                  </span>
                </span>
              </button>
            </SwipeRow>
          );
        })}
      </ul>
    </section>
  );
}

/** A chat row that slides left on a phone to show an action; on a computer the action shows on hover. */
function SwipeRow({ open, onOpen, action, hoverAction, children }: { open: boolean; onOpen: (open: boolean) => void; action: React.ReactNode; hoverAction: React.ReactNode; children: React.ReactNode }) {
  const W = 96;
  const start = useRef<{ x: number; y: number; base: number; dir: "" | "h" | "v" } | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const x = drag ?? (open ? -W : 0);
  return (
    <li className="group relative overflow-hidden">
      <div className="absolute inset-y-0 right-0 flex md:hidden" aria-hidden={!open}>{action}</div>
      <div style={{ transform: `translateX(${x}px)`, transition: drag === null ? "transform 180ms ease-out" : "none", touchAction: "pan-y" }}
        onClickCapture={(e) => { if (open) { e.preventDefault(); e.stopPropagation(); onOpen(false); } }}
        onTouchStart={(e) => { const t = e.touches[0]; start.current = { x: t.clientX, y: t.clientY, base: open ? -W : 0, dir: "" }; }}
        onTouchMove={(e) => {
          const s = start.current; if (!s) return;
          const t = e.touches[0]; const dx = t.clientX - s.x; const dy = t.clientY - s.y;
          if (!s.dir) { if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return; s.dir = Math.abs(dx) > Math.abs(dy) ? "h" : "v"; }
          if (s.dir === "h") setDrag(Math.max(-W - 20, Math.min(0, s.base + dx)));
        }}
        onTouchEnd={() => { const s = start.current; start.current = null; if (s?.dir === "h" && drag !== null) onOpen(drag < -W / 2); setDrag(null); }}>
        {children}
      </div>
      <div className="absolute bottom-2 right-3 hidden md:group-hover:block">{hoverAction}</div>
    </li>
  );
}
