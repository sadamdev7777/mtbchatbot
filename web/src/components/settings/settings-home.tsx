"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useMe } from "@/components/shell/me-context";
import { INTEGRATIONS } from "@/lib/integrations-catalog";
import { pushState } from "@/lib/push";
import { supabaseBrowser } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { quality } from "./channel";
import { GROUPS, SECTION, SectionIcon } from "./sections";
import type { SettingsItem } from "./settings-frame";

type Now = { text: string; bad?: boolean };

/** The first settings screen: every page with how it stands right now, so what needs a hand shows without opening anything. */
export function SettingsHome({ items }: { items: SettingsItem[] }) {
  const me = useMe();
  const [now, setNow] = useState<Record<string, Now>>({});
  const [phone, setPhone] = useState<{ number: string | null; quality: string | null } | null>(null);
  useEffect(() => {
    const sb = supabaseBrowser();
    let off = false;
    const put = (k: string, v: Now) => { if (!off) setNow((x) => ({ ...x, [k]: v })); };
    const s = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
    if (items.some((i) => i.key === "staff")) {
      Promise.all([sb.from("members").select("status"), sb.from("teams").select("id"), sb.from("team_members").select("team_id")]).then(([m, t, x]) => {
        const waiting = (m.data ?? []).filter((r) => r.status === "invited").length;
        const empty = (t.data ?? []).filter((r) => !(x.data ?? []).some((y) => y.team_id === r.id)).length;
        put("staff", { text: `${(m.data ?? []).filter((r) => r.status === "active").length} staff, ${s((t.data ?? []).length, "team")}${waiting ? `, ${waiting} not joined yet` : ""}${empty ? `, ${s(empty, "team")} with nobody in it` : ""}`, bad: empty > 0 });
      });
      sb.from("channels").select("phone_display, quality_rating").order("created_at").limit(1).maybeSingle().then(({ data }) => {
        if (off) return;
        setPhone({ number: data?.phone_display ?? null, quality: data?.quality_rating ?? null });
        const q = quality(data?.quality_rating ?? null);
        put("channel", { text: q.label, bad: q.bad });
      });
      if (items.some((i) => i.key === "bank")) sb.from("companies").select("settings").limit(1).maybeSingle().then(({ data }) => put("bank", data?.settings?.bank_account?.number ? { text: "The bot gives this account with the invoice" } : { text: "Not set yet", bad: true }));
      sb.from("labels").select("id", { count: "exact", head: true }).then(({ count }) => put("labels", { text: s(count ?? 0, "label") }));
      sb.from("automation_rules").select("enabled").then(({ data }) => put("automation", { text: `${(data ?? []).filter((r) => r.enabled).length} of ${(data ?? []).length} switched on` }));
      sb.from("integrations").select("key, status").then(({ data }) => {
        const st = Object.fromEntries((data ?? []).map((r) => [r.key, r.status]));
        const broken = INTEGRATIONS.filter((i) => st[i.key] === "error");
        const main = INTEGRATIONS.filter((i) => i.group !== "optional");
        put("integrations", broken.length ? { text: `${broken[0].name} is not working`, bad: true } : { text: `${INTEGRATIONS.filter((i) => st[i.key] === "connected").length} connected${main.some((i) => st[i.key] !== "connected") ? `, ${main.filter((i) => st[i.key] !== "connected").length} still to connect` : ""}` });
      });
    }
    pushState().then((p) => put("notifications", p === "on" ? { text: "Alerts are on for this device" } : { text: "Alerts are off on this device", bad: true })).catch(() => {});
    return () => { off = true; };
  }, [items]);

  const q = phone ? quality(phone.quality) : null;
  return (
    <div className="flex flex-col gap-5 md:gap-7">
      <h1 className="text-xl font-bold tracking-tight md:text-[28px]">Settings</h1>
      <Link href={phone ? "/settings/channel" : "/settings/notifications"} className="flex flex-wrap items-center gap-4 rounded-3xl bg-sidebar p-5 text-white no-underline hover:text-white md:p-7">
        <span aria-hidden className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-whatsapp text-sidebar"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.200" strokeLinejoin="round"><path d="M21 11.500a8.500 8.500 0 0 1-12.600 7.400L3.500 20.500l1.600-4.700A8.500 8.500 0 1 1 21 11.500z" /></svg></span>
        <span className="min-w-0 flex-1"><strong className="block truncate text-lg font-bold tracking-tight md:text-xl">{me.company_name.replace(/ Sdn Bhd$/i, "")}</strong><span className="block text-[15px] text-sidebar-text">{phone ? phone.number ?? "No WhatsApp number yet" : me.display_name}</span></span>
        {q ? <span className={cn("rounded-full px-3.5 py-1.5 text-[13px] font-bold", q.bad ? "bg-[#FFB547] text-[#2B1A00]" : "bg-sidebar-active text-[#6FE3C1]")}>{q.label}</span> : null}
      </Link>
      <div className="grid grid-cols-1 items-start gap-5 md:grid-cols-2 md:gap-6">
        {GROUPS.map((g) => {
          const list = items.filter((i) => SECTION[i.key]?.group === g);
          return list.length ? (
            <section key={g} aria-label={g} className="flex flex-col gap-2">
              <h2 className="px-1 text-sm font-semibold text-muted">{g}</h2>
              <ul className="overflow-hidden rounded-[20px] bg-white">{list.map((i) => {
                const n = now[i.key];
                return (
                  <li key={i.key} className="border-b border-line last:border-0"><Link href={i.href} className="flex min-h-[76px] items-center gap-4 px-4 py-3 text-ink no-underline hover:bg-panel hover:text-ink md:px-5">
                    <SectionIcon k={i.key} size={44} />
                    <span className="min-w-0 flex-1"><strong className="block text-[15px] font-semibold">{i.label}</strong><span className={cn("block text-[13px]", n?.bad ? "font-semibold text-warn-ink" : "text-muted")}>{n?.text ?? SECTION[i.key].hint}</span></span>
                    <svg width="8" height="14" viewBox="0 0 8 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0 text-faint"><path d="M1 1l6 6-6 6" /></svg>
                  </Link></li>
                );
              })}</ul>
            </section>
          ) : null;
        })}
      </div>
    </div>
  );
}
