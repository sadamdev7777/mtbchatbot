"use client";
import { GlobalSearch } from "@/components/shell/global-search";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AppSetupCard } from "@/components/shell/app-setup";
import { MenuIcon, switchDesign } from "@/components/shell/nav-rail";
import { useMe, useMenuBadges } from "@/components/shell/me-context";
import { useNotifications } from "@/components/shell/notifications-provider";
import { Button } from "@/components/ui/button";
import { Avatar, Card, Stat } from "@/components/ui/misc";
import { canOpen, isAdmin, ROLE_LABEL } from "@/lib/roles";
import { supabaseBrowser } from "@/lib/supabase/client";

/** The phone's third tab: today's numbers at a glance, the few phone settings, and log out. Everything else is on desktop. */
export function MoreScreen() {
  const me = useMe();
  const router = useRouter();
  const badges = useMenuBadges();
  const { unread } = useNotifications();
  const [n, setN] = useState<{ open: number; needs: number; bot: number } | null>(null);

  useEffect(() => {
    if (me.role === "accounts") return;
    const sb = supabaseBrowser();
    const count = (q: any) => q.then(({ count }: { count: number | null }) => count ?? 0);
    const open = () => sb.from("conversations").select("id", { count: "exact", head: true }).neq("status", "closed");
    Promise.all([count(open()), count(open().eq("needs_staff", true)), count(open().eq("holder_type", "ai").eq("needs_staff", false))])
      .then(([o, needs, bot]) => setN({ open: o, needs, bot }));
  }, [me.role]);

  async function logout() {
    await supabaseBrowser().auth.signOut();
    router.replace("/login");
  }

  const fresh = !!me.new_design;
  const menu = [
    ...(fresh && canOpen(me.role, "dashboard") && !isAdmin(me.role) ? [{ icon: "dashboard", label: "Dashboard", href: "/dashboard", n: 0 }] : []),
    ...(fresh && canOpen(me.role, "morning") ? [{ icon: "morning", label: me.role === "staff" ? "Bot questions" : "Morning report", href: me.role === "staff" ? "/morning-report/bot" : "/morning-report", n: badges.morning ?? 0 }] : []),
    { icon: "bell", label: "Notifications", href: "/notifications", n: unread },
    ...(canOpen(me.role, "payments") ? [{ icon: "payments", label: "Payments", href: "/payments", n: badges.payments ?? 0 }] : []),
    ...(fresh && canOpen(me.role, "broadcast") ? [{ icon: "broadcast", label: "Broadcast", href: "/broadcast", n: 0 }] : []),
    ...(fresh && canOpen(me.role, "ai") ? [{ icon: "ai", label: "AI Team", href: "/ai", n: 0 }] : []),
    { icon: "settings", label: fresh ? "Settings" : "Notification settings", href: fresh ? "/settings" : "/settings/notifications", n: 0 },
  ];

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4 p-4">
      {me.role !== "accounts" ? <GlobalSearch /> : null}
      <Card className="flex items-center gap-3 p-4">
        <Avatar name={me.display_name} size={44} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-bold">{me.display_name}</p>
          <p className="text-sm text-muted">{ROLE_LABEL[me.role]} · {me.company_name.replace(" Sdn Bhd", "")}</p>
        </div>
      </Card>

      {n ? (
        <div className="grid grid-cols-3 gap-2">
          <Stat label="Open chats" value={n.open} />
          <Stat label="Needs staff" value={n.needs} tone={n.needs ? "warn" : undefined} />
          <Stat label="With the bot" value={n.bot} />
        </div>
      ) : null}

      <AppSetupCard />

      <Card className="flex flex-col divide-y divide-line text-[15px]">
        {menu.map((x) => (
          <Link key={x.href} href={x.href} className="flex min-h-[52px] items-center gap-3 px-4 font-semibold text-ink no-underline hover:bg-panel hover:text-ink">
            <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-brand-soft text-brand-darker"><MenuIcon k={x.icon} /></span>
            <span className="flex-1">{x.label}</span>
            {x.n ? <span className="flex h-6 min-w-6 items-center justify-center rounded-full bg-orange px-1.5 text-xs font-bold tabular-nums text-[#1D1302]">{x.n}</span> : null}
            <span aria-hidden className="text-muted">›</span>
          </Link>
        ))}
      </Card>

      <Button variant="secondary" className="h-12 text-[15px]" onClick={() => switchDesign(!me.new_design)}>{me.new_design ? "Switch to classic view" : "Switch to the new view"}</Button>
      <Card className="p-4 text-sm text-muted">
        <p className="font-semibold text-ink">On a computer</p>
        <p className="mt-1">{me.new_design ? "Making a broadcast, training an agent and importing contacts are done on a computer." : "The phone is for replying to customers. Open MTB Inbox on a computer for the dashboard, broadcasts, AI Team, the morning report and settings."}</p>
      </Card>

      <Button variant="secondary" className="h-12 text-[15px]" onClick={logout}>Log out</Button>
    </div>
  );
}
