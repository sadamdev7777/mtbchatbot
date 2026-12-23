"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { AddDialog, STAGE_TONE } from "@/components/contacts/contacts-app";
import { useMe } from "@/components/shell/me-context";
import { Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";
import { useDirectory } from "@/lib/directory";
import { isAdmin } from "@/lib/roles";
import { supabaseBrowser } from "@/lib/supabase/client";
import { formatPhone, STAGES, stageLabel } from "@/lib/types";
import { cn } from "@/lib/utils";

interface Row { id: string; wa_id: string; name: string | null; destination: string | null; stage: string | null; conversation_id: string | null }
const PAGE = 40;

/** Contacts on a phone: just who, their number and what they asked about, with one tap to chat, call or WhatsApp. */
export function PhoneContacts() {
  const admin = isAdmin(useMe().role);
  const dir = useDirectory();
  const [q, setQ] = useState("");
  const [f, setF] = useState({ stage: "", dest: "", owner: "" });
  const [filters, setFilters] = useState(false);
  const [adding, setAdding] = useState(false);
  const [again, setAgain] = useState(0);
  // Every contact's stage and destination, for the counts on the stage buttons and the destination list.
  const [all, setAll] = useState<{ stage: string | null; destination: string | null }[]>([]);
  useEffect(() => {
    supabaseBrowser().from("contact_overview").select("stage, destination").limit(1000).then(({ data }) => setAll((data ?? []) as typeof all));
  }, [again]);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);

  async function load(from: number, term: string, mine: number) {
    let query = supabaseBrowser().from("contact_overview").select("id, wa_id, name, destination, stage, conversation_id")
      .order("last_message_at", { ascending: false, nullsFirst: false }).range(from, from + PAGE);
    const s = term.trim().replace(/[%,()]/g, " ").trim();
    if (s) {
      const digits = s.replace(/\D/g, "").replace(/^0/, "");
      query = query.or([`name.ilike.%${s}%`, `destination.ilike.%${s}%`, ...(digits.length >= 3 ? [`wa_id.ilike.%${digits}%`] : [])].join(","));
    }
    if (f.stage) query = query.eq("stage", f.stage);
    if (f.dest) query = query.eq("destination", f.dest);
    if (f.owner) query = query.eq("owner_member_id", f.owner);
    const { data } = await query;
    if (mine !== seq.current) return;
    const got = (data ?? []) as Row[];
    setMore(got.length > PAGE);
    setRows((prev) => (from === 0 ? got.slice(0, PAGE) : [...(prev ?? []), ...got.slice(0, PAGE)]));
    setBusy(false);
  }
  useEffect(() => {
    const mine = ++seq.current;
    const t = setTimeout(() => load(0, q, mine), q ? 250 : 0);
    return () => clearTimeout(t);
  }, [q, f, again]); // eslint-disable-line react-hooks/exhaustive-deps

  const extra = [f.dest, f.owner].filter(Boolean).length;
  const destinations = [...new Set(all.map((x) => x.destination).filter((d): d is string => !!d))].sort();
  const icon = "flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-lg hover:bg-chip";
  return (
    <div className="flex flex-col">
      <div className="sticky top-0 z-10 border-b border-line bg-white px-4 pb-3 pt-4">
        <div className="flex min-h-[44px] items-center justify-between">
          <h1 className="text-xl font-bold">Contacts</h1>
          {admin ? <button type="button" onClick={() => setAdding(true)} className="h-[40px] rounded-lg bg-brand px-4 text-sm font-semibold text-white">Add</button> : null}
        </div>
        <input type="search" aria-label="Search contacts" placeholder="Search name, number or destination" value={q} onChange={(e) => setQ(e.target.value)}
          className="mt-2 h-[44px] w-full rounded-lg border border-input bg-white px-3 outline-none focus:border-brand" />
        <div role="group" aria-label="Stage" className="-mx-4 mt-2.5 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none]">
          <button type="button" aria-expanded={filters} onClick={() => setFilters(!filters)} className={cn("h-[38px] shrink-0 rounded-full border px-3.5 text-[13px] font-semibold", extra ? "border-brand bg-brand-soft text-brand-darker" : "border-input bg-white text-body")}>Filter{extra ? ` (${extra})` : ""}</button>
          {[{ key: "", label: "All" }, ...STAGES].map((s) => {
            const n = s.key ? all.filter((x) => x.stage === s.key).length : all.length;
            if (s.key && !n && f.stage !== s.key) return null;
            return <button key={s.key} type="button" aria-pressed={f.stage === s.key} onClick={() => setF({ ...f, stage: s.key })} className={cn("h-[38px] shrink-0 rounded-full px-3.5 text-[13px] font-semibold", f.stage === s.key ? "bg-brand text-white" : "bg-chip text-body")}>{s.label}{all.length < 1000 ? <span className={cn("ml-1.5 font-medium tabular-nums", f.stage === s.key ? "text-white/85" : "text-muted")}>{n}</span> : null}</button>;
          })}
        </div>
        {filters ? (
          <div className="mt-2.5 grid grid-cols-2 gap-2">
            <Select aria-label="Destination" value={f.dest} onChange={(e) => setF({ ...f, dest: e.target.value })}><option value="">Any destination</option>{destinations.map((d) => <option key={d}>{d}</option>)}</Select>
            <Select aria-label="Owner" value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })}><option value="">Any owner</option>{(dir?.members ?? []).filter((m) => m.role !== "accounts").map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}</Select>
          </div>
        ) : null}
      </div>
      {rows === null ? <Skeleton rows={8} className="p-4" /> : null}
      {rows && !rows.length ? <p className="p-8 text-center text-sm text-muted">{q.trim() ? `No contact matches "${q.trim()}".` : f.stage || extra ? "Nobody matches this filter." : "No contacts yet."}</p> : null}
      <ul className="bg-white">
        {(rows ?? []).map((r) => {
          const digits = r.wa_id.replace(/\D/g, "");
          return (
            <li key={r.id} className="flex items-center gap-1 border-b border-line py-2 pl-4 pr-2">
              <Link href={r.conversation_id ? `/inbox?c=${r.conversation_id}` : `/contacts/${r.id}`} className="min-w-0 flex-1 text-ink no-underline hover:text-ink">
                <span className="flex items-center gap-2"><span className="truncate text-[15px] font-semibold">{r.name ?? formatPhone(r.wa_id)}</span>{r.stage && r.stage !== "lead" ? <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold", STAGE_TONE[r.stage])}>{stageLabel(r.stage)}</span> : null}</span>
                <span className="block truncate text-[13px] text-muted">{formatPhone(r.wa_id)}{r.destination ? ` · ${r.destination}` : ""}</span>
              </Link>
              <a href={`tel:+${digits}`} aria-label={`Call ${r.name ?? "this customer"}`} className={`${icon} text-brand`}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.300-1.300a2 2 0 0 1 2.1-.4c.9.3 1.800.6 2.800.7a2 2 0 0 1 1.700 2z" /></svg>
              </a>
              <a href={`https://wa.me/${digits}`} target="_blank" rel="noreferrer" aria-label={`Open ${r.name ?? "this customer"} in WhatsApp`} className={`${icon} text-whatsapp`}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M12 2a10 10 0 0 0-8.600 15.100L2 22l5-1.300A10 10 0 1 0 12 2zm0 18.200a8.200 8.200 0 0 1-4.200-1.150l-.300-.180-2.960.780.790-2.890-.200-.300A8.200 8.200 0 1 1 12 20.200zm4.500-6.140c-.250-.120-1.460-.720-1.680-.800-.230-.080-.390-.120-.560.120-.160.250-.640.800-.780.970-.140.160-.290.180-.530.060a6.700 6.700 0 0 1-1.980-1.220 7.400 7.400 0 0 1-1.370-1.700c-.140-.250 0-.380.110-.500.110-.110.250-.290.370-.430.120-.140.160-.250.250-.410.080-.160.040-.310-.020-.430-.060-.120-.560-1.340-.760-1.840-.200-.480-.410-.420-.560-.420h-.480a.920.920 0 0 0-.660.310 2.800 2.800 0 0 0-.870 2.070c0 1.220.890 2.400 1.010 2.570.120.160 1.750 2.670 4.240 3.740.590.260 1.050.410 1.410.520.590.190 1.130.160 1.560.100.480-.070 1.460-.600 1.670-1.170.210-.580.210-1.070.140-1.170-.060-.110-.220-.170-.470-.290z" /></svg>
              </a>
              <Link href={`/contacts/${r.id}`} aria-label={`Profile of ${r.name ?? "this customer"}`} className={`${icon} text-muted no-underline`}>ⓘ</Link>
            </li>
          );
        })}
      </ul>
      {more ? <button type="button" disabled={busy} onClick={() => { setBusy(true); load(rows?.length ?? 0, q, seq.current); }} className="m-4 h-11 rounded-lg border border-input bg-white text-sm font-semibold text-body disabled:opacity-60">{busy ? "Loading…" : "Show more"}</button> : null}
      <AddDialog open={adding} onClose={() => { setAdding(false); setAgain((n) => n + 1); }} />
    </div>
  );
}
