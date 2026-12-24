"use client";
import { live } from "@/lib/live";
import { GlobalSearch } from "@/components/shell/global-search";
import { StackTables } from "@/components/shell/stack-tables";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { Avatar } from "@/components/ui/misc";
import { BadgesContext, MeProvider } from "@/components/shell/me-context";
import { NotificationCenter } from "@/components/shell/notification-center";
import { NavRail, switchDesign } from "@/components/shell/nav-rail";
import { NotificationsProvider, useNotifications } from "@/components/shell/notifications-provider";
import { supabaseBrowser } from "@/lib/supabase/client";
import { isAdmin, navFor, ROLE_LABEL, type Me } from "@/lib/roles";
import { shallow } from "@/lib/shallow";
import { cn } from "@/lib/utils";

function useBadges(me: Me) {
  const [badges, setBadges] = useState<Record<string, number>>({});
  useEffect(() => {
    const sb = supabaseBrowser();
    let alive = true;
    async function load() {
      const out: Record<string, number> = {};
      if (me.role !== "accounts") {
        const { count } = await sb.from("conversations").select("id", { count: "exact", head: true }).eq("needs_staff", true).neq("status", "closed");
        out.inbox = count ?? 0;
      }
      if (me.role === "owner" || me.role === "admin" || me.role === "team_lead") {
        const { count } = await sb.from("suggestions").select("id", { count: "exact", head: true }).eq("status", "pending");
        // Answers waiting, plus this week's reports nobody has finished reviewing.
        const { data: days } = await sb.rpc("rpc_report_days", { p_limit: 7 });
        out.morning = (count ?? 0) + ((days ?? []) as { remaining: number }[]).filter((d) => d.remaining > 0).length;
      }
      if (me.role === "owner" || me.role === "accounts" || me.role === "admin") {
        const { count } = await sb.from("payment_verifications").select("id", { count: "exact", head: true }).eq("status", "pending");
        out.payments = count ?? 0;
      }
      if (alive) setBadges(out);
    }
    load();
    // A busy inbox changes many times a second; count once things settle instead of on every change.
    let wait: ReturnType<typeof setTimeout> | null = null;
    const soon = () => { if (wait) clearTimeout(wait); wait = setTimeout(load, 1200); };
    const stop = live(sb, "badges", { refresh: soon, everyMs: 120_000, listen: (ch) => ch
      .on("postgres_changes", { event: "*", schema: "public", table: "conversations" }, soon)
      .on("postgres_changes", { event: "*", schema: "public", table: "payment_verifications" }, soon) });
    // A Supabase call is only sent once it is awaited or given .then(); without it the staff member never showed as online.
    window.addEventListener("report-reviewed", soon);
    const touch = () => { sb.rpc("rpc_touch_presence").then(() => {}); };
    const t = setInterval(touch, 60_000);
    touch();
    return () => { alive = false; window.removeEventListener("report-reviewed", soon); clearInterval(t); if (wait) clearTimeout(wait); stop(); };
  }, [me.role]);
  return badges;
}

