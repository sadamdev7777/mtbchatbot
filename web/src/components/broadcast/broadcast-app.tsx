"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useMe } from "@/components/shell/me-context";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { Badge, Card, Empty, Skeleton } from "@/components/ui/misc";
import { useDirectory } from "@/lib/directory";
import { callFunction } from "@/lib/functions";
import { isAdmin } from "@/lib/roles";
import { supabaseBrowser } from "@/lib/supabase/client";
import { shortPackage } from "@/lib/trip";
import { STAGES, templateBody, templateVarCount, type Template } from "@/lib/types";
import { cn, fmtDate, fmtTime, rm } from "@/lib/utils";

interface Broadcast {
  id: string; name: string; template_name: string; status: string; scheduled_at: string | null; started_at: string | null; created_at: string;
  estimated_cost: number | null; stats?: Record<string, number>;
}
type Mapping = Record<string, { source: "contact.name" | "static"; value?: string; fallback?: string }>;

/** "susulan_pertanyaan_v1" → "Susulan pertanyaan". */
const title = (n: string) => { const t = n.replace(/_v\d+$/, "").replace(/_/g, " "); return t.charAt(0).toUpperCase() + t.slice(1); };
const STATUS: Record<string, { label: string; tone: "success" | "warn" | "neutral" | "info" }> = {
  draft: { label: "Draft", tone: "neutral" }, scheduled: { label: "Scheduled", tone: "info" }, sending: { label: "Sending", tone: "warn" }, sent: { label: "Sent", tone: "success" }, cancelled: { label: "Cancelled", tone: "neutral" },
};

/** Broadcasts so far and how they did. "New broadcast" opens the form. */
export function BroadcastApp() {
  const me = useMe();
  const admin = isAdmin(me.role);
  const params = useSearchParams();
  const sb = supabaseBrowser();
  const [past, setPast] = useState<Broadcast[] | null>(null);
  const [composing, setComposing] = useState(params.get("new") === "1");
  const [msg, setMsg] = useState("");
  const load = useCallback(async () => {
    const { data } = await sb.from("broadcasts").select("*").order("created_at", { ascending: false }).limit(30);
    const list = (data ?? []) as Broadcast[];
    const { data: recs } = list.length ? await sb.from("broadcast_recipients").select("broadcast_id, status").in("broadcast_id", list.map((b) => b.id)) : { data: [] };
    for (const b of list) {
      b.stats = {};
      for (const r of recs ?? []) if (r.broadcast_id === b.id) b.stats[r.status] = (b.stats[r.status] ?? 0) + 1;
    }
    setPast(list);
  }, [sb]);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);
  async function cancel(b: Broadcast) {
    await sb.from("broadcasts").update({ status: "cancelled" }).eq("id", b.id);
    load();
  }

  if (composing) return <Composer onClose={() => setComposing(false)} onDone={(m) => { setMsg(m); setComposing(false); load(); }} />;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">Suppliers, customers who already paid and anyone who asked to stop are left out.<span className="md:hidden"> Make a new broadcast on a computer.</span></p>
        <Button size="lg" className="hidden md:inline-flex" onClick={() => { setMsg(""); setComposing(true); }}>New broadcast</Button>
      </div>
      {msg ? <p role="status" className="rounded-xl bg-success-soft px-4 py-3 text-sm font-semibold text-success">{msg}</p> : null}
      {past === null ? <Skeleton rows={4} /> : !past.length ? (
        <Card><Empty title="No broadcast yet">Send one approved message to many customers at once, for example new dates or a promotion. You see the cost before anything is sent.</Empty></Card>
      ) : (
        <ul className="flex flex-col gap-3">{past.map((b) => {
          const s = b.stats ?? {}, st = STATUS[b.status] ?? { label: b.status, tone: "neutral" as const };
          const read = (s.read ?? 0) + (s.replied ?? 0), sent = (s.sent ?? 0) + (s.delivered ?? 0) + read;
          const at = b.started_at ?? b.scheduled_at ?? b.created_at;
          const of = (n: number) => (sent ? ` (${Math.round((n / sent) * 100)}%)` : "");
          return (
            <li key={b.id}><Card className="flex flex-col gap-4 p-4 md:flex-row md:items-center md:p-5">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2"><strong className="truncate text-[15px]">{b.name}</strong><Badge tone={st.tone}>{st.label}</Badge></p>
                <p className="mt-0.5 text-[13px] text-muted">{title(b.template_name)} · {fmtDate(at)} {fmtTime(at)}{b.estimated_cost ? ` · about ${rm(Math.round(Number(b.estimated_cost) * 100) / 100)}` : ""}</p>
              </div>
              {sent || s.failed ? (
                <dl className="grid grid-cols-4 gap-2 text-sm md:gap-5">{([["Sent", sent, ""], ["Read", read, of(read)], ["Replied", s.replied ?? 0, of(s.replied ?? 0)], ["Failed", s.failed ?? 0, ""]] as const).map(([k, n, p]) => (
                  <div key={k}><dt className="text-xs text-muted">{k}</dt><dd className={cn("text-lg font-bold tabular-nums", k === "Failed" && n > 0 && "text-danger")}>{n}<span className="text-xs font-medium text-muted">{p}</span></dd></div>
                ))}</dl>
              ) : null}
              {admin && ["draft", "scheduled"].includes(b.status) ? <Button size="sm" variant="secondary" onClick={() => cancel(b)}>Cancel it</Button> : null}
            </Card></li>
          );
        })}</ul>
      )}
    </div>
  );
}

