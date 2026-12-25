"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { CRM_STATUS, LinkBookingDialog } from "@/components/bookings/link-booking";
import { useMe } from "@/components/shell/me-context";
import { Avatar, Skeleton } from "@/components/ui/misc";
import { Select } from "@/components/ui/input";
import { useDirectory } from "@/lib/directory";
import { callFunction } from "@/lib/functions";
import { isAdmin } from "@/lib/roles";
import { supabaseBrowser } from "@/lib/supabase/client";
import { dayLabel, shortPackage } from "@/lib/trip";
import { ago, cn, timeAgo } from "@/lib/utils";
import { dur, rangeDates, RANGES } from "./overview";
import { SetupCard } from "./setup-card";

type Range = keyof typeof RANGES;
interface Row { id: string; name: string; package: string | null; pax: number | null; value: number | null }
interface Home {
  connected: boolean; synced_at: string | null; needs_staff: number; needs_staff_since: string | null; chats: number;
  confirmed: { n: number; value: number; paid: number; pax: number; rows: (Row & { departure_date: string | null; status: string; paid: number | null; confirmed_at: string })[] };
  unconfirmed: (Row & { stage: "booking" | "deposit" | "full_payment" })[]; unconfirmed_n: number;
  locked: { n: number; value: number; rows: (Row & { booked_on: string | null })[] };
  open: { n: number; value: number; pax: number; no_trip: number; rows: (Row & { last_inbound_at: string })[]; trips: { package: string; n: number; value: number }[] };
  funnel: { chats: number; priced: number; linked: number; deposit: number }; priced_no_link: number;
  reply_ai_s: number | null; reply_staff_s: number | null; replies_ai: number; replies_staff: number; messages_in: number; after_hours: number;
  heat: [number, number, number][]; team: { name: string; ai: boolean; role: string; chats: number }[];
  claude: { spent_rm: number; cap_rm: number | null } | null;
}

const money = (n: number | null | undefined) => (n == null ? "" : `RM${Math.round(Number(n)).toLocaleString("en-MY")}`);
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
const trip = (r: { package: string | null }) => shortPackage(r.package) || "Trip not chosen";
const MARKED = { booking: "Marked as booked", deposit: "Marked as deposit paid", full_payment: "Marked as fully paid" };
// On a phone everything is a step smaller, so the first screen answers: who is waiting, what is paid, what is locked, what is open.
const card = "rounded-2xl bg-white p-4 md:rounded-[20px] md:p-6";
const h2 = "text-[15px] font-bold leading-6 text-ink md:text-[17px]";

const figure = "shrink-0 text-2xl font-extrabold leading-none tracking-tighter md:text-[40px]";

