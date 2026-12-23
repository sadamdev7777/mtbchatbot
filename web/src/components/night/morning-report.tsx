"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useMe } from "@/components/shell/me-context";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Badge, Card, CardHeader, Empty } from "@/components/ui/misc";
import { isAdmin } from "@/lib/roles";
import { supabaseBrowser } from "@/lib/supabase/client";
import { cn, fmtDate } from "@/lib/utils";

interface Report { id: string; report_date: string; summary: any; body: string | null; status: string; phases: Record<string, any> }
interface Sug { id: string; kind: string; title: string; payload: any; evidence: any[]; status: string; auto_applied: boolean; team_id: string | null }
const KIND_LABEL: Record<string, string> = { official_answer: "Official answer", rule: "Rule", knowledge: "Knowledge", style: "Language style", staff: "Staff & leads", label: "Label", question: "Question" };

interface Finding { issue: string; detail: string; conversation_id?: string; i: number }
interface Day { id: string; report_date: string; total: number; remaining: number }
/** What each kind of finding means, worst first. */
const FOUND: Record<string, { title: string; hint: string; bad?: boolean }> = {
  invented_fact: { title: "Said something it had no source for", hint: "A fact that is not in the itinerary, the prices or your answers", bad: true },
  wrong_seat_claim: { title: "Seats or dates may be wrong", hint: "It mentioned availability without checking first", bad: true },
  unanswered_question: { title: "Did not answer the customer", hint: "The question was missed or passed over", bad: true },
  failed_message: { title: "Message not delivered", hint: "WhatsApp refused it", bad: true },
  price_no_booking_ask: { title: "Gave a price but did not offer to book", hint: "A chance to close was missed" },
  style_break: { title: "Did not sound right", hint: "Tone, wording or a confusing reply" },
};
const plain = (t: string) => { const x = String(t ?? "").replace(/\*/g, "").trim(); return x.length > 260 ? `${x.slice(0, 260)}…` : x; };

