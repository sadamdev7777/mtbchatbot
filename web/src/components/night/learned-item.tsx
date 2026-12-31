"use client";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/misc";
import type { ReviewItem } from "@/lib/review";
import { fmtDate } from "@/lib/utils";

const KIND_LABEL: Record<string, string> = { official_answer: "Answer", rule: "Rule", knowledge: "Knowledge", style: "Language style", staff: "Staff", label: "Label", question: "Question" };

/** One label per decided item: what actually happened to it. */
function outcome(s: ReviewItem): { text: string; tone: "success" | "danger" | "neutral" } | null {
  if (s.status === "pending") return null;
  if (s.payload?.dropped_reason) return { text: "Not applied: failed tests", tone: "danger" };
  if (s.status === "rolled_back") return { text: "Rolled back", tone: "neutral" };
  const review = s.payload?.review;
  if (s.status === "rejected") return { text: review === "fix" ? "The bot was right" : review === "answer" ? "Skipped" : review === "tell" ? "No need to write" : "Rejected", tone: "neutral" };
  return { text: s.auto_applied ? "Applied automatically" : review === "answer" ? "Taught" : review === "fix" ? "Fixed" : review === "tell" ? "Customer told" : "Approved", tone: "success" };
}

/** An answer for the bot: its text, and, when the trainer took it from a staff chat, where it came from and how long it holds. */
function AnswerBody({ s, draft, onChange }: { s: ReviewItem; draft: any; onChange: (d: any) => void }) {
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

/** A proposal to approve or reject, or one that was already decided. */
export function LearnedItem({ s, canDecide, onDecide }: { s: ReviewItem; canDecide: boolean; onDecide: (s: ReviewItem, d: "approve" | "reject" | "rollback", payload?: any) => void }) {
  const [draft, setDraft] = useState<any>(undefined);
  const done = outcome(s);
  return (
    <li className="flex flex-col gap-2.5 px-5 py-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">{s.kind !== "official_answer" || done ? <Badge tone="info">{KIND_LABEL[s.kind] ?? s.kind}</Badge> : null}<strong className="text-[15px]">{s.title}</strong>
        {done ? <Badge tone={done.tone}>{done.text}</Badge> : null}</div>
      {s.payload?.answer ? <AnswerBody s={s} draft={draft} onChange={setDraft} /> : null}
      {s.kind === "style" ? <ul className="list-disc pl-5">{(s.payload.additions ?? []).map((a: any) => <li key={a.rule}>{a.rule}</li>)}</ul> : null}
      {s.payload?.dropped_reason ? <p className="text-danger">Reason: {s.payload.dropped_reason}</p> : null}
      {s.evidence?.length && s.payload?.from !== "staff_chat" ? <p className="text-[13px] text-muted">{s.evidence.map((e: any, i: number) => typeof e === "string" ? <span key={i}>&ldquo;{e}&rdquo; </span> : e?.conversation_id ? <Link key={i} href={`/inbox?c=${e.conversation_id}`} className="mr-3 font-semibold">Open chat{s.evidence.length > 1 ? ` ${i + 1}` : ""}</Link> : null)}</p> : null}
      {canDecide ? (
        <div className="flex flex-wrap gap-2">
          {s.status === "pending" ? <>
            <Button onClick={() => onDecide(s, "approve", draft)}>Approve</Button>
            {s.kind === "official_answer" ? <Button variant="secondary" onClick={() => setDraft(draft ? undefined : { ...s.payload })}>{draft ? "Stop editing" : "Edit"}</Button> : null}
            <Button variant="ghost" onClick={() => onDecide(s, "reject")}>Reject</Button>
          </> : null}
          {s.auto_applied && s.status === "approved" ? <Button size="sm" variant="secondary" onClick={() => onDecide(s, "rollback")}>Roll back</Button> : null}
        </div>
      ) : null}
    </li>
  );
}
