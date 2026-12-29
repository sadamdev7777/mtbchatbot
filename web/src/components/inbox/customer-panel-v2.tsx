"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useMe } from "@/components/shell/me-context";
import { ContactFiles } from "@/components/contacts/contact-files";
import { usePassports } from "@/components/payments/passports";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/ui/misc";
import { PhoneLink } from "@/components/ui/phone-link";
import type { Directory } from "@/lib/directory";
import { supabaseBrowser } from "@/lib/supabase/client";
import { tripInfo } from "@/lib/trip";
import { NOT_CUSTOMER, stageLabel, type Conversation, type ConversationLabel, type Stage } from "@/lib/types";
import { ago, cn, labelStyle, rm } from "@/lib/utils";
import { LinkBookingDialog } from "@/components/bookings/link-booking";
import { NotCustomerDialog } from "./not-customer";

const STEPS: { key: Stage; label: string }[] = [
  { key: "lead", label: "Lead" }, { key: "booking", label: "Booking" }, { key: "deposit", label: "Deposit" }, { key: "full_payment", label: "Paid" }, { key: "trip_done", label: "Trip done" },
];
const ASK: Partial<Record<Stage, string>> = {
  deposit: "Has the deposit been received? This counts on the dashboard and stops the sales follow-ups.",
  full_payment: "Is the trip fully paid? The sales follow-ups stay off.",
  trip_done: "Has this customer come back from the trip?",
  lost: "Mark this customer as lost? Follow-ups stop.",
};