function Composer({ onClose, onDone }: { onClose: () => void; onDone: (msg: string) => void }) {
  const me = useMe();
  const admin = isAdmin(me.role);
  const dir = useDirectory();
  const params = useSearchParams();
  const sb = supabaseBrowser();
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [rates, setRates] = useState<Record<string, number>>({});
  const [destinations, setDestinations] = useState<string[]>([]);
  const [contactIds, setContactIds] = useState<string[]>([]);
  const [seg, setSeg] = useState({ stages: [] as string[], destinations: [] as string[], label_ids: [] as string[], last_chat_days: "" });
  const [count, setCount] = useState<{ recipients: number; not_opted_in_or_opted_out: number } | null>(null);
  const [name, setName] = useState("");
  const [tplName, setTplName] = useState("");
  const [mapping, setMapping] = useState<Mapping>({});
  const [handover, setHandover] = useState("");
  const [when, setWhen] = useState<"now" | "schedule">("schedule");
  const [at, setAt] = useState("");
  const [msg, setMsg] = useState("");
  const [more, setMore] = useState(false);
  const [utility, setUtility] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // The morning report template goes to the owner only, so it is not offered here.
    sb.from("templates").select("*").eq("status", "APPROVED").order("name").then(({ data }) => setTemplates(((data ?? []) as Template[]).filter((t) => !t.name.startsWith("laporan_"))));
    sb.from("companies").select("settings").single().then(({ data }) => setRates(data?.settings?.meta_rates_rm ?? {}));
    sb.from("contact_overview").select("destination").not("destination", "is", null).limit(1000).then(({ data }) =>
      setDestinations([...new Set((data ?? []).map((d) => d.destination as string))].sort()));
    if (params.get("from") === "contacts") {
      const t = setTimeout(() => { try { setContactIds(JSON.parse(sessionStorage.getItem("broadcast_contacts") ?? "[]")); } catch { /* ignore */ } }, 0);
      return () => clearTimeout(t);
    }
  }, [sb, params]);

  const segment = useMemo(() => ({
    stages: seg.stages, destinations: seg.destinations, label_ids: seg.label_ids,
    ...(seg.last_chat_days ? { last_chat_days: Number(seg.last_chat_days) } : {}), ...(contactIds.length ? { contact_ids: contactIds } : {}),
  }), [seg, contactIds]);

  useEffect(() => {
    const t = setTimeout(() => {
      sb.rpc("rpc_segment_count", { p_segment: segment }).then(({ data }) => setCount(data));
    }, 250);
    return () => clearTimeout(t);
  }, [segment, sb]);

  const tpl = templates?.find((t) => t.name === tplName);
  useEffect(() => {
    if (!tpl) return;
    const n = templateVarCount(tpl);
    const m: Mapping = {};
    for (let i = 1; i <= n; i++) m[String(i)] = i === 1 ? { source: "contact.name", fallback: "Cik" } : { source: "static", value: "" };
    setMapping(m);
  }, [tpl]);

  const preview = tpl ? templateBody(tpl).replace(/\{\{(\d+)\}\}/g, (_m, n) => {
    const v = mapping[n];
    return v?.source === "contact.name" ? "Puan Aisyah" : v?.value || `{{${n}}}`;
  }) : "";
  const buttons: string[] = tpl ? ((tpl.components.find((c: any) => c.type === "BUTTONS")?.buttons ?? []) as any[]).map((b) => b.text) : [];
  const cost = count && tpl ? count.recipients * (rates[tpl.category] ?? 0) : null;

  /** Everything filled in? Says what is missing, else null. Asked when a button is pressed. */
  function missing(now: number): string | null {
    if (!tpl) return "Choose a message.";
    if (Object.values(mapping).some((m) => m.source === "static" && !m.value?.trim())) return "Fill in the empty text in the message.";
    if (!name.trim()) return "Give the broadcast a name.";
    if (!count?.recipients) return "Nobody matches these choices.";
    if (when === "schedule" && !at) return "Choose a date and time.";
    if (when === "schedule" && new Date(at).getTime() < now) return "That time has already passed.";
    return null;
  }

  async function save(status: "draft" | "scheduled" | "sending") {
    setMsg("");
    if (!name.trim() || !tpl) return setMsg("Give the broadcast a name and choose a template.");
    if (Object.values(mapping).some((m) => m.source === "static" && !m.value?.trim())) return setMsg("Fill in every template variable.");
    if (status === "scheduled" && !at) return setMsg("Choose a date and time.");
    const { data, error } = await sb.from("broadcasts").insert({
      company_id: me.company_id, name: name.trim(), template_name: tpl.name, template_language: tpl.language, variable_mapping: mapping,
      segment, status: status === "sending" ? "scheduled" : status, scheduled_at: status === "draft" ? null : status === "sending" ? new Date().toISOString() : new Date(at).toISOString(),
      handover_agent_id: handover || null, estimated_cost: cost, created_by: me.member_id,
    }).select("id").single();
    if (error) return setMsg(error.message);
    sessionStorage.removeItem("broadcast_contacts");
    onDone(status === "draft" ? "Draft saved." : status === "sending" ? "Sending now, in batches." : `Scheduled for ${fmtDate(at)} ${fmtTime(at)}.`);
    return data;
  }

  async function sendTest() {
    setMsg("");
    if (!tpl) return setMsg("Choose a template first.");
    const { data: conv, error } = await sb.rpc("rpc_test_conversation");
    if (error) return setMsg(error.message === "set_your_phone" ? "Add your WhatsApp number in Settings › Staff & teams first." : error.message);
    const params = Object.keys(mapping).sort((a, b) => Number(a) - Number(b)).map((k) => mapping[k].source === "contact.name" ? me.display_name : mapping[k].value ?? "");
    try {
      await callFunction("wa-send", { conversation_id: conv, kind: "template", sender_type: "staff", template: { name: tpl.name, language: tpl.language, params } });
      setMsg("Test sent to your number.");
    } catch (e) { setMsg((e as Error).message); }
  }

  if (!dir) return null;
  const toggle = (arr: string[], v: string) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  const chip = (on: boolean) => cn("inline-flex h-10 items-center rounded-full px-4 text-[13px] font-semibold", on ? "bg-brand text-white" : "bg-chip text-body hover:bg-line");
  const people = `${(count?.recipients ?? 0).toLocaleString()} ${count?.recipients === 1 ? "person" : "people"}`;
  const money = cost !== null ? rm(Math.round(cost * 100) / 100) : null;
  const shown = (templates ?? []).filter((t) => utility || t.category === "MARKETING" || t.name === tplName);
  const hidden = (templates ?? []).length - shown.length;
  const go = () => { const problem = missing(Date.now()); setMsg(problem ?? ""); if (!problem) setConfirm(true); };

  return (
    <div className="flex flex-col gap-4">
      <button type="button" onClick={onClose} className="self-start text-sm font-semibold text-brand-darker">‹ All broadcasts</button>
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex flex-col gap-4">
          <Card className="flex flex-col gap-4 p-5 text-sm md:p-6">
            <div><h2 className="text-[17px] font-bold">Who gets it</h2><p className="text-muted">Choose nothing to reach every customer who is still asking.</p></div>
            {contactIds.length ? <p className="rounded-xl bg-brand-soft px-4 py-3"><strong>{contactIds.length} contacts</strong> you picked on the Contacts page. <button type="button" className="font-semibold text-brand-darker underline underline-offset-2" onClick={() => setContactIds([])}>Clear</button></p> : null}
            <div role="group" aria-label="Stage" className="flex flex-col gap-2"><p className="font-semibold">Stage</p>
              <div className="flex flex-wrap gap-2">{STAGES.map((s) => <button key={s.key} type="button" aria-pressed={seg.stages.includes(s.key)} className={chip(seg.stages.includes(s.key))} onClick={() => setSeg({ ...seg, stages: toggle(seg.stages, s.key) })}>{s.label}</button>)}</div>
              {seg.stages.some((s) => ["deposit", "full_payment"].includes(s)) ? <p className="text-warn-ink">This reaches customers who already paid.</p> : null}</div>
            {destinations.length ? <div role="group" aria-label="Destination" className="flex flex-col gap-2"><p className="font-semibold">Destination</p>
              <div className="flex flex-wrap gap-2">{destinations.map((d) => <button key={d} type="button" aria-pressed={seg.destinations.includes(d)} className={chip(seg.destinations.includes(d))} onClick={() => setSeg({ ...seg, destinations: toggle(seg.destinations, d) })}>{shortPackage(d) || d}</button>)}</div></div> : null}
            {more ? (
              <>
                <div role="group" aria-label="Labels" className="flex flex-col gap-2"><p className="font-semibold">Labels</p>
                  <div className="flex flex-wrap gap-2">{dir.labels.map((l) => <button key={l.id} type="button" aria-pressed={seg.label_ids.includes(l.id)} className={chip(seg.label_ids.includes(l.id))} onClick={() => setSeg({ ...seg, label_ids: toggle(seg.label_ids, l.id) })}>{l.name}</button>)}</div></div>
                <Field label="Chatted in the last (days)" htmlFor="b-days"><Input id="b-days" type="number" min={1} className="max-w-40" value={seg.last_chat_days} onChange={(e) => setSeg({ ...seg, last_chat_days: e.target.value })} placeholder="Any time" /></Field>
              </>
            ) : <button type="button" onClick={() => setMore(true)} className="self-start font-semibold text-brand-darker">More ways to choose</button>}
          </Card>

          <Card className="flex flex-col gap-4 p-5 text-sm md:p-6">
            <div><h2 className="text-[17px] font-bold">Message</h2><p className="text-muted">Only messages Meta has approved can be sent. <Link href="/broadcast/templates" className="font-semibold">Write a new one</Link></p></div>
            {templates === null ? <Skeleton rows={3} /> : !templates.length ? <p className="text-muted">No approved message yet.</p> : (
              <div role="radiogroup" aria-label="Message" className="grid gap-2.5 sm:grid-cols-2">{shown.map((t) => (
                <button key={t.id} type="button" role="radio" aria-checked={t.name === tplName} onClick={() => setTplName(t.name)}
                  className={cn("flex flex-col gap-1 rounded-xl border p-4 text-left", t.name === tplName ? "border-brand bg-brand-tint ring-1 ring-brand" : "border-line bg-white hover:bg-panel")}>
                  <strong>{title(t.name)}</strong><span className="line-clamp-3 whitespace-pre-line text-[13px] text-muted">{templateBody(t)}</span></button>
              ))}</div>
            )}
            {hidden > 0 ? <button type="button" onClick={() => setUtility(true)} className="self-start font-semibold text-brand-darker">Show {hidden} booking and payment messages</button> : null}
            {Object.entries(mapping).map(([k, m]) => (
              <div key={k} className="grid grid-cols-1 items-end gap-2 sm:grid-cols-[180px_1fr]">
                <Field label={`Fill in {{${k}}}`} htmlFor={`bm-${k}`}>
                  <Select id={`bm-${k}`} value={m.source} onChange={(e) => setMapping({ ...mapping, [k]: { ...m, source: e.target.value as "contact.name" | "static" } })}>
                    <option value="contact.name">Customer name</option><option value="static">Same text for all</option>
                  </Select>
                </Field>
                <Input aria-label={`Text for {{${k}}}`} value={m.source === "static" ? m.value ?? "" : m.fallback ?? ""}
                  placeholder={m.source === "static" ? "Text for everyone" : "Used when there is no name"}
                  onChange={(e) => setMapping({ ...mapping, [k]: m.source === "static" ? { ...m, value: e.target.value } : { ...m, fallback: e.target.value } })} />
              </div>
            ))}
          </Card>

          <Card className="flex flex-col gap-4 p-5 text-sm md:p-6">
            <h2 className="text-[17px] font-bold">Name and time</h2>
            <Field label="Name, only you see it" htmlFor="b-name"><Input id="b-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Yunnan April, new dates" /></Field>
            <Field label="Who answers the replies" htmlFor="b-agent">
              <Select id="b-agent" value={handover} onChange={(e) => setHandover(e.target.value)}>
                <option value="">As usual</option>{dir.agents.filter((a) => a.status === "live").map((a) => <option key={a.id} value={a.id}>{a.name} (AI){a.destination ? `, ${a.destination}` : ""}</option>)}
              </Select>
            </Field>
            <div role="group" aria-label="When" className="flex flex-wrap items-center gap-2">
              <button type="button" aria-pressed={when === "schedule"} className={chip(when === "schedule")} onClick={() => setWhen("schedule")}>Pick a time</button>
              <button type="button" aria-pressed={when === "now"} className={chip(when === "now")} onClick={() => setWhen("now")}>Right away</button>
              {when === "schedule" ? <Input aria-label="Date and time" type="datetime-local" className="w-56" value={at} onChange={(e) => setAt(e.target.value)} /> : null}
            </div>
            <p className="text-muted">Nothing goes out from 10pm to 8am or on Friday from 12:30pm to 2:30pm. It continues after that.</p>
          </Card>
        </div>

        <aside className="flex flex-col gap-4 lg:sticky lg:top-6">
          <Card className="flex flex-col gap-4 p-5">
            <div className="flex items-end justify-between gap-3">
              <div><p className="text-[13px] text-muted">Reaches</p><p className="text-3xl font-extrabold tracking-tight tabular-nums">{count ? people : "…"}</p></div>
              <div className="text-right"><p className="text-[13px] text-muted">Meta charges about</p><p className="text-xl font-bold tabular-nums">{money ?? "–"}</p></div>
            </div>
            <div className="rounded-xl bg-chat-bg p-3">
              <p className="whitespace-pre-wrap rounded-lg bg-bubble-out p-3 text-sm">{preview || <span className="text-muted">Choose a message to see it here</span>}</p>
              {buttons.map((b) => <p key={b} className="mt-1 rounded-lg bg-white py-2 text-center text-sm font-semibold text-info">{b}</p>)}
            </div>
            {msg ? <p role="status" className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn-ink">{msg}</p> : null}
            <div className="flex flex-col gap-2">
              {admin ? <Button size="lg" onClick={go}>{when === "now" ? "Review and send" : "Review and schedule"}</Button> : <p className="text-[13px] text-muted">You can save a draft. An admin sends it.</p>}
              <Button variant="secondary" onClick={sendTest}>Send a test to my phone</Button>
              <Button variant="ghost" onClick={() => save("draft")}>Save as draft</Button>
            </div>
          </Card>
        </aside>
      </div>
      {confirm ? (
        <Dialog open onClose={() => setConfirm(false)} title={when === "now" ? `Send to ${people} now?` : `Schedule for ${people}?`} footer={<>
          <Button variant="secondary" onClick={() => setConfirm(false)}>Go back</Button>
          <Button disabled={busy} onClick={async () => { setBusy(true); const ok = await save(when === "now" ? "sending" : "scheduled"); setBusy(false); if (!ok) setConfirm(false); }}>{busy ? "Saving…" : when === "now" ? "Yes, send it" : "Yes, schedule it"}</Button>
        </>}>
          <div className="flex flex-col gap-3 text-sm">
            <p>{when === "now" ? "It starts right away and cannot be taken back once sent." : `It goes out on ${at ? `${fmtDate(at)} at ${fmtTime(at)}` : ""}. You can cancel it before then.`}{money ? ` Meta charges about ${money}.` : ""}</p>
            <p className="whitespace-pre-wrap rounded-xl bg-canvas p-4">{preview}</p>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
