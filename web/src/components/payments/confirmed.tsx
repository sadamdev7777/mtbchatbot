"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Avatar, Badge, Card, CardHeader, Empty, Skeleton, Stat } from "@/components/ui/misc";
import { supabaseBrowser } from "@/lib/supabase/client";
import { shortPackage } from "@/lib/trip";
import { formatPhone } from "@/lib/types";
import { ago, fmtDate, rm } from "@/lib/utils";

interface Booking {
  id: string; conversation_id: string; code: string; status: string; package: string | null; departure_date: string | null; pax: number | null;
  value: number | null; paid: number | null; confirmed_at: string | null; checked_at: string | null; created_at: string;
  conversation: { contact: { name: string | null; wa_id: string } | null } | null;
}
const ENDED = ["cancelled", "refunded"];
const month = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { year: "numeric", month: "2-digit", timeZone: "Asia/Kuala_Lumpur" }).slice(0, 7);

/** Customers whose payment TravelCRM has confirmed, and those holding seats without paying yet. */
export function ConfirmedPayments() {
  const [rows, setRows] = useState<Booking[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(0);
  useEffect(() => {
    supabaseBrowser().from("crm_bookings")
      .select("id, conversation_id, code, status, package, departure_date, pax, value, paid, confirmed_at, checked_at, created_at, conversation:conversations(contact:contacts(name, wa_id))")
      .order("confirmed_at", { ascending: false, nullsFirst: false }).limit(500)
      .then(({ data, error }) => { setFailed(!!error); setRows((data ?? []) as unknown as Booking[]); setNow(Date.now()); });
  }, []);
  if (rows === null) return <Skeleton rows={5} />;
  if (failed) return <p role="alert" className="rounded-xl bg-danger-soft px-4 py-3 text-sm text-danger">The payments could not be loaded. Open the page again.</p>;

  const active = rows.filter((r) => !ENDED.includes(r.status));
  const confirmed = active.filter((r) => r.confirmed_at);
  const held = active.filter((r) => !r.confirmed_at);
  const thisMonth = confirmed.filter((r) => month(r.confirmed_at!) === month(new Date(now).toISOString()));
  const sum = (list: Booking[], f: "paid" | "value") => list.reduce((n, r) => n + Number(r[f] ?? 0), 0);
  const checked = rows.map((r) => r.checked_at).filter((x): x is string => !!x).sort().at(-1);

  const row = (r: Booking) => {
    const c = r.conversation?.contact;
    const name = c?.name ?? (c ? formatPhone(c.wa_id) : r.code);
    const left = Number(r.value ?? 0) - Number(r.paid ?? 0);
    return (
      <li key={r.id}>
        <Link href={`/inbox?c=${r.conversation_id}`} aria-label={`Open the chat with ${name}`} className="flex items-center gap-3 px-4 py-3.5 text-ink no-underline hover:bg-panel hover:text-ink md:px-5">
          <Avatar name={name} />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2"><strong className="truncate text-[15px]">{name}</strong>
              {r.confirmed_at ? <Badge tone={r.status === "full_payment" ? "success" : "info"}>{r.status === "full_payment" ? "Fully paid" : "Deposit"}</Badge> : null}</span>
            <span className="block truncate text-[13px] text-muted">{[r.package ? shortPackage(r.package) || r.package : null, r.departure_date ? fmtDate(r.departure_date) : null, r.pax ? `${r.pax} pax` : null].filter(Boolean).join(" · ")}</span>
          </span>
          <span className="shrink-0 text-right">
            <strong className="block text-[15px] tabular-nums">{rm(r.confirmed_at ? r.paid : r.value)}</strong>
            <span className="block text-xs text-muted">{r.confirmed_at ? (left > 0.5 ? `${rm(left)} to go` : fmtDate(r.confirmed_at)) : r.code}</span>
          </span>
        </Link>
      </li>
    );
  };
  return (
    <>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 md:gap-3">
        <div className="col-span-2 md:col-span-1"><Stat label="Received this month" value={rm(sum(thisMonth, "paid"))} sub={`${thisMonth.length} ${thisMonth.length === 1 ? "customer" : "customers"}`} /></div>
        <Stat label="Confirmed in all" value={confirmed.length} sub={rm(sum(confirmed, "paid"))} />
        <Stat label="Seat locked, not paid" value={held.length} tone={held.length ? "warn" : undefined} sub={held.length ? `worth ${rm(sum(held, "value"))}` : undefined} />
      </div>
      <Card>
        <CardHeader title="Confirmed payments" description={checked ? `Checked with TravelCRM ${ago(checked, now)}` : "From TravelCRM"} />
        {confirmed.length ? <ul className="divide-y divide-line">{confirmed.map(row)}</ul> : <Empty title="No confirmed payment yet">A customer shows here once TravelCRM records the deposit.</Empty>}
      </Card>
      {held.length ? (
        <Card>
          <CardHeader title="Seat locked, not paid yet" description="They have a booking but TravelCRM has no payment. Worth a follow-up." />
          <ul className="divide-y divide-line">{held.map(row)}</ul>
        </Card>
      ) : null}
    </>
  );
}
