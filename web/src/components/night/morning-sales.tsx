"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge, Card } from "@/components/ui/misc";
import { holdText, type MorningData, type Person, planFor, type PlanKey, type Temp, todayMy, topTrips, tripName } from "@/lib/morning";
import { supabaseBrowser } from "@/lib/supabase/client";
import { dayLabel } from "@/lib/trip";
import { formatPhone } from "@/lib/types";
import { ago, cn, rm } from "@/lib/utils";

const TEMPS: { key: Temp; name: string; what: string; tone: string }[] = [
  { key: "HOT", name: "Hot", what: "Want to book: asked for the form or how to pay", tone: "bg-[#C2410C] text-white" },
  { key: "WARM", name: "Warm", what: "Chose a date, or asked 4 questions or more", tone: "bg-[#FFB547] text-[#2B1A00]" },
  { key: "NEW", name: "New", what: "Just came in, the bot is still talking to them", tone: "bg-[#BFE3DA] text-[#0B2B26]" },
  { key: "COLD", name: "Cold", what: "Quiet for 3 days, or said no", tone: "bg-[#C3CFDB] text-[#1B2A3A]" },
];
const H2 = "text-[17px] font-bold tracking-tight md:text-xl";

function Big({ label, n, line, sub, tone }: { label: string; n: number; line: string; sub: string; tone: string }) {
  return (
    <section className="min-w-0 flex-1 md:min-w-[300px]">
      <h2 className="text-[15px] font-semibold text-sidebar-text md:text-base">{label}</h2>
      <div className="flex items-center gap-4 md:gap-5">
        <p className={cn("text-[88px] font-extrabold leading-[1.05] tracking-[-0.06em] tabular-nums md:text-[120px]", tone)}>{n}</p>
        <div className="min-w-0"><p className="text-lg font-bold leading-snug md:text-xl">{line}</p><p className="mt-1 text-sm text-sidebar-text">{sub}</p></div>
      </div>
    </section>
  );
}