/** An answer for the bot: its text, and, when the trainer took it from a staff chat, where it came from and how long it holds. */
function AnswerBody({ s, draft, onChange }: { s: Sug; draft: any; onChange: (d: any) => void }) {
  const p = draft ?? s.payload;
  const fromChat = s.payload?.from === "staff_chat";
  const ev = (s.evidence ?? [])[0] as { conversation_id?: string; customer?: string; staff_answer?: string } | undefined;
  return (
    <div className="flex flex-col gap-2">
      {draft
        ? <Textarea aria-label="Edit answer" value={draft.answer} onChange={(e) => onChange({ ...draft, answer: e.target.value })} />
        : <p className="whitespace-pre-wrap text-body">{s.payload.answer}</p>}
      {fromChat ? (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
            <span>{s.payload.agent_id ? <>Only for <strong className="text-body">{s.payload.package}</strong></> : "For every package"}</span>
            {draft ? (
              <label className="flex items-center gap-1.5">Stop using after
                <input type="date" value={draft.valid_until ?? ""} onChange={(e) => onChange({ ...draft, valid_until: e.target.value || null })} className="h-8 rounded-lg border border-input px-2 text-ink" /></label>
            ) : p.valid_until ? <Badge tone="warn">Until {fmtDate(p.valid_until)}</Badge>
              : p.temporary ? <Badge tone="warn">Time-limited: press Edit to set an end date</Badge> : null}
          </div>
          {ev?.staff_answer ? (
            <div className="rounded-lg bg-panel px-3 py-2 text-xs text-muted">
              {ev.customer ? <p><strong className="text-body">Customer:</strong> {ev.customer}</p> : null}
              <p><strong className="text-body">Staff:</strong> {ev.staff_answer}</p>
              {ev.conversation_id ? <Link href={`/inbox?c=${ev.conversation_id}`} className="mt-1 inline-block font-semibold">Open the chat</Link> : null}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

export function MorningReport() {
  const me = useMe();
  const admin = isAdmin(me.role);
  const sb = supabaseBrowser();
  const [days, setDays] = useState<Day[]>([]);
  /** Problems somebody has already looked at, by their place in the report. */
  const [seen, setSeen] = useState<Record<number, { name: string | null; reviewed_at: string }>>({});
  const [allDays, setAllDays] = useState(false);
  const [askOlder, setAskOlder] = useState(false);
  const [saving, setSaving] = useState(false);
  const [date, setDate] = useState("");
  const [rep, setRep] = useState<Report | null>(null);
  const [sugs, setSugs] = useState<Sug[]>([]);
  const [edit, setEdit] = useState<Record<string, any>>({});
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");
  const [bulk, setBulk] = useState<"" | "approve" | "reject">("");
  const [confirmAll, setConfirmAll] = useState<"" | "approve" | "reject">("");

  const loadDays = useCallback(async () => {
    const { data } = await sb.rpc("rpc_report_days", { p_limit: 60 });
    const d = (data ?? []) as Day[];
    setDays(d);
    return d;
  }, [sb]);
  useEffect(() => {
    // Coming back from a chat opens the same report again, not the newest one.
    loadDays().then((d) => {
      const asked = new URLSearchParams(window.location.search).get("d");
      setDate(d.find((x) => x.report_date === asked)?.report_date ?? d[0]?.report_date ?? "");
    });
  }, [loadDays]);
  function open(d: string) {
    setDate(d);
    setMsg("");
    window.history.replaceState(null, "", `?d=${d}`);
  }
  const load = useCallback(async () => {
    if (!date) return;
    const { data } = await sb.from("night_reports").select("*").eq("report_date", date).maybeSingle();
    const { data: done } = data ? await sb.rpc("rpc_report_reviewed", { p_report: data.id }) : { data: [] };
    setSeen(Object.fromEntries(((done ?? []) as { i: number; name: string | null; reviewed_at: string }[]).map((x) => [x.i, x])));
    setRep(data as Report | null);
    // Everything still waiting (from any night) plus what was decided or applied in this report.
    const { data: s } = await sb.from("suggestions").select("*").or(data ? `night_report_id.eq.${data.id},status.eq.pending` : "status.eq.pending").order("created_at", { ascending: false });
    setSugs((s ?? []) as Sug[]);
  }, [sb, date]);
  useEffect(() => { load(); }, [load]);

  async function decide(s: Sug, decision: "approve" | "reject" | "rollback", payload?: any) {
    const { error } = await sb.rpc("rpc_decide_suggestion", { p_id: s.id, p_decision: decision, p_payload: payload ?? null });
    setMsg(error ? (error.message === "answer_required" ? "Type the official answer first." : error.message) : decision === "approve" ? "Approved and applied." : decision === "rollback" ? "Rolled back." : "Rejected.");
    setEdit((e) => ({ ...e, [s.id]: undefined }));
    load();
  }

  /** Remember that these problems were looked at (or not). Without positions: every problem in those reports. */
  async function review(reports: string[], items: number[] | null, done = true) {
    setSaving(true);
    const { error } = await sb.rpc("rpc_report_review", { p_reports: reports, p_items: items, p_done: done });
    setMsg(error ? "That was not saved. Try again." : "");
    setAskOlder(false);
    await Promise.all([load(), loadDays()]);
    setSaving(false);
    window.dispatchEvent(new Event("report-reviewed"));
  }

  /** One label per suggestion: what actually happened to it. */
  function outcome(s: Sug): { text: string; tone: "success" | "danger" | "neutral" } | null {
    if (s.status === "pending") return null;
    if (s.payload?.dropped_reason) return { text: "Not applied: failed tests", tone: "danger" };
    if (s.status === "rolled_back") return { text: "Rolled back", tone: "neutral" };
    if (s.status === "rejected") return { text: "Rejected", tone: "neutral" };
    return { text: s.auto_applied ? "Applied automatically" : "Approved", tone: "success" };
  }

  /** Reject or approve every waiting suggestion that needs no typing (answers are approved one by one). */
  async function decideAll(decision: "approve" | "reject") {
    const list = waiting.filter((s) => decision === "reject" || s.kind !== "official_answer");
    setBulk(decision);
    let failed = 0;
    for (const s of list) {
      const { error } = await sb.rpc("rpc_decide_suggestion", { p_id: s.id, p_decision: decision, p_payload: null });
      if (error) failed++;
    }
    setBulk("");
    setConfirmAll("");
    setMsg(`${list.length - failed} ${decision === "approve" ? "approved" : "rejected"}${failed ? `, ${failed} could not be changed` : ""}.`);
    load();
  }

  const sm = rep?.summary ?? {};
  // Team leads decide for their own team: staff findings and the answers picked up from their team's chats.
  const canDecide = (s: Sug) => admin || (me.role === "team_lead" && (s.kind === "staff" || s.kind === "official_answer"));
  const learned = sugs.filter((s) => s.status === "pending" && s.payload?.from === "staff_chat");
  const trainer = (rep?.phases as any)?.proposals?.trainer ?? learned[0]?.payload?.trainer ?? "Cikgu Zara";
  const chatsRead = Number((rep?.phases as any)?.proposals?.staff_chats_read ?? 0);
  const questions = sugs.filter((s) => s.kind === "question" && s.status === "pending");
  const waiting = sugs.filter((s) => s.kind !== "question" && s.status === "pending");
  const decided = sugs.filter((s) => s.kind !== "question" && s.status !== "pending");
  const item = (s: Sug) => (
    <li key={s.id} className="flex flex-col gap-2.5 px-5 py-4 text-sm">
      <div className="flex flex-wrap items-center gap-2"><Badge tone="info">{KIND_LABEL[s.kind] ?? s.kind}</Badge><strong className="text-[15px]">{s.title}</strong>
        {Number(s.payload?.nights) > 1 ? <span className="text-xs text-muted">seen {s.payload.nights} nights in a row</span> : null}
        {outcome(s) ? <Badge tone={outcome(s)!.tone}>{outcome(s)!.text}</Badge> : null}</div>
      {s.kind === "official_answer" ? <AnswerBody s={s} draft={edit[s.id]} onChange={(d) => setEdit({ ...edit, [s.id]: d })} /> : null}
      {s.kind === "style" ? <ul className="list-disc pl-5">{(s.payload.additions ?? []).map((a: any) => <li key={a.rule}>{a.rule}</li>)}</ul> : null}
      {s.payload.dropped_reason ? <p className="text-danger">Reason: {s.payload.dropped_reason}</p> : null}
      {s.evidence?.length && s.payload?.from !== "staff_chat" ? <p className="text-[13px] text-muted">{s.evidence.map((e: any, i: number) => typeof e === "string" ? <span key={i}>&ldquo;{e}&rdquo; </span> : e.conversation_id ? <Link key={i} href={`/inbox?c=${e.conversation_id}`} className="mr-3 font-semibold">Open chat{s.evidence.length > 1 ? ` ${i + 1}` : ""}</Link> : null)}</p> : null}
      {canDecide(s) ? (
        <div className="flex flex-wrap gap-2">
          {s.status === "pending" ? <>
            <Button onClick={() => decide(s, "approve", edit[s.id])}>Approve</Button>
            {s.kind === "official_answer" ? <Button variant="secondary" onClick={() => setEdit({ ...edit, [s.id]: edit[s.id] ? undefined : { ...s.payload } })}>{edit[s.id] ? "Stop editing" : "Edit"}</Button> : null}
            <Button variant="ghost" onClick={() => decide(s, "reject")}>Reject</Button>
          </> : null}
          {s.auto_applied && s.status === "approved" ? <Button size="sm" variant="secondary" onClick={() => decide(s, "rollback")}>Roll back</Button> : null}
        </div>
      ) : null}
    </li>
  );
  // What the night job saw in the chats, worst kind first, each with a link to the chat.
  const findings = (((rep?.phases as any)?.audit?.findings ?? []) as Finding[]).map((x, i) => ({ ...x, i })).filter((x) => FOUND[x.issue]);
  const left = findings.filter((x) => !seen[x.i]);
  const found = Object.keys(FOUND).map((k) => ({ k, list: findings.filter((x) => x.issue === k) })).filter((x) => x.list.length);
  const at = days.findIndex((d) => d.report_date === date);
  const unread = days.filter((d) => d.remaining > 0);
  const older = days.filter((d, i) => i > at && d.remaining > 0);
  const next = unread.find((d) => d.report_date < date) ?? unread.find((d) => d.report_date !== date);
  const todo = waiting.length + questions.length;
  const audited = Number(sm.chats_audited ?? 0);
  const n = (c: number, one: string, many: string) => `${c} ${c === 1 ? one : many}`;
  return (
    <div className="flex flex-col gap-4 md:gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-xl bg-white p-1">
          <button type="button" aria-label="Earlier report" disabled={at < 0 || at >= days.length - 1} onClick={() => open(days[at + 1].report_date)} className="flex h-10 w-10 items-center justify-center rounded-lg text-lg hover:bg-chip disabled:opacity-30">‹</button>
          <select aria-label="Report date" value={date} onChange={(e) => open(e.target.value)} className="h-10 rounded-lg bg-transparent px-2 text-[15px] font-bold">{days.map((d) => <option key={d.report_date} value={d.report_date}>{fmtDate(d.report_date)}{d.remaining ? ` (${d.remaining} not reviewed)` : d.total ? " ✓" : ""}</option>)}</select>
          <button type="button" aria-label="Later report" disabled={at <= 0} onClick={() => open(days[at - 1].report_date)} className="flex h-10 w-10 items-center justify-center rounded-lg text-lg hover:bg-chip disabled:opacity-30">›</button>
        </div>
      </div>
      {unread.length ? (
        <section aria-label="Reports not reviewed yet" className="ui-card rounded-2xl border border-line bg-white px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <h2 className="text-[15px] font-bold">{n(unread.length, "report is", "reports are")} not fully reviewed</h2>
            {older.length ? (askOlder ? (
              <span className="flex flex-wrap items-center gap-2 text-sm">Mark {n(older.length, "older report", "older reports")} as reviewed?
                <Button size="sm" variant="ghost" disabled={saving} onClick={() => setAskOlder(false)}>Cancel</Button>
                <Button size="sm" disabled={saving} onClick={() => review(older.map((d) => d.id), null)}>{saving ? "Saving…" : "Yes"}</Button></span>
            ) : <Button size="sm" variant="ghost" className="-ml-2.5 md:ml-0" onClick={() => setAskOlder(true)}>Mark older ones as reviewed</Button>) : null}
          </div>
          {/* A phone swipes through one row; a computer wraps, with the older ones behind a button. */}
          <div className="-mx-5 mt-3 flex gap-2 overflow-x-auto px-5 [scrollbar-width:none] md:mx-0 md:flex-wrap md:px-0">
            {unread.map((d, i) => (
              <button key={d.id} type="button" aria-current={d.report_date === date || undefined} aria-label={`${fmtDate(d.report_date)}, ${d.remaining} not reviewed`} onClick={() => open(d.report_date)}
                className={cn("min-h-[40px] shrink-0 items-center gap-2 rounded-full px-3.5 text-[13px] font-semibold", i >= 6 && !allDays ? "flex md:hidden" : "flex", d.report_date === date ? "bg-sidebar text-white" : "bg-chip text-body hover:bg-line")}>
                {fmtDate(d.report_date).replace(/ \d{4}$/, "")}<span className={cn("rounded-full px-1.5 text-xs font-bold tabular-nums", d.report_date === date ? "bg-white/20" : "bg-white text-ink")}>{d.remaining}</span></button>
            ))}
            {unread.length > 6 ? <button type="button" onClick={() => setAllDays(!allDays)} className="hidden min-h-10 px-2 text-[13px] font-semibold text-brand-darker md:block">{allDays ? "Show fewer" : `Show all ${unread.length}`}</button> : null}
          </div>
        </section>
      ) : null}
      {msg ? <p role="status" className="rounded-xl bg-success-soft px-4 py-3 text-sm font-semibold text-success">{msg}</p> : null}
      {!rep ? <Card><Empty title="No morning report yet">It is written every day at 6am, after all of yesterday&apos;s chats are read.</Empty></Card> : (
        <>
          <section className="rounded-3xl bg-sidebar p-6 text-white md:p-9">
            <p className="text-2xl font-bold leading-snug tracking-tight md:text-[32px] md:leading-tight">{todo ? `${n(todo, "thing needs", "things need")} your answer today.` : left.length ? `${n(left.length, "problem", "problems")} still to review.` : findings.length ? "All reviewed." : "Nothing needs you today."}</p>
            <p className="mt-2 max-w-2xl text-[15px] text-sidebar-text">{audited ? `The bot's ${n(audited, "chat", "chats")} from that day ${audited === 1 ? "was" : "were"} read in full. ` : "The bot had no chats to read that day. "}{findings.length ? `${n(findings.length, "problem was", "problems were")} found${left.length ? "" : ", and all were reviewed"}.` : "No problem was found."}</p>
            <dl className="mt-6 flex flex-wrap gap-x-10 gap-y-4">{([["Customers chatted", sm.chats ?? 0], ["Bot chats read", audited], ["Staff chats read", chatsRead], ["Left waiting over 12 hours", sm.untouched_needs_staff ?? 0]] as const).map(([k, v]) => (
              <div key={k}><dd className={cn("text-3xl font-bold tabular-nums tracking-tight", k.startsWith("Left") && Number(v) > 0 && "text-[#FFB547]")}>{v}</dd><dt className="text-[13px] text-sidebar-muted">{k}</dt></div>
            ))}</dl>
          </section>

          {waiting.length ? (
            <Card>
              <CardHeader title={`Approve or reject (${waiting.length})`} description={learned.length ? `${n(learned.length, "answer", "answers")} ${trainer} picked up from your staff's chats. The bot learns one only after you approve it.` : "The bot changes only after you approve."}
                action={admin && waiting.length > 1 ? (
                  confirmAll ? (
                    <span className="flex flex-wrap items-center gap-2 text-sm">
                      <span>{confirmAll === "reject" ? `Reject all ${waiting.length}?` : `Approve all ${waiting.filter((s) => s.kind !== "official_answer").length}?`}</span>
                      <Button size="sm" variant="ghost" disabled={bulk !== ""} onClick={() => setConfirmAll("")}>Cancel</Button>
                      <Button size="sm" disabled={bulk !== ""} onClick={() => decideAll(confirmAll)}>{bulk ? "Working…" : "Yes"}</Button>
                    </span>
                  ) : (
                    <span className="flex gap-2">
                      <Button size="sm" variant="ghost" onClick={() => setConfirmAll("reject")}>Reject all</Button>
                      {waiting.some((s) => s.kind !== "official_answer") ? <Button size="sm" variant="secondary" onClick={() => setConfirmAll("approve")}>Approve all</Button> : null}
                    </span>
                  )
                ) : null} />
              <ul className="divide-y divide-line">{waiting.map(item)}</ul>
            </Card>
          ) : null}

          {questions.length ? (
            <Card>
              <CardHeader title={`Questions the bot could not answer (${questions.length})`} description="What you type becomes the bot's answer from now on." />
              <ul className="divide-y divide-line">
                {questions.map((q) => (
                  <li key={q.id} className="flex flex-col gap-2.5 px-5 py-4 text-sm">
                    <label htmlFor={`aq-${q.id}`} className="text-[15px] font-semibold">{q.payload.question}{q.payload.times > 1 ? <span className="font-normal text-muted"> asked {q.payload.times} times</span> : null}</label>
                    <div className="flex flex-wrap gap-2">
                      <Input id={`aq-${q.id}`} className="min-w-60 flex-1" placeholder="Type the answer" value={answers[q.id] ?? ""} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} disabled={!admin} />
                      {admin ? <Button onClick={() => decide(q, "approve", { ...q.payload, answer: answers[q.id] })} disabled={!answers[q.id]?.trim()}>Teach the bot</Button> : null}
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          {found.length ? (
            <Card>
              <CardHeader title={`Problems found in the bot's chats (${findings.length})`} description={left.length ? `${left.length} not reviewed yet. Open the chat, correct the bot there with Teach this bot if it was wrong, then tick it here.` : "All reviewed."}
                action={left.length ? <Button size="sm" variant="secondary" disabled={saving} onClick={() => review([rep.id], null)}>Mark all as reviewed</Button>
                  : next ? <Button size="sm" onClick={() => open(next.report_date)}>Next: {fmtDate(next.report_date).replace(/ \d{4}$/, "")}</Button> : null} />
              <div className="flex flex-col divide-y divide-line">{found.map(({ k, list }) => { const todoHere = list.filter((x) => !seen[x.i]).length; return (
                <details key={`${rep.id}-${k}`} className="group" open={found.length === 1 || k === (found.find((g) => g.list.some((x) => !seen[x.i])) ?? found[0]).k || undefined}>
                  <summary className="flex cursor-pointer list-none items-center gap-3 px-5 py-3.5 text-sm hover:bg-panel [&::-webkit-details-marker]:hidden">
                    <span className={cn("flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full px-2 text-[13px] font-bold", !todoHere ? "bg-success-soft text-success" : FOUND[k].bad ? "bg-danger-soft text-danger" : "bg-chip text-body")}>{todoHere || <span aria-label="All reviewed">✓</span>}</span>
                    <span className="min-w-0 flex-1"><strong>{FOUND[k].title}</strong><span className="block text-[13px] text-muted">{todoHere === list.length ? FOUND[k].hint : todoHere ? `${list.length - todoHere} of ${list.length} reviewed` : "All reviewed"}</span></span>
                    <span className="shrink-0 text-[13px] font-semibold text-brand-darker group-open:hidden">Show</span><span className="hidden shrink-0 text-[13px] font-semibold text-brand-darker group-open:inline">Hide</span>
                  </summary>
                  <ul className="flex flex-col gap-2 px-5 pb-4">{list.map((x) => (
                    <li key={x.i} className={cn("flex items-start gap-3 rounded-xl px-4 py-3 text-[13px]", seen[x.i] ? "bg-white ring-1 ring-line" : "bg-canvas")}>
                      <label className="-m-3 shrink-0 cursor-pointer p-3"><input type="checkbox" aria-label="Reviewed" checked={!!seen[x.i]} disabled={saving} onChange={(e) => review([rep.id], [x.i], e.target.checked)} className="mt-0.5 block h-[22px] w-[22px] accent-[#0E7C66]" /></label>
                      <span className="min-w-0 flex-1 whitespace-pre-line break-words"><span className={seen[x.i] ? "text-muted" : "text-body"}>{k === "failed_message" ? `WhatsApp did not deliver a message (code ${x.detail}).` : plain(x.detail)}</span>
                        {seen[x.i] ? <span className="mt-1 block text-xs text-muted">Reviewed{seen[x.i].name ? ` by ${seen[x.i].name}` : ""}, {fmtDate(seen[x.i].reviewed_at)}</span> : null}</span>
                      {x.conversation_id ? <Link href={`/inbox?c=${x.conversation_id}`} className="shrink-0 font-semibold">Open chat</Link> : null}
                    </li>
                  ))}</ul>
                </details>
              ); })}</div>
            </Card>
          ) : null}

          {sm.insights?.length && !/^Not enough/.test(String(sm.insights[0])) ? <Card className="p-5 text-sm"><h2 className="text-[17px] font-bold">What customers who paid had in common</h2><ul className="mt-2 list-disc pl-5">{sm.insights.map((i: string) => <li key={i}>{i}</li>)}</ul></Card> : null}

          {decided.length ? (
            <Card>
              <details className="group">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden"><span className="text-[15px] font-semibold">Already decided ({decided.length})</span><span className="text-[13px] font-semibold text-brand-darker group-open:hidden">Show</span><span className="hidden text-[13px] font-semibold text-brand-darker group-open:inline">Hide</span></summary>
                <ul className="divide-y divide-line border-t border-line">{decided.map(item)}</ul>
              </details>
            </Card>
          ) : null}
        </>
      )}
    </div>
  );
}
