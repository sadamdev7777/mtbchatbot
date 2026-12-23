"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useNotifications, type NotificationRow } from "@/components/shell/notifications-provider";
import { ago, cn } from "@/lib/utils";

/** Sidebar bell. The panel floats beside the sidebar (never inside it, where it would be cut off). */
export function NotificationCenter({ dark = false }: { dark?: boolean }) {
  const { rows, unread, markAll } = useNotifications();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <div>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={`Notifications, ${unread} unread`}
        className={cn("flex min-h-10 w-full items-center justify-between rounded-lg px-3 text-sm font-medium", dark ? "text-sidebar-text hover:bg-sidebar-card" : "text-body hover:bg-chip", open && dark && "bg-sidebar-card")}>
        <span>Notifications</span>
        {unread ? <span className="flex h-5 min-w-[22px] items-center justify-center rounded-full bg-orange px-1.5 text-xs font-bold text-[#1D1302]">{unread}</span> : null}
      </button>
      {open ? (
        <>
          <button type="button" aria-label="Close notifications" className="fixed inset-0 z-40 cursor-default" onClick={() => setOpen(false)} />
          <div role="dialog" aria-label="Notifications" className="fixed bottom-4 left-[calc(15rem+0.5rem)] z-50 flex max-h-[calc(100dvh-2rem)] w-[26rem] max-w-[calc(100vw-16.5rem)] flex-col overflow-hidden rounded-xl border border-line bg-white text-ink shadow-2xl">
            <NotificationList rows={rows.slice(0, 30)} unread={unread} onMarkAll={markAll} onClose={() => setOpen(false)} />
            <Link href="/notifications" onClick={() => setOpen(false)} className="block border-t border-line px-4 py-2.5 text-center text-sm font-semibold text-brand no-underline hover:bg-panel">See all notifications</Link>
          </div>
        </>
      ) : null}
    </div>
  );
}

export function NotificationList({ rows, unread, onMarkAll, onClose }: { rows: NotificationRow[]; unread?: number; onMarkAll: () => void; onClose?: () => void }) {
  return (
    <div className="flex min-h-0 flex-col">
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
        <p className="text-sm font-semibold">{onClose ? <>Notifications{unread ? <span className="ml-1.5 font-normal text-muted">{unread} unread</span> : null}</> : unread ? `${unread} unread` : "All read"}</p>
        <div className="flex items-center gap-3">
          <button type="button" className="min-h-11 text-xs font-semibold text-brand disabled:text-muted md:min-h-0" disabled={unread === 0} onClick={onMarkAll}>Mark all read</button>
          {onClose ? <button type="button" aria-label="Close" className="flex h-7 w-7 items-center justify-center rounded-md text-lg leading-none text-muted hover:bg-chip" onClick={onClose}>×</button> : null}
        </div>
      </div>
      <ul className={cn("overflow-y-auto", onClose ? "min-h-0 flex-1" : "")}>
        {rows.length === 0 ? <li className="px-4 py-8 text-center text-sm text-muted">Nothing yet</li> : null}
        {rows.map((n) => (
          <li key={n.id} className={cn("border-b border-line last:border-0", !n.read_at && "bg-brand-tint")}>
            <Link href={n.link ?? "#"} onClick={onClose} className="flex min-h-11 gap-2.5 px-4 py-3 text-ink no-underline hover:bg-panel hover:text-ink">
              <span aria-hidden className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", n.read_at ? "bg-transparent" : "bg-orange")} />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-3">
                  <span className={cn("text-sm", n.read_at ? "font-medium" : "font-semibold")}>{n.title}{(n.count ?? 1) > 1 ? <span className="ml-1.5 whitespace-nowrap font-normal text-muted">+{n.count! - 1} earlier</span> : null}</span>
                  <span className="shrink-0 text-xs text-muted">{ago(n.created_at)}</span>
                </span>
                {n.body ? <span className="mt-0.5 line-clamp-2 block text-[13px] text-muted">{n.body}</span> : null}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
