"use client";
import { live } from "@/lib/live";
import { useCallback, useEffect, useState } from "react";
import { ConfirmedPayments } from "./confirmed";
import { useMe } from "@/components/shell/me-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge, Card, CardHeader } from "@/components/ui/misc";
import { callFunction } from "@/lib/functions";
import { PassportList } from "@/components/payments/passports";
import { supabaseBrowser } from "@/lib/supabase/client";
import { cn, fmtDate, fmtTime, rm } from "@/lib/utils";

interface PV {
  id: string; booking_ref: string | null; invoice_id: string | null; invoice_amount: number | null; lead_guest_name: string | null; receipt_media_path: string | null;
  receipt_amount: number | null; receipt_date: string | null; receipt_reference: string | null; receipt_sender: string | null; edited_suspect: boolean;
  bank_email: { amount: number | null; date: string | null; reference: string | null; senderName: string | null; fromAddress: string; time?: string | null } | null;
  match: { checks?: Record<string, boolean>; reasons?: string[]; mismatches?: string[]; receipt_time?: string | null }; ai_opinion: string | null; reason: string | null; status: string;
  created_at: string; verified_at: string | null; conversation_id: string | null; contact: { name: string | null; wa_id: string } | null;
}

function Receipt({ path }: { path: string | null }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => { if (path) supabaseBrowser().storage.from("media").createSignedUrl(path, 3600).then(({ data }) => setUrl(data?.signedUrl ?? null)); }, [path]);
  if (!path) return <p className="text-sm text-muted">No file</p>;
  if (!url) return <p className="text-sm text-muted">Loading…</p>;
  return path.endsWith(".pdf") ? <a href={url} target="_blank" rel="noreferrer">Open receipt PDF</a> : <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="Receipt sent in chat" className="max-h-72 rounded-lg border border-line" /></a>;
}