export function AppShell({ me, children }: { me: Me; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const badges = useBadges(me);
  const items = navFor(me.role);
  const active = items.find((i) => pathname === i.href || pathname.startsWith(i.href + "/"))?.key;

  async function logout() {
    await supabaseBrowser().auth.signOut();
    router.replace("/login");
  }

  const PHONE_OK = ["/inbox", "/notifications", "/more", "/payments", "/settings/notifications", "/contacts", ...(me.new_design ? ["/dashboard", "/morning-report", "/settings"] : [])];
  // Lists that work on a phone; the pages under them are for a computer.
  const PHONE_LISTS = me.new_design ? ["/ai", "/broadcast"] : [];
  const desktopOnly = !PHONE_LISTS.includes(pathname) && !PHONE_OK.some((p) => pathname === p || pathname.startsWith(p + "/"));
  // Signing in on a phone opens the chat list (or payments for accounts), not the dashboard. In the new design the
  // dashboard is a tab of its own, so opening or refreshing that page stays there.
  const first = useRef(true);
  useEffect(() => {
    const nav = performance.getEntriesByType("navigation")[0];
    const asked = !!nav && new URL(nav.name).pathname.startsWith("/dashboard");
    const landing = first.current && !asked;
    first.current = false;
    if (pathname.startsWith("/dashboard") && (landing || !me.new_design) && window.matchMedia("(max-width: 767px)").matches) router.replace(me.role === "accounts" ? "/payments" : "/inbox");
  }, [pathname, router, me.role, me.new_design]);

  return (
    <MeProvider me={me}>
      <BadgesContext value={badges}>
      <NotificationsProvider>
        <StackTables />
      <div className="flex min-h-dvh" data-design={me.new_design ? "v2" : undefined}>
        {me.new_design ? <NavRail me={me} items={items} active={active} badges={badges} onLogout={logout} onOldDesign={me.role === "owner" ? () => switchDesign(false) : undefined} /> : null}
        {me.new_design ? null : <nav aria-label="Main menu" className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col gap-0.5 overflow-y-auto bg-sidebar px-3 py-5 text-sidebar-text md:flex">
          <div className="flex items-center gap-2.5 px-2 pb-5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-whatsapp">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#0B2B26" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M21 12a8 8 0 0 1-11.8 7L4 20l1.1-4.9A8 8 0 1 1 21 12z" /></svg>
            </div>
            <div>
              <div className="text-[15px] font-bold text-white">MTB Inbox</div>
              <div className="text-xs text-sidebar-muted">{me.company_name.replace(" Sdn Bhd", "")}</div>
            </div>
          </div>
          {me.role !== "accounts" ? <div className="pb-3"><GlobalSearch dark /></div> : null}
          {items.map((it) => (
            <div key={it.key}>
              {it.header ? <div className="px-3 pb-1.5 pt-4 text-[11px] font-semibold uppercase tracking-[0.08em] text-sidebar-header">{it.header}</div> : null}
              <Link
                href={it.href}
                aria-current={active === it.key ? "page" : undefined}
                className={cn(
                  "flex min-h-10 items-center justify-between rounded-lg px-3 text-sm no-underline",
                  active === it.key ? "bg-sidebar-active font-semibold text-white hover:text-white" : "font-medium text-sidebar-text hover:bg-sidebar-card hover:text-white",
                )}
              >
                <span>{it.label}</span>
                {badges[it.key] ? (
                  <span className={cn("flex h-5 min-w-[22px] items-center justify-center rounded-full px-1.5 text-xs font-bold",
                    it.key === "inbox" ? "bg-whatsapp text-sidebar" : "bg-orange text-[#1D1302]")}>{badges[it.key]}</span>
                ) : null}
              </Link>
            </div>
          ))}
          <div className="mt-auto pt-5">
            <div className="mb-2 px-1"><NotificationCenter dark /></div>
            <div className="flex items-center gap-2.5 rounded-[10px] bg-sidebar-card p-2.5">
              <Avatar name={me.display_name} light />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold text-white">{me.display_name}</div>
                <div className="text-xs text-sidebar-muted">{ROLE_LABEL[me.role]} · Online</div>
              </div>
              <button type="button" onClick={logout} aria-label="Log out" className="flex h-9 w-9 items-center justify-center rounded-lg text-sidebar-text hover:bg-sidebar-active">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="M16 17l5-5-5-5" /><path d="M21 12H9" /></svg>
              </button>
            </div>
            {me.role === "owner" ? <button type="button" onClick={() => switchDesign(true)} className="mt-2 w-full rounded-lg py-2 text-xs font-semibold text-sidebar-muted hover:bg-sidebar-card hover:text-white">Try the new design</button> : null}
          </div>
        </nav>}
        <main className="min-w-0 flex-1 pb-[calc(3.5rem+env(safe-area-inset-bottom))] pt-[env(safe-area-inset-top)] md:pb-0 md:pt-0">
          {desktopOnly ? (
            <>
              <div className="flex min-h-[60dvh] flex-col items-center justify-center gap-3 p-8 text-center md:hidden">
                <p className="text-lg font-bold">This screen is for a computer</p>
                <p className="max-w-xs text-sm text-muted">It has too much on it for a phone. Open MTB Inbox on a computer to use it.</p>
                <Link href={me.role === "accounts" ? "/payments" : "/inbox"} className="inline-flex h-12 items-center rounded-lg bg-brand px-5 text-[15px] font-semibold text-white no-underline hover:text-white">{me.role === "accounts" ? "Go to payments" : "Go to chats"}</Link>
              </div>
              <div className="hidden md:block">{children}</div>
            </>
          ) : children}
        </main>
        <Suspense fallback={null}><MobileNav me={me} badges={badges} /></Suspense>
      </div>
      </NotificationsProvider>
      </BadgesContext>
    </MeProvider>
  );
}

const ICONS: Record<string, React.ReactNode> = {
  dashboard: <><rect x="4" y="4" width="7" height="9" rx="1.5" /><rect x="13" y="4" width="7" height="5" rx="1.5" /><rect x="13" y="11" width="7" height="9" rx="1.5" /><rect x="4" y="15" width="7" height="5" rx="1.5" /></>,
  chats: <path d="M21 12a8 8 0 0 1-11.8 7L4 20l1.1-4.9A8 8 0 1 1 21 12z" />,
  needs: <><circle cx="12" cy="12" r="9" /><path d="M12 7v6" /><path d="M12 16.5v.5" /></>,
  payments: <><rect x="3" y="6" width="18" height="13" rx="2" /><path d="M3 10h18" /></>,
  bell: <><path d="M6 9a6 6 0 1 1 12 0c0 5 2 6 2 6H4s2-1 2-6" /><path d="M10 19a2 2 0 0 0 4 0" /></>,
  contacts: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8" /><path d="M18 14.2a6.500 6.500 0 0 1 3.500 5.800" /></>,
  more: <><circle cx="5" cy="12" r="1.4" /><circle cx="12" cy="12" r="1.4" /><circle cx="19" cy="12" r="1.4" /></>,
};

/**
 * Phone bottom bar. Staff: Chats, Needs staff, Contacts, More. Owners and admins in the new design get the dashboard in
 * place of Needs staff, which is already a tab above the chat list. Accounts get Payments and Notifications.
 */
function MobileNav({ me, badges }: { me: Me; badges: Record<string, number> }) {
  const { role } = me;
  const needs = badges.inbox ?? 0, payments = badges.payments ?? 0;
  const boss = !!me.new_design && isAdmin(role);
  // The number on the home-screen icon: chats waiting for staff.
  useEffect(() => {
    const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    if (needs > 0) nav.setAppBadge?.(needs).catch(() => {});
    else nav.clearAppBadge?.().catch(() => {});
  }, [needs]);
  const pathname = usePathname();
  const tab = useSearchParams().get("tab");
  const { unread } = useNotifications();
  const inInbox = pathname.startsWith("/inbox");
  const items = role === "accounts"
    ? [
      { key: "payments", label: "Payments", href: "/payments", on: pathname.startsWith("/payments"), count: payments },
      { key: "bell", label: "Notifications", href: "/notifications", on: pathname.startsWith("/notifications"), count: unread },
      { key: "more", label: "More", href: "/more", on: pathname.startsWith("/more"), count: 0 },
    ]
    : [
      { key: "chats", label: "Chats", href: "/inbox", on: inInbox && (boss || tab !== "needs"), count: boss ? needs : 0 },
      boss ? { key: "dashboard", label: "Dashboard", href: "/dashboard", on: pathname.startsWith("/dashboard"), count: 0 }
        : { key: "needs", label: "Needs staff", href: "/inbox?tab=needs", on: inInbox && tab === "needs", count: needs },
      { key: "contacts", label: "Contacts", href: "/contacts", on: pathname.startsWith("/contacts"), count: 0 },
      { key: "more", label: "More", href: "/more", on: ["/more", "/notifications", "/morning-report", "/settings", "/payments", "/broadcast", "/ai"].some((p) => pathname.startsWith(p)), count: me.new_design ? badges.morning ?? 0 : 0 },
    ];
  return (
    <nav aria-label="Mobile menu" className="fixed inset-x-0 bottom-0 z-40 flex border-t border-line bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
      {items.map((it) => (
        <Link key={it.key} href={it.href} aria-current={it.on ? "page" : undefined}
          // Already in the inbox: Chats and Needs staff only change the tab, so switch on the spot instead of loading the page again.
          onClick={(e) => { if (inInbox && it.href.startsWith("/inbox")) { e.preventDefault(); shallow(it.href); } }}
          className={cn("relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold no-underline", it.on ? "text-brand" : "text-muted")}>
          <span className="relative">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{ICONS[it.key]}</svg>
            {it.count ? <span className={cn("absolute -right-3 -top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[11px] font-bold", it.key === "needs" || it.key === "chats" ? "bg-orange text-[#1D1302]" : "bg-brand text-white")}>{it.count > 99 ? "99+" : it.count}</span> : null}
          </span>
          <span>{it.label}{it.count ? <span className="sr-only">, {it.count}</span> : null}</span>
        </Link>
      ))}
    </nav>
  );
}

/** Bell for the top of the phone's chat list. */
export function MobileBell() {
  const { unread } = useNotifications();
  return (
    <Link href="/notifications" aria-label={`Notifications, ${unread} unread`} className="relative flex h-[44px] w-[44px] items-center justify-center rounded-lg text-body hover:bg-chip md:hidden">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{ICONS.bell}</svg>
      {unread ? <span className="absolute right-0.5 top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-orange px-1 text-[11px] font-bold text-[#1D1302]">{unread > 99 ? "99+" : unread}</span> : null}
    </Link>
  );
}
