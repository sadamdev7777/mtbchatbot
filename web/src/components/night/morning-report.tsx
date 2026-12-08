"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useMe } from "@/components/shell/me-context";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Badge, Card, CardHeader, Empty, Stat } from "@/components/ui/misc";
import { isAdmin } from "@/lib/roles";
import { supabaseBrowser } from "@/lib/supabase/client";
import { fmtDate } from "@/lib/utils";

interface Report { id: string; report_date: string; summary: any; body: string | null; status: string; phases: Record<string, any> }
interface Sug { id: string; kind: string; title: string; payload: any; evidence: any[]; status: string; auto_applied: boolean; team_id: string | null }
const KIND_LABEL: Record<string, string> = { official_answer: "Official answer", rule: "Rule", knowledge: "Knowledge", style: "Language style", staff: "Staff & leads", label: "Label", question: "Question" };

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
  const [dates, setDates] = useState<string[]>([]);
  const [date, setDate] = useState("");
  const [rep, setRep] = useState<Report | null>(null);
  const [sugs, setSugs] = useState<Sug[]>([]);
  const [edit, setEdit] = useState<Record<string, any>>({});
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");
  const [bulk, setBulk] = useState<"" | "approve" | "reject">("");
  const [confirmAll, setConfirmAll] = useState<"" | "approve" | "reject">("");

  useEffect(() => {
    sb.from("night_reports").select("report_date").order("report_date", { ascending: false }).limit(30).then(({ data }) => {
      const d = (data ?? []).map((r) => r.report_date);
      setDates(d);
      if (d.length) setDate(d[0]);
    });
  }, [sb]);
  const load = useCallback(async () => {
    if (!date) return;
    const { data } = await sb.from("night_reports").select("*").eq("report_date", date).maybeSingle();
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
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">From the night job (midnight – 6 am): all bot and staff chats · <Link href="/morning-report/night-job">see schedule</Link></p>
        <label className="flex items-center gap-2 text-sm font-semibold">Report date
          <select value={date} onChange={(e) => setDate(e.target.value)} className="h-9 rounded-lg border border-input px-2">{dates.map((d) => <option key={d} value={d}>{fmtDate(d)}</option>)}</select></label>
      </div>
      {msg ? <p role="status" className="text-sm text-success">{msg}</p> : null}
      {!rep ? <Card><Empty title="No morning report yet">The night job writes it at 6:00 am. Owners can run it now from the Night job tab.</Empty></Card> : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Chats audited" value={sm.chats_audited ?? 0} sub="all, not a sample" />
            <Stat label="Price given, no booking ask" value={sm.price_no_booking_ask ?? 0} />
            <Stat label="Unanswered questions" value={sm.unanswered_questions ?? 0} />
            <Stat label="Needs-staff leads nobody touched" value={sm.untouched_needs_staff ?? 0} tone={sm.untouched_needs_staff ? "warn" : undefined} />
          </div>
          {sm.insights?.length ? <Card className="p-5 text-sm"><h2 className="font-semibold">Deposit or no deposit: what differed</h2><ul className="mt-2 list-disc pl-5">{sm.insights.map((i: string) => <li key={i}>{i}</li>)}</ul></Card> : null}
          {learned.length || chatsRead ? (
            <Card className="flex items-center gap-3 p-4 md:p-5">
              <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#F5F3FF] text-xl">🎓</span>
              <div className="min-w-0 text-sm">
                <p className="font-semibold">{trainer} <span className="font-normal text-muted">· AI trainer</span></p>
                <p className="text-muted">{chatsRead ? `Read ${chatsRead} ${chatsRead === 1 ? "chat" : "chats"} your staff answered yesterday. ` : ""}{learned.length ? <><strong className="text-ink">{learned.length} {learned.length === 1 ? "answer is" : "answers are"} ready to review</strong> below. The bot learns one only after it is approved.</> : "Nothing new worth teaching the bot this time."}</p>
              </div>
            </Card>
          ) : null}
          <Card>
            <CardHeader title={`Waiting for your decision${waiting.length ? ` (${waiting.length})` : ""}`} description="From this night and earlier ones. Nothing here changes the bot until you approve it."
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
                    <Button size="sm" variant="secondary" onClick={() => setConfirmAll("approve")}>Approve all</Button>
                  </span>
                )
              ) : null} />
            <ul className="divide-y divide-line">
              {waiting.length === 0 ? <li className="px-5 py-6 text-center text-sm text-muted">Nothing is waiting.</li> : null}
              {waiting.map((s) => (
                <li key={s.id} className="flex flex-col gap-2 px-5 py-4 text-sm">
                  <div className="flex flex-wrap items-center gap-2"><Badge tone="info">{KIND_LABEL[s.kind] ?? s.kind}</Badge><strong>{s.title}</strong>
                    {Number(s.payload?.nights) > 1 ? <span className="text-xs text-muted">seen {s.payload.nights} nights in a row</span> : null}
                    {outcome(s) ? <Badge tone={outcome(s)!.tone}>{outcome(s)!.text}</Badge> : null}</div>
                  {s.kind === "official_answer" ? <AnswerBody s={s} draft={edit[s.id]} onChange={(d) => setEdit({ ...edit, [s.id]: d })} /> : null}
                  {s.kind === "style" ? <ul className="list-disc pl-5">{(s.payload.additions ?? []).map((a: any) => <li key={a.rule}>{a.rule}</li>)}</ul> : null}
                  {s.payload.dropped_reason ? <p className="text-danger">Reason: {s.payload.dropped_reason}</p> : null}
                  {s.evidence?.length && s.payload?.from !== "staff_chat" ? <p className="text-xs text-muted">Evidence: {s.evidence.map((e: any) => typeof e === "string" ? `"${e}"` : e.conversation_id ? <Link key={e.conversation_id} href={`/inbox?c=${e.conversation_id}`} className="mr-2">chat</Link> : JSON.stringify(e)).map((x, i) => <span key={i}>{x} </span>)}</p> : null}
                  {canDecide(s) ? (
                    <div className="flex flex-wrap gap-2">
                      {s.status === "pending" ? <>
                        <Button size="sm" variant="ghost" onClick={() => decide(s, "reject")}>Reject</Button>
                        {s.kind === "official_answer" ? <Button size="sm" variant="secondary" onClick={() => setEdit({ ...edit, [s.id]: edit[s.id] ? undefined : { ...s.payload } })}>Edit</Button> : null}
                        <Button size="sm" onClick={() => decide(s, "approve", edit[s.id])}>Approve</Button>
                      </> : null}
                      {s.auto_applied && s.status === "approved" ? <Button size="sm" variant="secondary" onClick={() => decide(s, "rollback")}>Roll back</Button> : null}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          </Card>
          {decided.length ? (
            <Card>
              <CardHeader title="Already handled in this report" />
              <ul className="divide-y divide-line">
                {decided.map((s) => (
                <li key={s.id} className="flex flex-col gap-2 px-5 py-4 text-sm">
                  <div className="flex flex-wrap items-center gap-2"><Badge tone="info">{KIND_LABEL[s.kind] ?? s.kind}</Badge><strong>{s.title}</strong>
                    {Number(s.payload?.nights) > 1 ? <span className="text-xs text-muted">seen {s.payload.nights} nights in a row</span> : null}
                    {outcome(s) ? <Badge tone={outcome(s)!.tone}>{outcome(s)!.text}</Badge> : null}</div>
                  {s.kind === "official_answer" ? <AnswerBody s={s} draft={edit[s.id]} onChange={(d) => setEdit({ ...edit, [s.id]: d })} /> : null}
                  {s.kind === "style" ? <ul className="list-disc pl-5">{(s.payload.additions ?? []).map((a: any) => <li key={a.rule}>{a.rule}</li>)}</ul> : null}
                  {s.payload.dropped_reason ? <p className="text-danger">Reason: {s.payload.dropped_reason}</p> : null}
                  {s.evidence?.length && s.payload?.from !== "staff_chat" ? <p className="text-xs text-muted">Evidence: {s.evidence.map((e: any) => typeof e === "string" ? `"${e}"` : e.conversation_id ? <Link key={e.conversation_id} href={`/inbox?c=${e.conversation_id}`} className="mr-2">chat</Link> : JSON.stringify(e)).map((x, i) => <span key={i}>{x} </span>)}</p> : null}
                  {canDecide(s) ? (
                    <div className="flex flex-wrap gap-2">
                      {s.status === "pending" ? <>
                        <Button size="sm" variant="ghost" onClick={() => decide(s, "reject")}>Reject</Button>
                        {s.kind === "official_answer" ? <Button size="sm" variant="secondary" onClick={() => setEdit({ ...edit, [s.id]: edit[s.id] ? undefined : { ...s.payload } })}>Edit</Button> : null}
                        <Button size="sm" onClick={() => decide(s, "approve", edit[s.id])}>Approve</Button>
                      </> : null}
                      {s.auto_applied && s.status === "approved" ? <Button size="sm" variant="secondary" onClick={() => decide(s, "rollback")}>Roll back</Button> : null}
                    </div>
                  ) : null}
                </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </>
      )}
      <Card>
        <CardHeader title="Questions that need your answer" description="Customers asked these and the bot had no answer. What you type becomes an official answer." />
        <ul className="divide-y divide-line">
          {questions.length === 0 ? <li className="px-5 py-6 text-center text-sm text-muted">No open questions.</li> : null}
          {questions.map((q) => (
            <li key={q.id} className="flex flex-col gap-2 px-5 py-4 text-sm">
              <label htmlFor={`aq-${q.id}`} className="font-semibold">{q.payload.question}{q.payload.times > 1 ? ` · asked ${q.payload.times} times` : ""}</label>
              <div className="flex flex-wrap gap-2">
                <Input id={`aq-${q.id}`} className="min-w-0 flex-1" placeholder="Type the official answer…" value={answers[q.id] ?? ""} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} disabled={!admin} />
                {admin ? <Button onClick={() => decide(q, "approve", { ...q.payload, answer: answers[q.id] })} disabled={!answers[q.id]?.trim()}>Make it an official answer</Button> : null}
              </div>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
