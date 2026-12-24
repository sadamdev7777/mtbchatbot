"use client";
import { live } from "@/lib/live";
import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useMe } from "@/components/shell/me-context";
import { playChime } from "@/lib/sound";
import { supabaseBrowser } from "@/lib/supabase/client";

export interface NotificationRow { id: string; event: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string; /** How many alerts this line stands for. */ count?: number }
interface Toast { id: string; title: string; body?: string | null; link?: string | null; tone: "warn" | "info" }
interface Ctx { rows: NotificationRow[]; unread: number; markAll: () => Promise<void>; /** Opening a chat clears the alerts that pointed to it. */ markChat: (conversationId: string) => void }

/** One line per chat (or page): the newest alert, unread while any of them is. */
export function groupAlerts(rows: NotificationRow[]): NotificationRow[] {
  const by = new Map<string, NotificationRow>();
  for (const r of rows) {
    const key = r.link?.startsWith("/inbox?c=") ? r.link : r.event === "morning_report" ? r.event : r.id;
    const top = by.get(key);
    if (!top) by.set(key, { ...r, count: 1 });
    else by.set(key, { ...top, count: (top.count ?? 1) + 1, read_at: top.read_at && r.read_at ? top.read_at : null });
  }
  return [...by.values()];
}

const NotificationsContext = createContext<Ctx>({ rows: [], unread: 0, markAll: async () => {}, markChat: () => {} });
export const useNotifications = () => useContext(NotificationsContext);

/** One realtime listener per session: notification feed, in-app toasts, sounds, and Needs-staff alerts. */
export function NotificationsProvider({ children }: { children: React.ReactNode }) {
  const me = useMe();
  const [rows, setRows] = useState<NotificationRow[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const soundOff = useRef<Set<string>>(new Set());

  const toast = useCallback((t: Toast) => {
    setToasts((x) => [t, ...x.filter((y) => y.id !== t.id)].slice(0, 3));
    setTimeout(() => setToasts((x) => x.filter((y) => y.id !== t.id)), 8000);
  }, []);

  useEffect(() => {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
    const sb = supabaseBrowser();
    const refresh = () => { sb.from("notifications").select("*").order("created_at", { ascending: false }).limit(200).then(({ data }) => { if (data) setRows(data as NotificationRow[]); }); };
    refresh();
    sb.from("notification_prefs").select("event,sound").then(({ data }) => {
      soundOff.current = new Set((data ?? []).filter((p) => !p.sound).map((p) => p.event));
    });
    return live(sb, `notif-${me.member_id}`, { refresh, listen: (channel) => {
    const ch = channel
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `member_id=eq.${me.member_id}` }, (p) => {
        const n = p.new as NotificationRow;
        setRows((r) => [n, ...r].slice(0, 200));
        if (!soundOff.current.has(n.event)) playChime();
        toast({ id: n.id, title: n.title, body: n.body, link: n.link, tone: "info" });
      })
      // Alerts clear by themselves once somebody answered the chat.
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "notifications", filter: `member_id=eq.${me.member_id}` }, (p) => {
        const n = p.new as NotificationRow;
        setRows((r) => r.map((x) => (x.id === n.id ? { ...x, read_at: n.read_at } : x)));
      });
    if (me.role !== "accounts") {
      // In-app alert for chats that newly need staff (RLS limits this to chats I can see).
      ch.on("postgres_changes", { event: "UPDATE", schema: "public", table: "conversations" }, (p) => {
        const n = p.new as { id: string; needs_staff: boolean; needs_staff_reason: string | null };
        const o = p.old as { needs_staff?: boolean };
        if (n.needs_staff && o.needs_staff === false) {
          if (!soundOff.current.has("needs_staff_assigned")) playChime();
          toast({ id: `ns-${n.id}`, title: "Chat needs staff", body: n.needs_staff_reason, link: `/inbox?c=${n.id}`, tone: "warn" });
        }
      });
    }
    return ch;
    } });
  }, [me.member_id, me.role, toast]);

  const markAll = useCallback(async () => {
    await supabaseBrowser().from("notifications").update({ read_at: new Date().toISOString() }).is("read_at", null);
    setRows((r) => r.map((x) => ({ ...x, read_at: x.read_at ?? new Date().toISOString() })));
  }, []);

  const markChat = useCallback((conversationId: string) => {
    const now = new Date().toISOString();
    const tail = `c=${conversationId}`;
    setRows((r) => (r.some((x) => !x.read_at && x.link?.includes(tail)) ? r.map((x) => (!x.read_at && x.link?.includes(tail) ? { ...x, read_at: now } : x)) : r));
    void supabaseBrowser().from("notifications").update({ read_at: now }).is("read_at", null).like("link", `%${tail}%`).then(() => {});
  }, []);

  const shown = useMemo(() => groupAlerts(rows), [rows]);
  return (
    <NotificationsContext value={{ rows: shown, unread: shown.filter((r) => !r.read_at).length, markAll, markChat }}>
      {children}
      <div className="pointer-events-none fixed inset-x-3 bottom-20 z-50 flex flex-col gap-2 md:inset-x-auto md:bottom-4 md:right-4 md:w-80" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} role="status" className={`pointer-events-auto rounded-xl border p-3 shadow-lg ${t.tone === "warn" ? "border-warn-line bg-warn-soft text-warn-ink" : "border-line bg-white text-ink"}`}>
            <p className="text-sm font-semibold">{t.title}</p>
            {t.body ? <p className="mt-0.5 line-clamp-2 text-sm">{t.body}</p> : null}
            <div className="mt-1 flex gap-3">
              {t.link ? <Link href={t.link} className="inline-flex min-h-11 items-center text-sm font-semibold md:min-h-0">Open</Link> : null}
              <button type="button" className="min-h-11 text-sm text-muted md:min-h-0" onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))}>Dismiss</button>
            </div>
          </div>
        ))}
      </div>
    </NotificationsContext>
  );
}