/** New design. In the order of how sure the money is: paid in TravelCRM, seats locked, still asking. Then how the team is doing. */
export function DashboardHome() {
  const me = useMe();
  const dir = useDirectory();
  const [range, setRange] = useState<Range>("30d");
  const [team, setTeam] = useState("");
  const [d, setD] = useState<Home | null>(null);
  const [now, setNow] = useState(0);
  const [err, setErr] = useState("");
  const [link, setLink] = useState<Row | null>(null);
  const [checking, setChecking] = useState("");
  const load = useCallback(async () => {
    const { from, to } = rangeDates(range);
    const { data, error } = await supabaseBrowser().rpc("rpc_dashboard_home", { p_from: from, p_to: to, p_team: team || null });
    if (error || !data) { setErr("The dashboard could not load. Pull down or reload to try again."); return; }
    setErr(""); setD(data as Home); setNow(Date.now());
  }, [range, team]);
  // Loads when the period or team changes, and every two minutes while the page is open.
  useEffect(() => {
    const first = setTimeout(load, 0);
    const t = setInterval(() => { if (!document.hidden) load(); }, 120_000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [load]);
  async function checkNow() {
    setChecking("Checking…");
    try {
      const r = await callFunction<{ recent?: boolean }>("tb-webhook", { action: "crm_check" });
      setChecking(r.recent ? "Checked less than 10 minutes ago" : "");
      await load();
    } catch (e) { setChecking((e as Error).message); }
  }

  const hour = Number(new Date().toLocaleString("en-MY", { hour: "numeric", hour12: false, timeZone: "Asia/Kuala_Lumpur" })) % 24;
  const greet = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  return (
    <div className="flex flex-col gap-3 tabular-nums md:gap-5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2.5 md:gap-3">
        <div className="flex w-full items-baseline justify-between gap-3 sm:block sm:w-auto">
          <p className="min-w-0 truncate text-base font-bold tracking-tight md:text-2xl">{greet}, {me.display_name}</p>
          <p className="shrink-0 text-[13px] text-muted md:text-sm"><span className="sm:hidden">{new Date().toLocaleDateString("en-MY", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kuala_Lumpur" })}</span><span className="hidden sm:inline">{new Date().toLocaleDateString("en-MY", { weekday: "long", day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kuala_Lumpur" })}</span>{me.role === "staff" ? " · your chats" : ""}</p>
        </div>
        <div className="flex w-full items-center gap-2 sm:w-auto">
          {me.role !== "staff" && (dir?.teams.length ?? 0) > 1 ? <Select aria-label="Team" value={team} onChange={(e) => setTeam(e.target.value)} className="h-11 w-[118px] shrink-0 px-2 sm:w-44 sm:px-3"><option value="">All teams</option>{dir?.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select> : null}
          <div role="group" aria-label="Period" className="flex min-w-0 flex-1 gap-0.5 rounded-xl bg-line p-1 sm:flex-none sm:gap-1">
            {(Object.keys(RANGES) as Range[]).map((k) => (
              <button key={k} type="button" aria-pressed={range === k} onClick={() => setRange(k)} className={cn("h-9 flex-1 whitespace-nowrap rounded-lg px-1.5 text-[13px] font-semibold sm:px-4 sm:text-sm", range === k ? "bg-white text-ink" : "text-body")}>{k === "today" ? "Today" : k === "7d" ? "7 days" : "30 days"}</button>
            ))}
          </div>
        </div>
      </div>
      {err ? <p role="alert" className="rounded-xl bg-danger-soft px-4 py-3 text-sm text-danger">{err}</p> : null}
      {!d ? (err ? null : <Skeleton rows={6} />) : (
        <>
          {d.needs_staff ? (
            <Link href="/inbox?tab=needs" className="flex min-h-11 items-center justify-between gap-3 rounded-2xl bg-danger-soft px-4 py-2.5 text-[13px] font-semibold text-danger no-underline hover:text-danger md:px-5 md:py-3.5 md:text-sm">
              <span className="min-w-0 truncate md:hidden">{d.needs_staff} waiting for staff{d.needs_staff_since ? `, longest ${timeAgo(d.needs_staff_since, now)}` : ""}</span>
              <span className="hidden md:inline">{d.needs_staff} {d.needs_staff === 1 ? "customer is" : "customers are"} waiting for staff{d.needs_staff_since ? `, the longest for ${timeAgo(d.needs_staff_since, now)}` : ""}</span><span className="shrink-0 underline underline-offset-2">Open inbox</span>
            </Link>
          ) : null}
          <Confirmed d={d} now={now} admin={isAdmin(me.role)} checking={checking} onCheck={checkNow} onLink={setLink} />
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 md:gap-5 lg:grid-cols-3">
            <Locked d={d} />
            <section className={cn(card, "flex flex-col gap-1 md:gap-3")}>
              <div className="flex items-baseline justify-between gap-3 md:contents">
                <h2 className={h2}>Still asking</h2>
                <p className={figure}>{d.open.n} <span className="text-[15px] tracking-tight md:text-xl">{d.open.n ? money(d.open.value) : ""}<span className="hidden md:inline">{d.open.n ? " if all book" : ""}</span></span></p>
              </div>
              <p className="text-[13px] leading-5 text-body md:text-sm">{d.open.pax ? `${d.open.pax} travellers. ` : ""}An estimate from the lowest adult price, not confirmed money.{d.open.no_trip ? ` ${d.open.no_trip} more have not chosen a trip.` : ""}</p>
            </section>
            <Funnel d={d} />
          </div>
          <div className="grid grid-cols-1 gap-3 md:gap-5 lg:grid-cols-[1.35fr_1fr]">
            <Chase d={d} now={now} />
            <Trips d={d} />
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 md:gap-5 xl:grid-cols-[1fr_1.35fr_1fr]">
            <Replies d={d} />
            <Heat d={d} />
            <Team d={d} />
          </div>
        </>
      )}
      {isAdmin(me.role) ? <SetupCard /> : null}
      {link ? <LinkBookingDialog conversationId={link.id} name={link.name} onClose={() => setLink(null)} onLinked={load} /> : null}
    </div>
  );
}

function Confirmed({ d, now, admin, checking, onCheck, onLink }: { d: Home; now: number; admin: boolean; checking: string; onCheck: () => void; onLink: (r: Row) => void }) {
  const c = d.confirmed;
  return (
    <section className="grid items-center gap-3 rounded-2xl bg-sidebar p-4 text-white md:gap-6 md:rounded-3xl md:p-9 lg:grid-cols-[1fr_1.3fr] lg:gap-12">
      <div>
        <h2 className="text-[13px] font-semibold text-sidebar-muted md:text-base">Confirmed deposits</h2>
        <div className="mt-1.5 flex items-center gap-3.5 md:mt-1 md:gap-7">
          <p className={cn("font-extrabold tracking-tighter", c.n ? "text-[#6FE3C1]" : "text-sidebar-muted", c.n > 99 ? "text-[44px] md:text-[88px]" : "text-[56px] md:text-[150px]", "leading-[0.9]")}>{c.n}</p>
          <div className="min-w-0">
            <p className="text-[22px] font-bold leading-7 tracking-tight md:text-4xl">{money(c.value) || "RM0"}</p>
            <p className="text-[13px] text-sidebar-text md:hidden">{c.n ? `${money(c.paid) || "RM0"} received, ${c.pax} travellers` : "in sales"}</p>
            <p className="mt-1 hidden text-[15px] text-sidebar-text md:block">{c.n ? `in sales, ${c.pax} travellers` : "in sales"}</p>
            {c.n ? <p className="hidden text-[15px] text-sidebar-text md:block">{money(c.paid) || "RM0"} received so far</p> : null}
            <p className="mt-2 hidden text-[13px] text-sidebar-muted md:block">From {d.chats} {d.chats === 1 ? "customer" : "customers"} who chatted</p>
          </div>
        </div>
        <p className="mt-2 text-xs text-sidebar-muted md:mt-3 md:text-[13px]">
          <span className="md:hidden">From {d.chats} {d.chats === 1 ? "customer" : "customers"}. </span>
          {!d.connected ? <>TravelCRM is not connected, so nothing can be confirmed yet. {admin ? <Link href="/settings/integrations" className="font-semibold text-white hover:text-white">Connect it</Link> : null}</>
            : <><span className="hidden md:inline">Confirmed by TravelCRM{d.synced_at ? `, checked ${ago(d.synced_at, now)}` : ""}.</span><span className="md:hidden">Checked {d.synced_at ? ago(d.synced_at, now) : "with TravelCRM"}.</span> {admin ? <button type="button" onClick={onCheck} disabled={checking === "Checking…"} className="-my-3 py-3 font-semibold text-white underline underline-offset-2 md:my-0 md:py-0">{checking === "Checking…" ? checking : "Check now"}</button> : null}{checking && checking !== "Checking…" ? <span role="status"> {checking}</span> : null}</>}
        </p>
      </div>
      <div className="flex min-w-0 flex-col gap-2 md:gap-2.5">
        {c.rows.map((r, i) => (
          <Link key={`${r.id}-${i}`} href={`/inbox?c=${r.id}`} className="flex items-center gap-3 rounded-xl bg-sidebar-card px-3 py-2 text-white md:rounded-2xl md:px-4 md:py-3.5 no-underline hover:bg-sidebar-active hover:text-white">
            <span className="min-w-0 flex-1"><strong className="block truncate text-sm md:text-base">{r.name}</strong><span className="block truncate text-xs text-sidebar-text md:text-[13px]">{[trip(r), r.pax ? `${r.pax} pax` : "", r.departure_date ? dayLabel(r.departure_date) : ""].filter(Boolean).join(", ")}</span></span>
            <span className={cn("hidden shrink-0 rounded-lg px-2.5 py-1 text-[13px] font-bold sm:block", r.status === "full_payment" ? "bg-white text-sidebar" : "bg-[#6FE3C1] text-sidebar")}>{CRM_STATUS[r.status]}</span>
            <span className="shrink-0 text-[15px] font-bold tracking-tight md:text-lg">{money(r.value ?? r.paid)}</span>
          </Link>
        ))}
        {c.n > c.rows.length ? <p className="px-1 text-[13px] text-sidebar-muted">{c.n - c.rows.length} more</p> : null}
        {!c.n && !d.unconfirmed.length ? <p className="rounded-2xl bg-sidebar-card px-4 py-3 text-center text-sm text-sidebar-text md:py-6">No deposit in this period yet.</p> : null}
        {d.unconfirmed.length ? (
          <div className={cn("flex flex-col", c.n && "mt-1 md:mt-2")}>
            <h3 className="px-1 text-xs font-semibold text-[#FFD08A] md:text-sm">{d.connected ? "Marked by staff, not found in TravelCRM" : "Marked by staff, not confirmed"}</h3>
            {d.unconfirmed.map((r) => (
              <div key={r.id} className="flex items-center gap-3 border-b border-sidebar-active px-1 py-1.5 last:border-0 last:pb-0 md:py-2.5 md:last:pb-2.5">
                <Link href={`/inbox?c=${r.id}`} className="min-w-0 flex-1 text-white no-underline hover:text-white"><strong className="block truncate text-sm md:text-[15px]">{r.name}</strong><span className="block truncate text-xs text-sidebar-text md:text-[13px]">{trip(r)}{r.pax ? `, ${r.pax} pax` : ""}. {MARKED[r.stage]}</span></Link>
                {d.connected ? <button type="button" onClick={() => onLink(r)} className="h-10 shrink-0 rounded-lg bg-white px-3 text-[13px] md:px-3.5 font-bold text-sidebar">Link booking</button> : null}
              </div>
            ))}
            {d.unconfirmed_n > d.unconfirmed.length ? <p className="px-1 pt-2 text-[13px] text-sidebar-muted">{d.unconfirmed_n - d.unconfirmed.length} more</p> : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

function Locked({ d }: { d: Home }) {
  const on = d.locked.n > 0;
  return (
    <section className={cn("flex flex-col gap-1 rounded-2xl p-4 md:gap-3 md:rounded-[20px] md:p-6", on ? "bg-[#FFB547] text-[#2B1A00]" : "bg-white")}>
      <div className="flex items-baseline justify-between gap-3 md:contents">
        <h2 className="min-w-0 text-[15px] font-bold leading-6 md:text-[17px]">Seat locked, <span className="md:hidden">unpaid</span><span className="hidden md:inline">deposit not paid</span></h2>
        <p className={figure}>{d.locked.n} <span className="text-[15px] tracking-tight md:text-xl">{on ? money(d.locked.value) : ""}</span></p>
      </div>
      {on ? (
        <ul>{d.locked.rows.map((r, i) => (
          <li key={`${r.id}-${i}`}><Link href={`/inbox?c=${r.id}`} className="flex min-h-11 items-center justify-between gap-3 py-1 text-sm font-medium text-[#2B1A00] no-underline hover:text-[#2B1A00] hover:underline">
            <span className="min-w-0"><strong className="block truncate">{r.name}</strong><span className="block truncate text-[13px]">{r.pax ? `${r.pax} pax, ` : ""}{trip(r)}</span></span><span className="shrink-0">{r.booked_on ? dayLabel(r.booked_on, false) : ""}</span></Link></li>
        ))}</ul>
      ) : <p className="text-sm text-body">{d.connected ? "Nobody has a locked seat waiting for payment." : "Shown once TravelCRM is connected."}</p>}
    </section>
  );
}

function Funnel({ d }: { d: Home }) {
  const steps = [["Chatted", d.funnel.chats, "#A9D9CB"], ["Got a price", d.funnel.priced, "#5DB49D"], ["Booking link", d.funnel.linked, "#FFB547"], ["Paid deposit", d.funnel.deposit, "#0A5C4C"]] as const;
  const most = Math.max(1, d.funnel.chats);
  return (
    <section className={cn(card, "flex flex-col gap-2 md:col-span-2 md:gap-3 lg:col-span-1")}>
      <h2 className={h2}>From chat to deposit</h2>
      <ul className="flex flex-col gap-1.5 md:gap-2">{steps.map(([label, n, colour]) => (
        <li key={label} className="grid grid-cols-[96px_1fr_32px] items-center gap-2.5 text-[13px] md:text-sm"><span>{label}</span><span className="h-3 md:h-[18px] rounded-[5px]" style={{ width: `${n ? Math.min(100, Math.max(3, (n / most) * 100)) : 0}%`, background: colour }} aria-hidden /><strong className="text-right">{n}</strong></li>
      ))}</ul>
      {d.priced_no_link ? <p className="text-[13px] text-body md:text-sm">{d.priced_no_link} got a price but not the booking link.</p> : null}
    </section>
  );
}

function Chase({ d, now }: { d: Home; now: number }) {
  return (
    <section className={cn(card, "pb-2 md:pb-3")}>
      <div className="flex items-baseline justify-between gap-3"><h2 className={h2}>Chase these first</h2><p className="text-[13px] text-muted">Highest value, still asking</p></div>
      {d.open.rows.length ? (
        <ul className="mt-2">{d.open.rows.map((r) => {
          const days = Math.floor((now - Date.parse(r.last_inbound_at)) / 86400_000);
          return (
            <li key={r.id} className="border-t border-line"><Link href={`/inbox?c=${r.id}`} className="flex items-center gap-3 py-2 text-ink md:py-3 no-underline hover:text-ink">
              <span className="min-w-0 flex-1"><span className="block truncate text-sm md:text-[15px]"><strong className="font-semibold">{trip(r)}</strong>{r.pax ? `, ${r.pax} pax` : ""}</span>
                <span className="block truncate text-[13px] text-muted">{r.name} · <span className={days > 7 ? "text-danger" : ""}>{days < 1 ? "wrote today" : `quiet for ${days} ${days === 1 ? "day" : "days"}`}</span></span></span>
              <span className="shrink-0 text-[15px] font-bold tracking-tight md:text-[17px]">{money(r.value)}</span>
              <span className="hidden h-10 shrink-0 items-center rounded-lg bg-brand-soft px-4 text-sm font-semibold text-brand-darker sm:flex">Open chat</span>
            </Link></li>
          );
        })}</ul>
      ) : <p className="py-8 text-center text-sm text-muted">Nobody is asking about a trip right now.</p>}
    </section>
  );
}

function Trips({ d }: { d: Home }) {
  const most = Math.max(1, ...d.open.trips.map((t) => Number(t.value)));
  return (
    <section className={cn(card, "flex flex-col")}>
      <h2 className={h2}>Where open sales are</h2>
      {d.open.trips.length ? (
        <ul className="mt-2 flex flex-1 flex-col justify-between gap-2.5 md:mt-4 md:gap-3.5">{d.open.trips.map((t, i) => (
          <li key={t.package}><span className="flex justify-between gap-3 text-[13px] md:text-sm"><span className="truncate font-semibold">{shortPackage(t.package)}</span><span className="shrink-0 text-body">{money(t.value)}</span></span>
            <span className="mt-1 block h-2 rounded-md bg-chip md:mt-1.5 md:h-3" aria-hidden><span className={cn("block h-2 rounded-md md:h-3", i < 2 ? "bg-brand" : "bg-[#7DBFAE]")} style={{ width: `${(Number(t.value) / most) * 100}%` }} /></span></li>
        ))}</ul>
      ) : <p className="py-8 text-center text-sm text-muted">Nothing open yet.</p>}
    </section>
  );
}

function Replies({ d }: { d: Home }) {
  const all = d.replies_ai + d.replies_staff, ai = pct(d.replies_ai, all);
  const time = (s: number | null) => (s ? dur(Math.round(s)) : "–");
  return (
    <section className={cn(card, "flex flex-col gap-2.5 md:gap-4")}>
      <h2 className={h2}>First reply</h2>
      <div className="flex gap-5">
        <div className="flex-1"><p className="text-2xl font-extrabold tracking-tighter md:text-4xl text-brand">{time(d.reply_ai_s)}</p><p className="text-[13px] text-muted md:mt-1">AI</p></div>
        <div className="flex-[1.3]"><p className="text-2xl font-extrabold tracking-tighter md:text-4xl">{time(d.reply_staff_s)}</p><p className="text-[13px] text-muted md:mt-1">Staff</p></div>
      </div>
      {all ? (
        <div className="border-t border-line pt-2.5 md:pt-4">
          <p className="mb-1.5 text-[13px] font-semibold md:mb-2 md:text-sm">Who sent the replies</p>
          <div className="flex h-2.5 gap-[3px] md:h-4" aria-hidden><span className="rounded-md bg-brand" style={{ flex: ai }} /><span className="rounded-md bg-[#FFB547]" style={{ flex: 100 - ai }} /></div>
          <p className="mt-1 flex justify-between text-[13px] md:mt-2"><span>AI {ai}%</span><span>Staff {100 - ai}%</span></p>
        </div>
      ) : null}
      {d.messages_in ? <p className="text-[13px] text-body md:text-sm">{pct(d.after_hours, d.messages_in)}% of customer messages come outside 9am to 6pm or on Sunday.</p> : null}
    </section>
  );
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const HOURS = [6, 8, 10, 12, 14, 16, 18, 20, 22];
const hourLabel = (h: number) => (h === 12 ? "12pm" : h < 12 ? `${h}am` : `${h - 12}pm`);
function Heat({ d }: { d: Home }) {
  const at = new Map(d.heat.map(([day, h, n]) => [`${day}-${h}`, n]));
  const most = Math.max(1, ...d.heat.map((x) => x[2]));
  const top = [...d.heat].sort((a, b) => b[2] - a[2])[0];
  const shade = (n: number) => { const s = n / most; return !n ? "bg-canvas" : s < 0.15 ? "bg-[#DCEFE9] text-sidebar" : s < 0.35 ? "bg-[#A9D9CB] text-sidebar" : s < 0.6 ? "bg-[#5DB49D] text-[#06211C]" : "bg-brand-dark text-white"; };
  const grid = "grid grid-cols-[32px_repeat(9,minmax(0,1fr))] items-center gap-1";
  return (
    <section className={cn(card, "md:order-last xl:order-none md:col-span-2 xl:col-span-1")}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3"><h2 className={h2}>When customers message</h2>{top ? <p className="text-[13px] text-muted">Busiest: {DAYS[top[0] - 1]} {hourLabel(top[1])}</p> : null}</div>
      <div className="mt-2.5 flex flex-col gap-1 md:mt-4">
        {DAYS.map((day, i) => (
          <div key={day} className={grid}><span className="text-xs text-muted">{day}</span>{HOURS.map((h) => { const n = at.get(`${i + 1}-${h}`) ?? 0; return <span key={h} title={`${day} ${hourLabel(h)}: ${n}`} className={cn("flex h-6 items-center justify-center rounded-md md:h-8 text-xs font-semibold", shade(n))}>{n || ""}</span>; })}</div>
        ))}
        <div className={cn(grid, "text-center text-[11px] text-muted")}><span />{HOURS.map((h) => <span key={h}>{hourLabel(h)}</span>)}</div>
      </div>
    </section>
  );
}

function Team({ d }: { d: Home }) {
  const c = d.claude, used = c?.cap_rm ? Math.min(100, pct(Number(c.spent_rm), Number(c.cap_rm))) : 0;
  return (
    <section className={cn(card, "flex flex-col gap-2 md:gap-3")}>
      <h2 className={h2}>Team</h2>
      {d.team.length ? (
        <ul className="flex flex-col gap-2 md:gap-2.5">{d.team.map((p) => (
          <li key={`${p.ai}-${p.name}`} className="flex items-center gap-3"><Avatar name={p.name} size={34} colour={p.ai ? "#5B4BC4" : "#0E7C66"} />
            <span className="min-w-0 flex-1"><strong className="block truncate text-sm font-semibold">{p.name}</strong><span className="block truncate text-xs text-muted">{p.ai ? `AI, ${p.role}` : p.role}</span></span>
            <span className="shrink-0 text-sm"><strong className="text-[17px]">{p.chats}</strong> {p.chats === 1 ? "chat" : "chats"}</span></li>
        ))}</ul>
      ) : <p className="py-6 text-center text-sm text-muted">No replies in this period.</p>}
      {c ? (
        <div className="mt-auto border-t border-line pt-3.5 text-[13px]">
          <p className="flex justify-between gap-3"><span>AI cost this month</span><span><strong>{money(c.spent_rm)}</strong>{c.cap_rm ? ` of ${money(c.cap_rm)}` : ""}</span></p>
          {c.cap_rm ? <div className="mt-2 h-2 rounded bg-chip" aria-hidden><div className={cn("h-2 rounded", used >= 100 ? "bg-danger" : used >= 80 ? "bg-orange" : "bg-brand")} style={{ width: `${Math.max(2, used)}%` }} /></div> : null}
          {used >= 100 ? <p className="mt-1.5 text-danger">The limit is reached, so all agents are paused.</p> : null}
        </div>
      ) : null}
    </section>
  );
}