export function PaymentsApp() {
  const me = useMe();
  const canAct = me.role === "owner" || me.role === "accounts";
  const sb = supabaseBrowser();
  const [rows, setRows] = useState<PV[]>([]);
  const [done, setDone] = useState<PV[]>([]);
  const [inbox, setInbox] = useState<{ status: string; email: string | null; last_synced_at: string | null } | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    const sel = "*, contact:contacts(name, wa_id)";
    const { data } = await sb.from("payment_verifications").select(sel).in("status", ["pending", "asked_customer"]).order("created_at");
    setRows((data ?? []) as PV[]);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const { data: d } = await sb.from("payment_verifications").select(sel).in("status", ["verified", "auto_verified", "rejected"]).gte("verified_at", new Date(Date.now() - 7 * 86400000).toISOString()).order("verified_at", { ascending: false }).limit(50);
    setDone((d ?? []) as PV[]);
    const { data: s } = await sb.rpc("rpc_bank_inbox_state");
    setInbox(s);
  }, [sb]);
  useEffect(() => {
    load();
    return live(sb, "payments", { refresh: load, listen: (ch) => ch.on("postgres_changes", { event: "*", schema: "public", table: "payment_verifications" }, load) });
  }, [load, sb]);

  async function decide(p: PV, decision: "verify" | "ask" | "reject") {
    setBusy(p.id + decision);
    setMsg("");
    try {
      await callFunction("bank-email-poller", { action: "decide", verification_id: p.id, decision, note: notes[p.id] ?? "" });
      setMsg(decision === "verify" ? (p.invoice_id ? `Verified ${p.booking_ref}. The customer got an official receipt.` : `Marked as received. Now record it in TravelCRM${p.booking_ref ? ` for ${p.booking_ref}` : ""}: the customer is thanked once TravelCRM approves it.`) : decision === "ask" ? "Asked the customer for a clearer receipt." : "Rejected; the chat is flagged for staff.");
    } catch (e) { setMsg((e as Error).message); }
    setBusy("");
    load();
  }

  const cell = (ok: boolean | undefined, v: React.ReactNode) => <td className={cn("px-3 py-2", ok === false && "bg-danger-soft font-semibold text-danger")}>{v ?? "–"}</td>;
  return (
    <div className="mx-auto flex max-w-[1760px] flex-col gap-5 p-4 md:p-8">
      <header>
        <h1 className="text-xl font-bold md:text-2xl">Payments</h1>
        <p className="mt-0.5 text-[13px] text-muted md:mt-1 md:text-sm">Deposits and full payments TravelCRM has confirmed.</p>
      </header>
      {msg ? <p role="status" className="rounded-lg bg-panel px-3 py-2 text-sm">{msg}</p> : null}
      {/* Receipts sent in a chat only show while there are some to check. */}
      {rows.length ? (
        <section className="flex flex-col gap-4">
          <div><h2 className="text-[17px] font-bold">Receipts to check ({rows.length})</h2><p className="text-[13px] text-muted">{inbox?.status === "connected" ? "These did not fully match a bank email." : "Look for the money in your bank first. A receipt alone is not proof."}</p></div>
          {rows.map((p) => {
            const c = p.match?.checks ?? {};
            const amountOk = p.receipt_amount === null || p.invoice_amount === null ? undefined : Math.abs(Number(p.receipt_amount) - Number(p.invoice_amount)) < 0.005 && (p.bank_email ? c.amount !== false : true);
            return (
              <Card key={p.id} className="grid gap-4 p-5 md:grid-cols-[220px_1fr]">
                <div className="flex flex-col gap-2"><p className="text-xs font-semibold text-muted">Receipt from chat · {rm(p.receipt_amount)}</p><Receipt path={p.receipt_media_path} /></div>
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold">{p.contact?.name ?? p.lead_guest_name} · {p.booking_ref ?? "no booking found"}</p>
                    <div className="flex gap-1">{p.edited_suspect ? <Badge tone="danger">Looks edited</Badge> : null}{p.status === "asked_customer" ? <Badge tone="warn">Asked customer</Badge> : null}{!p.bank_email ? <Badge>No bank email yet</Badge> : null}</div>
                  </div>
                  <div className="relative overflow-x-auto">
                    <table className="stack-sm w-full text-left text-sm md:min-w-[480px]">
                      <thead className="text-xs text-muted"><tr><th className="px-3 py-1" /><th className="px-3 py-1">Expected</th><th className="px-3 py-1">Receipt</th><th className="px-3 py-1">Bank email</th></tr></thead>
                      <tbody className="divide-y divide-line">
                        <tr><td className="px-3 py-2 text-muted">Amount</td><td className="px-3 py-2">{rm(p.invoice_amount)}</td>{cell(amountOk, rm(p.receipt_amount))}{cell(p.bank_email ? c.amount : undefined, p.bank_email ? rm(p.bank_email.amount) : null)}</tr>
                        <tr><td className="px-3 py-2 text-muted">Name</td><td className="px-3 py-2">{p.lead_guest_name ?? "–"}</td>{cell(undefined, p.receipt_sender)}{cell(p.bank_email?.senderName ? c.reference_or_name : undefined, p.bank_email?.senderName)}</tr>
                        <tr><td className="px-3 py-2 text-muted">Reference</td><td className="px-3 py-2">{p.booking_ref ?? "–"}</td>{cell(undefined, p.receipt_reference)}{cell(p.bank_email?.reference ? c.reference_or_name : undefined, p.bank_email?.reference)}</tr>
                        <tr><td className="px-3 py-2 text-muted">Date</td><td className="px-3 py-2">–</td>{cell(undefined, [p.receipt_date, p.match?.receipt_time].filter(Boolean).join(" ") || null)}{cell(p.bank_email ? c.date && (!p.bank_email.time || c.reference_or_name) : undefined, p.bank_email ? [p.bank_email.date, p.bank_email.time].filter(Boolean).join(" ") : null)}</tr>
                        {p.bank_email ? <tr><td className="px-3 py-2 text-muted">Sender</td><td /><td />{cell(c.trusted_sender, p.bank_email.fromAddress)}</tr> : null}
                      </tbody>
                    </table>
                  </div>
                  {p.reason ? <p className="text-sm text-warn-ink"><strong>Why it&apos;s here:</strong> {p.reason}</p> : null}
                  {p.ai_opinion ? <p className="text-sm text-body"><strong>AI opinion:</strong> {p.ai_opinion}</p> : null}
                  {canAct ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <Input aria-label="Note to the customer (optional)" placeholder="Note (optional)" className="h-10 max-w-64" value={notes[p.id] ?? ""} onChange={(e) => setNotes({ ...notes, [p.id]: e.target.value })} />
                      <Button onClick={() => decide(p, "verify")} disabled={!!busy}>{p.invoice_id ? "Verify payment" : "Money is in the bank"}</Button>
                      <Button variant="secondary" onClick={() => decide(p, "ask")} disabled={!!busy}>Ask customer</Button>
                      <Button variant="ghost" onClick={() => decide(p, "reject")} disabled={!!busy}>Reject</Button>
                    </div>
                  ) : <p className="text-xs text-muted">View only: owner or accounts verify payments.</p>}
                </div>
              </Card>
            );
          })}
        </section>
      ) : null}
      <PassportList />
      <ConfirmedPayments />
      {done.length ? (
          <Card>
            <CardHeader title="Receipts checked in the last 7 days" />
            <ul className="divide-y divide-line">
              {done.map((d) => (
                <li key={d.id} className="flex flex-wrap justify-between gap-2 px-5 py-2.5 text-sm">
                  <span>{d.contact?.name ?? d.lead_guest_name} · {d.booking_ref} · {rm(d.receipt_amount ?? d.invoice_amount)}</span>
                  <span className={d.status === "rejected" ? "text-danger" : "text-success"}>{d.status.replace("_", " ")} · {fmtDate(d.verified_at)} {fmtTime(d.verified_at)}</span>
                </li>
              ))}
            </ul>
          </Card>
      ) : null}
    </div>
  );
}
