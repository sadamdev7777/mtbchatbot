"use client";
import { GlobalSearch } from "@/components/shell/global-search";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AppSetupCard } from "@/components/shell/app-setup";
import { switchDesign } from "@/components/shell/nav-rail";
import { useMe } from "@/components/shell/me-context";
import { Button } from "@/components/ui/button";
import { Avatar, Card, Stat } from "@/components/ui/misc";
import { canOpen, ROLE_LABEL } from "@/lib/roles";
import { supabaseBrowser } from "@/lib/supabase/client";

/** The phone's third tab: today's numbers at a glance, the few phone settings, and log out. Everything else is on desktop. */
export function MoreScreen() {
  const me = useMe();
  const router = useRouter();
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
        {me.new_design && canOpen(me.role, "dashboard") ? <Link href="/dashboard" className="flex min-h-12 items-center justify-between px-4 font-semibold no-underline">Dashboard<span aria-hidden>›</span></Link> : null}
        {me.new_design && canOpen(me.role, "morning") ? <Link href="/morning-report" className="flex min-h-12 items-center justify-between px-4 font-semibold no-underline">Morning report<span aria-hidden>›</span></Link> : null}
        <Link href="/notifications" className="flex min-h-12 items-center justify-between px-4 font-semibold no-underline">Notifications<span aria-hidden>›</span></Link>
        <Link href={me.new_design ? "/settings" : "/settings/notifications"} className="flex min-h-12 items-center justify-between px-4 font-semibold no-underline">{me.new_design ? "Settings" : "Notification settings"}<span aria-hidden>›</span></Link>
        {canOpen(me.role, "payments") ? <Link href="/payments" className="flex min-h-12 items-center justify-between px-4 font-semibold no-underline">Payment verification<span aria-hidden>›</span></Link> : null}
      </Card>

      {me.role === "owner" ? <Button variant="secondary" className="h-12 text-[15px]" onClick={() => switchDesign(!me.new_design)}>{me.new_design ? "Back to the old design" : "Try the new design"}</Button> : null}
      <Card className="p-4 text-sm text-muted">
        <p className="font-semibold text-ink">On a computer</p>
        <p className="mt-1">The phone is for replying to customers. Open MTB Inbox on a computer for {me.new_design ? "" : "the dashboard, "}contacts, broadcasts, AI Team{me.new_design ? "" : ", the morning report and settings"}.</p>
      </Card>

      <Button variant="secondary" className="h-12 text-[15px]" onClick={logout}>Log out</Button>
    </div>
  );
}