/** New design: the customer's side panel in the order staff sell — stage, trip, summary, labels, then the rest. */
export function CustomerPanelV2({ conv, dir, labels }: { conv: Conversation; dir: Directory; labels: ConversationLabel[] }) {
  const sb = supabaseBrowser();
  const me = useMe();
  const [ask, setAsk] = useState<Stage | null>(null);
  const [adding, setAdding] = useState(false);
  const [who, setWho] = useState(false);
  const [linking, setLinking] = useState(false);
  const passports = usePassports(conv.id);
  const [err, setErr] = useState("");
  const [next, setNext] = useState<string | null>(null);
  useEffect(() => {
    let off = false;
    supabaseBrowser().from("followup_jobs").select("due_at").eq("conversation_id", conv.id).eq("status", "pending").in("kind", ["followup", "event", "aftersales"]).order("due_at").limit(1)
      .then(({ data }) => { if (!off) setNext((data?.[0]?.due_at as string | undefined) ?? null); });
    return () => { off = true; };
  }, [conv.id, conv.last_message_at, conv.stage, conv.not_customer]);

  const contact = conv.contact!;
  const agent = dir.agent(conv.agent_id), team = dir.team(conv.team_id);
  const holder = conv.holder_type === "staff" ? dir.member(conv.holder_member_id)?.display_name ?? "Staff" : conv.holder_type === "ai" ? `${agent?.name ?? "AI"} (bot)` : "Nobody";
  const trip = tripInfo(conv);
  const at = STEPS.findIndex((s) => s.key === conv.stage);
  const lost = conv.stage === "lost";

  async function run(fn: string, args: Record<string, unknown>) {
    const { error } = await sb.rpc(fn, args);
    setErr(error?.message ?? "");
  }
  const setStage = (s: Stage) => { setAsk(null); run("rpc_set_stage", { p_conv: conv.id, p_stage: s }); };
  const pick = (s: Stage) => { if (s === conv.stage) return; if (ASK[s] || at > STEPS.findIndex((x) => x.key === "booking")) setAsk(s); else setStage(s); };
  const addLabel = (id: string) => { setAdding(false); run("rpc_set_label", { p_conv: conv.id, p_label: id, p_reason: null }); };
  const shown = labels.map((cl) => ({ cl, l: dir.label(cl.label_id) })).filter((x) => x.l);
  const by = (cl: ConversationLabel) => [cl.set_by_type === "ai" ? `Set by ${dir.agent(cl.set_by_agent_id)?.name ?? "the bot"}` : cl.set_by_type === "staff" ? `Set by ${dir.member(cl.set_by_member_id)?.display_name ?? "staff"}` : "", cl.reason ?? ""].filter(Boolean).join(": ");

  return (
    <aside aria-label="Customer profile" className="flex h-full flex-col gap-5 overflow-y-auto border-l border-line bg-white p-5 text-sm">
      {who ? <NotCustomerDialog conv={conv} onClose={() => setWho(false)} /> : null}
      {linking ? <LinkBookingDialog conversationId={conv.id} name={contact.name ?? `+${contact.wa_id}`} onClose={() => setLinking(false)} /> : null}
      <div className="flex items-center gap-3">
        <Avatar name={contact.name ?? contact.wa_id} size={48} light />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-bold">{contact.name ?? `+${contact.wa_id}`}</h2>
          <PhoneLink waId={contact.wa_id} className="text-[13px] font-normal text-muted" />
        </div>
      </div>

      {conv.not_customer ? (
        <div className="rounded-xl bg-panel p-4">
          <p className="font-semibold">{NOT_CUSTOMER.find((t) => t.key === conv.not_customer)?.label}, not a customer</p>
          <button type="button" onClick={() => setWho(true)} className="mt-1 text-[13px] font-semibold text-brand-darker underline underline-offset-2">Change</button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-5 gap-1" role="group" aria-label={`Stage: ${stageLabel(conv.stage)}`}>
            {STEPS.map((s, i) => (
              <button key={s.key} type="button" aria-pressed={s.key === conv.stage} onClick={() => pick(s.key)}
                className={cn("flex min-h-11 flex-col gap-1.5 pt-2 text-center text-[11px] md:min-h-9", s.key === conv.stage ? "font-bold text-brand-darker" : "font-medium text-muted hover:text-ink")}>
                <span className={cn("h-1.5 w-full rounded-full", !lost && i <= at ? "bg-brand" : "bg-line")} />{s.label}
              </button>
            ))}
          </div>
          {lost ? <p className="text-[13px] font-semibold text-danger">Lost. Press a stage to bring this customer back.</p> : null}
          {ask ? (
            <div className="flex flex-col gap-3 rounded-xl bg-panel p-4">
              <p className="text-[13px]">{ASK[ask] ?? `Move this customer back to ${stageLabel(ask)}?`}</p>
              <div className="flex gap-2">
                <Button size="sm" onClick={() => setStage(ask)}>{ask === "deposit" ? "Yes, received" : ask === "lost" ? "Mark as lost" : "Yes"}</Button>
                <Button size="sm" variant="secondary" onClick={() => setAsk(null)}>Cancel</Button>
              </div>
            </div>
          ) : ["lead", "booking"].includes(conv.stage) ? (
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => setAsk("deposit")} className="h-10 flex-1 rounded-lg bg-brand-soft text-[13px] font-semibold text-brand-darker hover:bg-brand-tint">Mark deposit received</button>
              <button type="button" onClick={() => setAsk("lost")} className="h-10 px-2 text-[13px] font-semibold text-muted hover:text-danger">Lost</button>
            </div>
          ) : null}
        </div>
      )}

      {conv.not_customer ? null : (
        <div className="flex flex-col gap-2.5 rounded-xl bg-canvas p-4">
          <div>
            <p className="text-[15px] font-bold">{trip.name || "No trip yet"}</p>
            {trip.when || trip.chosen ? <p className="text-[13px] text-muted">{[trip.when, trip.chosen?.airline].filter(Boolean).join(" · ")}</p> : null}
          </div>
          {trip.travellers ? <Row k="Travellers" v={trip.travellers} /> : null}
          {trip.chosen ? (
            <>
              <Row k="Adult" v={trip.chosen.normal ? `${rm(trip.chosen.adult)} (normal ${rm(trip.chosen.normal)})` : rm(trip.chosen.adult)} />
              {trip.chosen.total ? <Row k="Total" v={rm(trip.chosen.total)} strong /> : null}
              <Row k="Seats left" v={String(trip.chosen.seats)} />
              <p className="text-xs text-muted">Price and seats checked {ago(trip.chosen.checkedAt)}. Check again before you send an invoice.</p>
            </>
          ) : trip.name ? <p className="text-xs text-muted">No date chosen yet.</p> : null}
          {conv.booking_ref ? <Row k="Booking" v={conv.booking_ref} /> : <button type="button" onClick={() => setLinking(true)} className="self-start text-[13px] font-semibold text-brand-darker underline underline-offset-2">Link a TravelCRM booking</button>}
          {passports ? <Row k={passports.name} v={passports.label} /> : null}
        </div>
      )}

      <div className="flex flex-col gap-1">
        <h3 className="text-[13px] font-bold">Summary</h3>
        <p className="text-[13px] leading-normal text-body">{conv.ai_summary ?? "No summary yet."}</p>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {shown.map(({ cl, l }) => (
          <span key={cl.id} title={by(cl)} className={cn("inline-flex h-7 items-center gap-1 rounded-full pl-2.5 text-xs font-semibold", l!.group === "source" ? "pr-2.5" : "pr-1", !cl.confirmed && "outline-1 outline-dashed outline-faint")} style={labelStyle(l!.colour)}>
            {l!.name}
            {!cl.confirmed ? <button type="button" className="px-1 font-bold underline" onClick={() => addLabel(l!.id)}>Confirm</button> : null}
            {l!.group !== "source" ? <button type="button" aria-label={`Remove ${l!.name}`} className="flex h-6 w-6 items-center justify-center rounded-full opacity-70 hover:opacity-100" onClick={() => run("rpc_remove_label", { p_conv: conv.id, p_label: l!.id })}>✕</button> : null}
          </span>
        ))}
        <span className="relative">
          <button type="button" onClick={() => setAdding((a) => !a)} aria-expanded={adding} className="h-7 rounded-full border border-dashed border-faint px-2.5 text-xs font-semibold text-body">+ Label</button>
          {adding ? (
            <>
              <button type="button" aria-label="Close labels" className="fixed inset-0 z-10 cursor-default" onClick={() => setAdding(false)} />
              <ul className="absolute left-0 z-20 mt-1 max-h-64 w-52 overflow-y-auto rounded-xl border border-line bg-white py-1 shadow-xl">
                {dir.labels.filter((l) => l.group !== "source" && !labels.some((x) => x.label_id === l.id)).map((l) => (
                  <li key={l.id}><button type="button" onClick={() => addLabel(l.id)} className="block w-full px-3 py-2 text-left text-sm hover:bg-panel">{l.name}</button></li>
                ))}
              </ul>
            </>
          ) : null}
        </span>
      </div>
      {err ? <p role="alert" className="text-xs text-danger">{err}</p> : null}

      <div className="flex flex-col gap-2.5 border-t border-line pt-4">
        {conv.not_customer ? null : me.role !== "staff" || conv.owner_member_id === me.member_id ? (
          <label className="flex items-center justify-between gap-3 text-[13px]"><span className="shrink-0 text-muted">Lead of</span>
            <select value={conv.owner_member_id ?? ""} onChange={(e) => { if (e.target.value) run("rpc_set_lead_owner", { p_conv: conv.id, p_member: e.target.value }); }}
              className="h-9 min-w-0 max-w-[65%] rounded-lg border border-input bg-white px-2 text-right font-semibold">
              {conv.owner_member_id ? null : <option value="">Nobody yet</option>}
              {dir.members.filter((m) => m.role !== "accounts" && (m.status === "active" || m.id === conv.owner_member_id)).map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}
            </select>
          </label>
        ) : <Row k="Lead of" v={dir.member(conv.owner_member_id)?.display_name ?? "Nobody yet"} />}
        <Row k="Answering now" v={holder} />
        <Row k="Team" v={team?.name ?? "No team"} />
        <Row k="Next follow-up" v={next ? new Date(next).toLocaleString("en-MY", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kuala_Lumpur" }) : "None"} />
        {conv.referral?.headline ? <Row k="Ad" v={conv.referral.headline} /> : null}
        {conv.not_customer ? null : <div className="flex justify-between gap-3 text-[13px]"><span className="text-muted">Type</span><button type="button" onClick={() => setWho(true)} className="font-semibold text-brand-darker underline underline-offset-2">Customer</button></div>}
      </div>
      <div className="flex flex-col gap-2 border-t border-line pt-4">
        <h3 className="text-[13px] font-bold">Files</h3>
        <ContactFiles contactId={contact.id} compact refreshKey={conv.last_inbound_at ?? ""} />
      </div>
      <Link href={`/contacts/${contact.id}`} className="text-[13px] font-semibold">Open full profile</Link>
    </aside>
  );
}

function Row({ k, v, strong = false }: { k: string; v: string; strong?: boolean }) {
  return <div className="flex justify-between gap-3 text-[13px]"><span className="shrink-0 text-muted">{k}</span><span className={cn("text-right", strong ? "text-[15px] font-bold" : "font-semibold")}>{v}</span></div>;
}
