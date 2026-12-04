"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { callFunction } from "@/lib/functions";
import { type LessonDraft, SITUATIONS, type Situation } from "@/lib/lessons";
import { cn } from "@/lib/utils";

/** The form that teaches an agent one reply or one rule. Used on the Train tab and from a message in the Inbox. */
export function TeachForm({ agentId, agentName, initial, messageId, canSave, onSaved, onCancel }: {
  agentId: string; agentName: string; initial?: Partial<LessonDraft>; messageId?: string; canSave: boolean; onSaved: () => void; onCancel?: () => void;
}) {
  const [d, setD] = useState<LessonDraft>({ kind: initial?.kind ?? "example", situation: initial?.situation ?? "other", customer_text: initial?.customer_text ?? "", reply_text: initial?.reply_text ?? "" });
  const [busy, setBusy] = useState<"" | "try" | "save">("");
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [preview, setPreview] = useState<string[] | null>(null);

  const missing = d.kind === "example" && !d.customer_text.trim() ? "Write what the customer says first." : !d.reply_text.trim() ? (d.kind === "rule" ? "Write the rule first." : "Write the reply first.") : "";

  async function tryIt() {
    if (missing) return setErr(missing);
    setBusy("try"); setErr(""); setNote(""); setPreview(null);
    try {
      // A rule is tried on a plain price question; an example is tried on the customer's own words.
      const question = d.kind === "example" ? d.customer_text.trim() : "Berapa harga untuk 2 orang bulan Mac 2027?";
      const r = await callFunction<{ replies: string[] }>("ai-orchestrator", { action: "sandbox", agent_id: agentId, fixture: true, lesson_override: d, messages: [{ role: "customer", text: question }] });
      setPreview([question, ...r.replies]);
    } catch (e) { setErr((e as Error).message); }
    setBusy("");
  }

  async function save() {
    if (missing) return setErr(missing);
    setBusy("save"); setErr(""); setNote("");
    try {
      const r = await callFunction<{ saved: boolean; reason?: string }>("ai-orchestrator", { action: "save_lesson", agent_id: agentId, lesson: d, message_id: messageId });
      if (!r.saved) setErr(`Not saved: ${r.reason}`);
      else { setNote(`${agentName} will use this from the next reply.`); setD({ ...d, customer_text: "", reply_text: "" }); setPreview(null); onSaved(); }
    } catch (e) { setErr((e as Error).message); }
    setBusy("");
  }

  return (
    <div className="flex flex-col gap-3">
      <div role="radiogroup" aria-label="What to teach" className="flex gap-1.5">
        {([["example", "A reply"], ["rule", "A rule"]] as const).map(([k, label]) => (
          <button key={k} type="button" role="radio" aria-checked={d.kind === k} onClick={() => { setD({ ...d, kind: k }); setErr(""); }}
            className={cn("h-9 rounded-full border px-3.5 text-[13px]", d.kind === k ? "border-brand bg-brand-soft font-semibold text-brand-darker" : "border-input bg-white font-medium text-body")}>{label}</button>
        ))}
      </div>
      {d.kind === "example" ? (
        <Field label="When the customer says" htmlFor="tf-q">
          <Input id="tf-q" value={d.customer_text} placeholder="Boleh bayar ansuran tak?" onChange={(e) => { setD({ ...d, customer_text: e.target.value }); setErr(""); }} />
        </Field>
      ) : null}
      <Field label={d.kind === "example" ? "Reply like this" : "Rule"} htmlFor="tf-a" hint={d.kind === "example" ? `${agentName} adapts this to the customer and to live dates and prices; it does not copy it word for word.` : "One short sentence, for example: Always mention the deposit when giving a total."}>
        <Textarea id="tf-a" rows={d.kind === "example" ? 4 : 2} value={d.reply_text} placeholder={d.kind === "example" ? "Boleh tuan. Deposit RM300 seorang dulu…" : "Always…"} onChange={(e) => { setD({ ...d, reply_text: e.target.value }); setErr(""); }} />
      </Field>
      <Field label="Situation" htmlFor="tf-s">
        <Select id="tf-s" value={d.situation} onChange={(e) => setD({ ...d, situation: e.target.value as Situation })}>{SITUATIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
      </Field>
      {err ? <p role="alert" className="text-sm text-danger">{err}</p> : null}
      {note ? <p role="status" className="text-sm text-success">{note}</p> : null}
      <div className="flex flex-wrap gap-2">
        {onCancel ? <Button variant="ghost" onClick={onCancel}>Cancel</Button> : null}
        <Button variant="secondary" onClick={tryIt} disabled={busy !== ""}>{busy === "try" ? "Trying…" : "Try it"}</Button>
        {canSave ? <Button onClick={save} disabled={busy !== ""}>{busy === "save" ? "Checking…" : "Save"}</Button> : null}
      </div>
      {preview ? (
        <div className="flex flex-col gap-2 rounded-lg bg-panel p-3" aria-live="polite">
          <p className="text-xs font-semibold text-muted">How {agentName} would answer with this lesson</p>
          {preview.map((t, i) => <p key={i} className={cn("max-w-[90%] whitespace-pre-wrap rounded-lg px-3 py-2 text-sm", i === 0 ? "self-start bg-white" : "self-end bg-bubble-out")}>{t}</p>)}
        </div>
      ) : null}
    </div>
  );
}
