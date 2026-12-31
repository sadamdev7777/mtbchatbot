"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { GlobalSearch } from "@/components/shell/global-search";
import { NotificationList } from "@/components/shell/notification-center";
import { useNotifications } from "@/components/shell/notifications-provider";
import { Avatar } from "@/components/ui/misc";
import { ROLE_LABEL, type Me, type NavItem } from "@/lib/roles";
import { cn } from "@/lib/utils";

const ICON: Record<string, React.ReactNode> = {
  dashboard: <><rect x="4" y="4" width="7" height="9" rx="1.5" /><rect x="13" y="4" width="7" height="5" rx="1.5" /><rect x="13" y="11" width="7" height="9" rx="1.5" /><rect x="4" y="15" width="7" height="5" rx="1.5" /></>,
  inbox: <path d="M21 12a8 8 0 0 1-11.8 7L4 20l1.1-4.9A8 8 0 1 1 21 12z" />,
  contacts: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
  broadcast: <><path d="M4 10v4h3l8 5V5L7 10z" /><path d="M19 9a4 4 0 0 1 0 6" /></>,
  ai: <><rect x="5" y="8" width="14" height="11" rx="2" /><path d="M12 8V4M9.500 13v1M14.500 13v1" /></>,
  morning: <><path d="M6 3h9l4 4v14H6z" /><path d="M9 12h6M9 16h6" /></>,
  payments: <><rect x="3" y="6" width="18" height="13" rx="2" /><path d="M3 10h18" /></>,
  settings: <><path d="M4 7h9M19 7h1M4 17h1M11 17h9" /><circle cx="16" cy="7" r="2.500" /><circle cx="8" cy="17" r="2.500" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.500-3.500" /></>,
  bell: <><path d="M6 9a6 6 0 1 1 12 0c0 5 2 6 2 6H4s2-1 2-6" /><path d="M10 19a2 2 0 0 0 4 0" /></>,
};
const SHORT: Record<string, string> = { inbox: "Chats", morning: "Report", payments: "Payments", ai: "AI Team" };
export const MenuIcon = ({ k }: { k: string }) => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{ICON[k]}</svg>;

/** New design: the main menu as a narrow strip of icons, which leaves more room for the chat. */
export function NavRail({ me, items, active, badges, onClassic, onLogout }: {
  me: Me; items: NavItem[]; active?: string; badges: Record<string, number>; onClassic: () => void; onLogout: () => void;
}) {
  const [open, setOpen] = useState<"" | "search" | "bell" | "me">("");
  const { rows, unread, markAll } = useNotifications();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(""); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  const cell = "relative flex h-[52px] w-full shrink-0 flex-col items-center justify-center gap-1 rounded-lg text-[11px] font-semibold no-underline";
  const idle = "text-sidebar-text hover:bg-sidebar-card hover:text-white";
  const badge = (n: number) => n ? <span className="absolute right-2 top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#D92D20] px-1 text-[11px] font-bold text-white">{n > 99 ? "99+" : n}</span> : null;
  return (
    <nav aria-label="Main menu" className="sticky top-0 z-30 hidden h-dvh w-[76px] shrink-0 flex-col items-center gap-0.5 overflow-y-auto bg-sidebar px-1.5 py-3 md:flex">
      <span aria-hidden className="mb-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-whatsapp text-sidebar"><MenuIcon k="inbox" /></span>
      {me.role !== "accounts" ? <button type="button" onClick={() => setOpen("search")} aria-expanded={open === "search"} className={cn(cell, idle)}><MenuIcon k="search" />Find</button> : null}
      {items.map((it) => (
        <Link key={it.key} href={it.href} title={it.label} aria-current={active === it.key ? "page" : undefined}
          className={cn(cell, active === it.key ? "bg-sidebar-active text-white hover:text-white" : idle)}>
          <MenuIcon k={it.key} />{it.key === "morning" && me.role === "staff" ? "Bot" : SHORT[it.key] ?? it.label}{badge(badges[it.key] ?? 0)}
        </Link>
      ))}
      <span className="min-h-2 flex-1" />
      <button type="button" onClick={() => setOpen("bell")} aria-expanded={open === "bell"} aria-label={`Notifications, ${unread} unread`} className={cn(cell, idle)}><MenuIcon k="bell" />Alerts{badge(unread)}</button>
      <button type="button" onClick={() => setOpen("me")} aria-expanded={open === "me"} aria-label="Your account" className="mt-1 shrink-0 rounded-full"><Avatar name={me.display_name} light /></button>

      {open ? <button type="button" aria-label="Close" className="fixed inset-0 z-40 cursor-default" onClick={() => setOpen("")} /> : null}
      {open === "search" ? <div className="fixed left-[84px] top-3 z-50 w-80 rounded-xl border border-line bg-white p-3 shadow-2xl"><GlobalSearch /></div> : null}
      {open === "bell" ? (
        <div role="dialog" aria-label="Notifications" className="fixed bottom-3 left-[84px] z-50 flex max-h-[calc(100dvh-1.5rem)] w-[26rem] flex-col overflow-hidden rounded-xl border border-line bg-white text-ink shadow-2xl">
          <NotificationList rows={rows.slice(0, 30)} unread={unread} onMarkAll={markAll} onClose={() => setOpen("")} />
          <Link href="/notifications" onClick={() => setOpen("")} className="block border-t border-line px-4 py-2.5 text-center text-sm font-semibold no-underline hover:bg-panel">See all notifications</Link>
        </div>
      ) : null}
      {open === "me" ? (
        <div className="fixed bottom-3 left-[84px] z-50 w-60 overflow-hidden rounded-xl border border-line bg-white text-sm text-ink shadow-2xl">
          <div className="border-b border-line px-4 py-3"><p className="font-bold">{me.display_name}</p><p className="text-[13px] text-muted">{ROLE_LABEL[me.role]}</p></div>
          <button type="button" onClick={onClassic} className="block min-h-11 w-full px-4 text-left hover:bg-panel">Switch to classic view</button>
          <button type="button" onClick={onLogout} className="block min-h-11 w-full px-4 text-left hover:bg-panel">Log out</button>
        </div>
      ) : null}
    </nav>
  );
}

/** Turns the new design on or off for this person, then reloads the page. */
export async function switchDesign(on: boolean) {
  const { supabaseBrowser } = await import("@/lib/supabase/client");
  const { error } = await supabaseBrowser().rpc("rpc_set_new_design", { p_on: on });
  if (error) return window.alert("The view could not be changed. Please try again.");
  window.location.reload();
}