/** What a manager needs first thing in the morning: forms filled in, payments, and how warm every open customer is. */
export function MorningSales() {
  const [d, setD] = useState<MorningData | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<PlanKey | "NEW" | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const load = useCallback(async () => {
    const { data, error } = await supabaseBrowser().rpc("rpc_morning_sales");
    setFailed(!!error);
    if (data) setD(data as MorningData);
  }, []);
  useEffect(() => { void load(); }, [load]);
  function show(k: PlanKey | "NEW") {
    setOpen(k);
    requestAnimationFrame(() => list.current?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }));
  }

  if (!d) return failed
    ? <Card className="flex flex-wrap items-center justify-between gap-3 p-5 text-sm"><p role="alert">The report could not be loaded.</p><Button variant="secondary" onClick={load}>Try again</Button></Card>
    : <div aria-hidden className="h-64 animate-pulse rounded-3xl bg-white" />;
  const today = todayMy();
  const plan = planFor(d, today, rm);
  const trips = topTrips(d.trips), most = Math.max(1, ...trips.map((t) => t.n));
  const waitingValue = d.waiting.reduce((n, w) => n + Number(w.value ?? 0), 0);
  const month = new Date(`${d.day}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" });
  const n = (c: number, one: string, many: string) => `${c} ${c === 1 ? one : many}`;
  return (
    <div className="flex flex-col gap-4 md:gap-5">
      <div className="rounded-3xl bg-sidebar p-5 text-white md:p-8">
        <p className="mb-4 text-[15px] md:text-lg">{dayLabel(d.day, false)}: {n(d.new_customers, "new customer", "new customers")} wrote in.</p>
        <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:gap-10">
          <Big label="Filled in the booking form yesterday" n={d.forms.customers} tone="text-[#6FE3C1]" line={d.forms.customers ? `${n(d.forms.pax, "person", "people")}, ${rm(d.forms.value)}` : "No form yesterday"}
            sub={d.waiting.length ? `${n(d.waiting.length, "booking is", "bookings are")} waiting to pay, ${rm(waitingValue)} in total` : "Nobody is waiting to pay"} />
          <Big label="Paid yesterday" n={d.paid.customers} tone={d.paid.customers ? "text-[#6FE3C1]" : "text-[#FFB547]"} line={d.paid.customers ? rm(d.paid.value) : "No payment yesterday"}
            sub={`${month} so far: ${n(d.paid_month.customers, "customer", "customers")}, ${rm(d.paid_month.value)}`} />
        </div>
      </div>

      <Card className="p-4 md:p-6">
        <h2 className={H2}>Where your {d.people.length} open customers stand</h2>
        <div className="mt-3 flex flex-col gap-1.5 md:mt-4 md:flex-row">
          {TEMPS.map((t) => { const c = d.people.filter((p) => p.temp === t.key).length; return (
            <button key={t.key} type="button" onClick={() => show(t.key)} style={{ flexGrow: Math.max(1, c) }}
              className={cn("flex items-center gap-3.5 rounded-xl px-4 py-3 text-left md:min-w-[200px] md:basis-0 md:flex-col md:items-start md:gap-0 md:rounded-2xl md:px-5 md:py-4", t.tone)}>
              <span className="order-1 min-w-[56px] text-4xl font-extrabold tracking-tight tabular-nums md:order-2 md:text-6xl">{c}</span>
              <span className="order-2 text-base font-bold md:order-1">{t.name}<span className="block text-[13px] font-normal md:hidden">{t.what}</span></span>
              <span className="order-3 hidden text-sm md:block">{t.what}</span>
            </button>); })}
        </div>
      </Card>

      {plan.length ? (
        <Card className="p-4 md:p-6">
          <h2 className={H2}>Plan for today</h2>
          <ul className="mt-2 divide-y divide-line">{plan.map((r) => (
            <li key={r.key} className="flex flex-col gap-2 py-3.5 md:flex-row md:items-center md:gap-5">
              <span className="flex items-baseline gap-2.5 md:contents">
                <strong className="text-[15px] md:order-1 md:w-60">{r.title}</strong>
                <strong className="-order-1 text-[26px] font-extrabold leading-8 tracking-tight tabular-nums md:order-2 md:w-16">{r.n}</strong>
              </span>
              <strong className="hidden w-48 text-[15px] md:order-3 md:block">{r.fact}</strong>
              <span className="text-[15px] text-body md:order-4 md:flex-1"><span className="md:hidden">{r.key === "waiting" ? `${r.fact}. ` : ""}</span>{r.todo}</span>
              <Button variant={r.strong ? "primary" : "secondary"} className="w-full md:order-5 md:w-36" onClick={() => show(r.key)}>{r.key === "waiting" ? `See ${n(r.n, "booking", "bookings")}` : `See ${n(r.n, "chat", "chats")}`}</Button>
            </li>))}</ul>
        </Card>
      ) : null}

      <div ref={list} className="scroll-mt-4">
        {open && open !== "waiting" ? <People key={open} temp={open} people={d.people.filter((p) => p.temp === open)} onClose={() => setOpen(null)} /> : null}
        {open === "waiting" ? <h2 className="sr-only">Waiting to pay</h2> : null}
        <div className={cn("grid grid-cols-1 gap-4 md:gap-5 lg:grid-cols-5", open && open !== "waiting" && "mt-4 md:mt-5")}>
          <Card className="p-4 md:p-6 lg:col-span-3">
            <h2 className={H2}>Filled in the form, waiting to pay</h2>
            {d.waiting.length ? <ul className="mt-2 divide-y divide-line">{d.waiting.map((w, i) => { const late = w.hold_until < today; const body = (
              <>
                <span className="min-w-0 flex-1"><strong className="block truncate text-[15px]">{w.who || tripName(w.trip)}</strong>
                  <span className="block truncate text-[13px] text-muted">{[w.who ? tripName(w.trip) : null, w.pax ? `${w.pax} pax` : null, `form ${dayLabel(w.booked_on, false)}`].filter(Boolean).join(" · ")}</span></span>
                <span className="shrink-0 text-right"><strong className="block text-[15px] tabular-nums">{w.value ? rm(w.value) : ""}</strong><span className={cn("block text-[13px]", late ? "font-bold text-danger" : "text-muted")}>{holdText(w.hold_until, today)}</span></span>
              </>); return (
              <li key={w.code ?? i}>{w.c ? <Link href={`/inbox?c=${w.c}`} className="-mx-2 flex items-center gap-4 rounded-lg px-2 py-3 text-ink no-underline hover:bg-panel hover:text-ink">{body}</Link> : <div className="flex items-center gap-4 py-3">{body}</div>}</li>); })}</ul>
              : <p className="mt-2 text-sm text-muted">Nobody is waiting to pay.</p>}
          </Card>
          <Card className="p-4 md:p-6 lg:col-span-2">
            <h2 className={H2}>What yesterday&apos;s {n(d.new_customers, "customer", "customers")} asked about</h2>
            {trips.length ? <ul className="mt-4 flex flex-col gap-3.5">{trips.map((t) => (
              <li key={t.name} className="flex items-center gap-3 text-[15px]"><span className="w-36 shrink-0 truncate" title={t.name}>{t.name}</span>
                <span className="flex-1"><span className={cn("block h-5 rounded-md", t.rest ? "bg-line" : "bg-brand")} style={{ width: `${(t.n / most) * 100}%` }} /></span><strong className="w-7 text-right tabular-nums">{t.n}</strong></li>))}</ul>
              : <p className="mt-2 text-sm text-muted">No new customer yesterday.</p>}
          </Card>
        </div>
      </div>
      <p className="text-[13px] text-muted">Bookings are counted when the phone number in TravelCRM matches a chat here.</p>
    </div>
  );
}

function People({ temp, people, onClose }: { temp: Temp; people: Person[]; onClose: () => void }) {
  const [all, setAll] = useState(false);
  const t = TEMPS.find((x) => x.key === temp)!;
  const seen = people.filter((p) => p.c), hidden = people.length - seen.length;
  return (
    <Card className="p-4 md:p-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className={H2}>{t.name} customers ({people.length})</h2>
        <span className="flex gap-2">{temp === "COLD" ? <Link href="/broadcast" className="inline-flex h-10 items-center rounded-lg px-3 text-sm font-semibold">Send an offer</Link> : null}<Button variant="ghost" onClick={onClose}>Close</Button></span>
      </div>
      <ul className="mt-1 divide-y divide-line">{(all ? seen : seen.slice(0, 15)).map((p) => (
        <li key={p.c}><Link href={`/inbox?c=${p.c}`} className="-mx-2 flex items-center gap-4 rounded-lg px-2 py-3 text-ink no-underline hover:bg-panel hover:text-ink">
          <span className="min-w-0 flex-1"><strong className="block truncate text-[15px]">{p.who || formatPhone(p.phone ?? "")}</strong>
            <span className="block truncate text-[13px] text-muted">{[tripName(p.trip), p.pax ? `${p.pax} pax` : null].filter(Boolean).join(" · ")}</span></span>
          {temp === "HOT" && p.has_form ? <Badge tone="warn">Has the form</Badge> : null}
          <span className="shrink-0 text-[13px] text-muted">{ago(p.last)}</span></Link></li>))}</ul>
      {seen.length > 15 ? <Button variant="secondary" className="mt-2 w-full md:w-auto" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${seen.length}`}</Button> : null}
      {hidden ? <p className="mt-2 text-[13px] text-muted">{hidden} more belong to other teams.</p> : null}
    </Card>
  );
}
