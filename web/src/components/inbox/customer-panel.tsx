"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ContactFiles } from "@/components/contacts/contact-files";
import { usePassports } from "@/components/payments/passports";
import { Avatar } from "@/components/ui/misc";
import { PhoneLink } from "@/components/ui/phone-link";
import type { Directory } from "@/lib/directory";
import { supabaseBrowser } from "@/lib/supabase/client";
import { NotCustomerDialog } from "./not-customer";
import { NOT_CUSTOMER, STAGES, stageLabel, type Conversation, type ConversationLabel } from "@/lib/types";
import { labelStyle, cn } from "@/lib/utils";

const GROUPS = [{ key: "temperature", label: "Temperature" }, { key: "source", label: "Source" }, { key: "attention", label: "Attention" }, { key: "custom", label: "Custom" }] as const;

export function CustomerPanel({ conv, dir, labels, stageEditable }: { conv: Conversation; dir: Directory; labels: ConversationLabel[]; stageEditable: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  const [adding, setAdding] = useState(false);
  const [who, setWho] = useState(false);
  const passports = usePassports(conv.id);
  const [err, setErr] = useState("");
  const sb = supabaseBrowser();
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);

  const contact = conv.contact!;
  const agent = dir.agent(conv.agent_id);
  const kd = conv.key_details ?? {};
  const pax = kd.adults !== undefined ? `${kd.adults} adults${kd.children ? `, ${kd.children} children` : ""}` : kd.pax ? String(kd.pax) : "–";

  async function addLabel(id: string) {
    setAdding(false);
    const { error } = await sb.rpc("rpc_set_label", { p_conv: conv.id, p_label: id, p_reason: null });
    setErr(error?.message ?? "");
  }
  async function removeLabel(id: string) {
    const { error } = await sb.rpc("rpc_remove_label", { p_conv: conv.id, p_label: id });
    setErr(error?.message ?? "");
  }
  const [confirmDeposit, setConfirmDeposit] = useState(false);
  async function setStage(stage: string) {
    const { error } = await sb.rpc("rpc_set_stage", { p_conv: conv.id, p_stage: stage });
    setErr(error?.message ?? "");
  }

  return (
    <aside aria-label="Customer profile" className="flex h-full flex-col gap-4 overflow-y-auto border-l border-line bg-white p-5">
      <div className="flex flex-col items-center gap-1.5 text-center">
        <Avatar name={contact.name ?? contact.wa_id} size={56} light />
        <p className="text-base font-bold">{contact.name ?? `+${contact.wa_id}`}</p>
        <PhoneLink waId={contact.wa_id} align="center" className="text-[13px]" />
        <Link href={`/contacts/${contact.id}`} className="text-[13px] font-semibold">Open full profile</Link>
      </div>
      {who ? <NotCustomerDialog conv={conv} onClose={() => setWho(false)} /> : null}
      <div className="flex flex-col gap-2 text-[13px]">
        <div className="flex items-center justify-between">
          <span className="text-muted">Type</span>
          <button type="button" onClick={() => setWho(true)} className={cn("rounded-full border px-2.5 py-0.5 font-bold", conv.not_customer ? "border-warn-line bg-warn-soft text-warn-ink" : "border-line bg-chip text-body")}>
            {NOT_CUSTOMER.find((t) => t.key === conv.not_customer)?.label ?? "Customer"} ▾
          </button>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-muted">Stage</span>
          {stageEditable ? (
            <select aria-label="Stage" value={conv.stage} onChange={(e) => setStage(e.target.value)} className="rounded-full border border-line bg-chip px-2 py-0.5 font-bold">
              {STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          ) : <span className="rounded-full bg-chip px-2.5 py-0.5 font-bold text-body">{stageLabel(conv.stage)}</span>}
        </div>
        {stageEditable && ["lead", "booking"].includes(conv.stage) ? (
          confirmDeposit ? (
            <div className="flex flex-col gap-2 rounded-lg border border-line bg-panel p-2.5">
              <p className="text-xs text-body">Has {contact.name ?? "this customer"} paid the deposit? This counts on the dashboard and moves the agent to after-sales.</p>
              <div className="flex gap-2">
                <button type="button" onClick={() => { setConfirmDeposit(false); setStage("deposit"); }} className="inline-flex h-9 flex-1 items-center justify-center rounded-lg bg-brand px-3 text-[13px] font-semibold text-white hover:bg-brand-dark">Yes, deposit received</button>
                <button type="button" onClick={() => setConfirmDeposit(false)} className="inline-flex h-9 items-center justify-center rounded-lg border border-input bg-white px-3 text-[13px] font-semibold">Cancel</button>
              </div>
            </div>
          ) : <button type="button" onClick={() => setConfirmDeposit(true)} className="self-end text-[13px] font-semibold text-brand-darker underline-offset-2 hover:underline">Mark deposit received</button>
        ) : null}
        <Row k="Chat status" v={conv.status === "waiting_customer" ? "Waiting for customer" : conv.status === "closed" ? "Closed" : "Open"} />
        <Row k="Team" v={dir.team(conv.team_id)?.name ?? "Unassigned"} />
        <Row k="Agent" v={agent ? `${agent.name}${agent.is_general ? " (general assistant)" : agent.destination ? ` · ${agent.destination}` : ""}` : "–"} />
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-muted">Labels</span>
          <div className="relative">
            <button type="button" onClick={() => setAdding((a) => !a)} aria-expanded={adding}
              className="h-7 rounded border border-dashed border-faint bg-white px-2 text-xs font-semibold text-body">+ Label</button>
            {adding ? (
              <ul className="absolute right-0 z-10 mt-1 max-h-64 w-52 overflow-y-auto rounded-lg border border-line bg-white shadow-lg">
                {dir.labels.filter((l) => l.group !== "source" && !labels.some((x) => x.label_id === l.id)).map((l) => (
                  <li key={l.id}><button type="button" onClick={() => addLabel(l.id)} className="block w-full px-3 py-2 text-left text-sm hover:bg-panel">
                    <span className="text-xs text-muted">{GROUPS.find((g) => g.key === l.group)?.label} · </span>{l.name}</button></li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
        {labels.length === 0 ? <p className="text-xs text-muted">No labels yet.</p> : null}
        <div className="grid grid-cols-[80px_minmax(0,1fr)] items-start gap-x-2 gap-y-1.5 text-xs">
          {GROUPS.map((g) => {
            const items = labels.map((cl) => ({ cl, l: dir.label(cl.label_id)! })).filter((x) => x.l?.group === g.key);
            if (!items.length) return null;
            return (
              <div key={g.key} className="contents">
                <span className="pt-0.5 text-muted">{g.label}</span>
                <span className="flex flex-col gap-1">
                  {items.length === 0 ? <span className="text-muted">none</span> : items.map(({ cl, l }) => (
                    <span key={cl.id} className="flex flex-wrap items-center gap-1">
                      <span className={cn("rounded px-2 py-0.5 font-bold", !cl.confirmed && "outline outline-1 outline-dashed")} style={labelStyle(l.colour)}>{l.name}</span>
                      <span className="text-muted">
                        {cl.set_by_type === "ai" ? `by ${dir.agent(cl.set_by_agent_id)?.name ?? "AI"}` : cl.set_by_type === "staff" ? `by ${dir.member(cl.set_by_member_id)?.display_name ?? "staff"}` : ""}
                        {cl.reason ? ` · ${cl.reason}` : ""}{!cl.confirmed ? " · suggested" : ""}
                      </span>
                      {!cl.confirmed ? <button type="button" className="font-semibold text-brand" onClick={() => addLabel(l.id)}>Confirm</button> : null}
                      {l.group !== "source" ? <button type="button" aria-label={`Remove ${l.name}`} className="text-faint hover:text-danger" onClick={() => removeLabel(l.id)}>✕</button> : null}
                    </span>
                  ))}
                </span>
              </div>
            );
          })}
        </div>
        {err ? <p role="alert" className="text-xs text-danger">{err}</p> : null}
      </div>

      <div className="flex flex-col gap-2 border-t border-line pt-3.5 text-[13px]">
        <span className="text-xs font-semibold text-muted">AI summary · updated after each bot reply</span>
        <p className="leading-normal text-body">{conv.ai_summary ?? "No summary yet."}</p>
      </div>
      <div className="flex flex-col gap-2 border-t border-line pt-3.5 text-[13px]">
        <Row k="Destination" v={kd.destination ?? "–"} />
        <Row k="Pax" v={pax} />
        {conv.booking_ref ? <Row k="Booking" v={conv.booking_ref} /> : null}
        {passports ? <Row k={passports.name} v={passports.label} /> : null}
        {conv.referral?.headline ? <Row k="Ad" v={conv.referral.headline} /> : null}
      </div>
      <div className="flex flex-col gap-2 border-t border-line pt-3.5 text-[13px]">
        <span className="text-xs font-semibold text-muted">Files from the customer</span>
        <ContactFiles contactId={contact.id} compact refreshKey={conv.last_inbound_at ?? ""} />
      </div>
    </aside>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return <div className="flex justify-between gap-3"><span className="text-muted">{k}</span><span className="text-right font-semibold">{v}</span></div>;
}
