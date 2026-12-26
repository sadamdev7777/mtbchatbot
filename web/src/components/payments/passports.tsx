"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Avatar, Badge, Card, CardHeader } from "@/components/ui/misc";
import { docName, type Passport, passportState } from "@/lib/passports";
import { supabaseBrowser } from "@/lib/supabase/client";
import { shortPackage } from "@/lib/trip";
import { formatPhone } from "@/lib/types";
import { fmtDate } from "@/lib/utils";

interface Booking {
  id: string; conversation_id: string; code: string; package: string | null; departure_date: string | null; abroad: boolean; pax: number | null; passports_done_at: string | null;
  conversation: { contact: { name: string | null; wa_id: string } | null } | null;
}
const SEL = "id, conversation_id, code, package, departure_date, abroad, pax, passports_done_at, conversation:conversations(contact:contacts(name, wa_id))";
const today = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

/** Paid trips that have not left yet: passport copies for trips abroad, IC copies for trips in Malaysia. Hidden while there is none. */
export function PassportList() {
  const [rows, setRows] = useState<Booking[]>([]);
  const [copies, setCopies] = useState<Passport[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const load = useCallback(async () => {
    const sb = supabaseBrowser();
    const { data, error } = await sb.from("crm_bookings").select(SEL).not("abroad", "is", null).in("status", ["paid_deposit", "full_payment"]).gte("departure_date", today()).order("departure_date").limit(300);
    if (error) { setMsg("The document list could not be loaded. Open the page again."); return; }
    const list = (data ?? []) as unknown as Booking[];
    const { data: p } = list.length ? await sb.from("passports").select("id, conversation_id, doc_type, name, expires_on, readable").in("conversation_id", list.map((r) => r.conversation_id)) : { data: [] };
    setRows(list);
    setCopies((p ?? []) as Passport[]);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function complete(b: Booking, done: boolean) {
    setMsg("");
    const { error } = await supabaseBrowser().rpc("rpc_passports_complete", { p_booking: b.id, p_done: done });
    if (error) setMsg("That could not be saved. Try again.");
    void load();
  }

  if (!rows.length) return msg ? <p role="alert" className="text-sm text-danger">{msg}</p> : null;
  const all = rows.map((b) => ({ b, list: copies.filter((p) => p.conversation_id === b.conversation_id) })).map((x) => ({ ...x, s: passportState(x.list, x.b) }));
  const missing = all.filter((x) => x.s.left !== 0), ready = all.length - missing.length;
  const sorted = [...missing, ...all.filter((x) => x.s.left === 0)]; // nearest trip first within each
  return (
    <Card>
      <CardHeader title="Passports and IC" description={`${missing.length} still to collect · ${ready} complete. Passport for trips abroad, IC for trips in Malaysia.`} />
      {msg ? <p role="alert" className="px-5 pt-3 text-sm text-danger">{msg}</p> : null}
      <ul className="divide-y divide-line">{sorted.map(({ b, list, s }) => {
        const c = b.conversation?.contact;
        const name = c?.name ?? (c ? formatPhone(c.wa_id) : b.code);
        const isOpen = open === b.id;
        return (
          <li key={b.id}>
            <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : b.id)} className="flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-panel md:px-5">
              <Avatar name={name} />
              <span className="min-w-0 flex-1">
                <strong className="block truncate text-[15px]">{name}</strong>
                <span className="block truncate text-[13px] text-muted">{[b.package ? shortPackage(b.package) || b.package : null, b.departure_date ? fmtDate(b.departure_date) : null].filter(Boolean).join(" · ")}</span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <Badge tone={s.left === 0 ? "success" : "warn"}>{docName(b.abroad)} · {s.label}</Badge>
                {s.early.length ? <Badge tone="danger">Expires early</Badge> : s.left ? <span className="text-xs text-muted">{s.left} to come</span> : null}
              </span>
            </button>
            {isOpen ? (
              <div className="flex flex-col gap-3 px-4 pb-4 pt-2 text-sm md:px-5 md:pl-[72px]">
                {list.length ? (
                  <ul className="flex flex-col gap-1.5">{list.map((p) => (
                    <li key={p.id} className="flex flex-wrap justify-between gap-x-4">
                      <span className="font-medium">{p.readable ? p.name : "Picture not clear"}</span>
                      <span className={s.early.includes(p) ? "font-semibold text-danger" : "text-muted"}>{!p.readable ? "ask for a clearer one" : p.doc_type === "ic" ? "IC received" : p.expires_on ? `expires ${fmtDate(p.expires_on)}${s.early.includes(p) ? ", within 6 months of the trip" : ""}` : "expiry date not read"}</span>
                    </li>))}</ul>
                ) : <p className="text-muted">No copy in this chat yet.</p>}
                <div className="flex flex-wrap gap-2">
                  <Link href={`/inbox?c=${b.conversation_id}`} className="inline-flex h-10 items-center rounded-lg bg-brand px-4 font-semibold text-white no-underline hover:text-white">Open chat</Link>
                  {b.passports_done_at ? <Button variant="secondary" onClick={() => complete(b, false)}>Not complete yet</Button>
                    : s.left !== 0 ? <Button variant="secondary" onClick={() => complete(b, true)}>Mark as complete</Button> : null}
                </div>
              </div>
            ) : null}
          </li>
        );
      })}</ul>
    </Card>
  );
}

/** "Passport 2 of 4" (or "IC 1 of 2") in the chat's customer panel, for a coming paid trip. */
export function usePassports(conversationId: string): { name: string; label: string } | null {
  const [text, setText] = useState<{ id: string; name: string; label: string } | null>(null);
  useEffect(() => {
    let on = true;
    const sb = supabaseBrowser();
    void sb.from("crm_bookings").select("abroad, pax, departure_date, passports_done_at").eq("conversation_id", conversationId).not("abroad", "is", null).in("status", ["paid_deposit", "full_payment"]).gte("departure_date", today()).order("departure_date").limit(1).then(async ({ data }) => {
      const b = data?.[0];
      if (!b) return;
      const { data: p } = await sb.from("passports").select("id, conversation_id, doc_type, name, expires_on, readable").eq("conversation_id", conversationId);
      if (on) setText({ id: conversationId, name: docName(b.abroad), label: passportState((p ?? []) as Passport[], b).label });
    });
    return () => { on = false; };
  }, [conversationId]);
  return text?.id === conversationId ? text : null;
}
