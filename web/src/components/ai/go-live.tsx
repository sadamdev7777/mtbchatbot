"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useMe } from "@/components/shell/me-context";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/misc";
import { callFunction } from "@/lib/functions";
import { reviewState, type ReviewRow } from "@/lib/itinerary-review";
import { supabaseBrowser } from "@/lib/supabase/client";
import { ago, cn } from "@/lib/utils";

interface Run { id: string; passed: boolean; created_at: string; batch_id: string; transcript: { role: string; text: string }[]; details: { failures?: string[]; first_try?: string[] } | null; scenario: { name: string } | null }
const NEED = 25;
const MODES = [
  ["follow_schedule", "Answers when the office is closed", "In office hours the lead's staff member is alerted and replies, with a draft ready."],
  ["auto", "Answers customers by itself, day and night", "Hands the chat to staff when it is not sure."],
  ["assist", "Writes drafts, staff press Send", "Customers only get what staff approve, so they wait for staff."],
] as const;

/** The last step for an agent in training: what is ready, the test, and the owner's approval. */
export function GoLive({ agent, onLive }: { agent: { id: string; name: string; travelboost_product_ids: string[]; destination: string | null }; onLive: () => void }) {
  const me = useMe();
  const sb = supabaseBrowser();
  const [review, setReview] = useState<ReviewRow | null | undefined>(undefined);
  const [runs, setRuns] = useState<Run[]>([]);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState<"" | "writing" | "testing" | "approving">("");
  const [mode, setMode] = useState<"assist" | "auto" | "follow_schedule">("follow_schedule");
  const [msg, setMsg] = useState("");
  const [now, setNow] = useState(0);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const loadBatch = useCallback(async (batch?: string): Promise<Run[]> => {
    let id = batch;
    if (!id) {
      const { data } = await sb.from("test_runs").select("batch_id").eq("agent_id", agent.id).eq("context", "go_live").order("created_at", { ascending: false }).limit(1).maybeSingle();
      id = data?.batch_id;
    }
    if (!id) return [];
    const { data } = await sb.from("test_runs").select("id, passed, created_at, batch_id, transcript, details, scenario:test_scenarios(name)").eq("batch_id", id);
    const list = (data ?? []) as unknown as Run[];
    if (alive.current) { setRuns(list); setNow(Date.now()); }
    return list;
  }, [sb, agent.id]);
  useEffect(() => {
    sb.rpc("rpc_itinerary_review").then(({ data }) => setReview(((data ?? []) as ReviewRow[]).find((r) => r.agent_id === agent.id) ?? null));
    const t = setTimeout(() => loadBatch(), 0);
    return () => clearTimeout(t);
  }, [sb, agent.id, loadBatch]);

  async function test() {
    setMsg("");
    try {
      const { count } = await sb.from("test_scenarios").select("id", { count: "exact", head: true }).eq("agent_id", agent.id).eq("is_seed", false).eq("enabled", true);
      if ((count ?? 0) < 10) { setBusy("writing"); await callFunction("itinerary-extract", { action: "generate_scenarios", agent_id: agent.id }); }
      setBusy("testing");
      const r = await callFunction<{ batch_id: string; total: number }>("ai-orchestrator", { action: "run_scenarios", agent_id: agent.id, context: "go_live", background: true });
      setTotal(r.total);
      setRuns([]);
      let quiet = 0, seen = 0;
      while (alive.current && seen < r.total && quiet < 30) {
        await new Promise((ok) => setTimeout(ok, 4000));
        const list = await loadBatch(r.batch_id);
        quiet = list.length === seen ? quiet + 1 : 0;
        seen = list.length;
      }
      if (alive.current && seen < r.total) setMsg("The test stopped before the end. Run it again.");
    } catch (e) { setMsg((e as Error).message); }
    if (alive.current) setBusy("");
  }
  async function approve() {
    setBusy("approving");
    const { error } = await sb.rpc("rpc_approve_agent", { p_agent: agent.id, p_mode: mode });
    setBusy("");
    if (error) return setMsg(error.message.startsWith("needs_25") ? "Every test must pass first." : error.message === "only_owner_approves_go_live" ? "Only the owner can approve." : error.message);
    onLive();
  }

  const passed = runs.filter((r) => r.passed).length;
  const failed = runs.filter((r) => !r.passed);
  const allPass = !busy && runs.length >= NEED && !failed.length;
  const itin = review === undefined ? null : reviewState(review ?? undefined);
  const Step = ({ ok, title, children }: { ok: boolean; title: string; children: React.ReactNode }) => (
    <li className="flex gap-3">
      <span aria-label={ok ? "Done" : "Not done"} className={cn("mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[13px] font-bold", ok ? "bg-success-soft text-success" : "bg-chip text-muted")}>{ok ? "✓" : ""}</span>
      <div className="min-w-0 flex-1"><p className="font-semibold">{title}</p><div className="text-sm text-muted">{children}</div></div>
    </li>
  );
  return (
    <Card className="p-5 md:p-6">
      <h2 className="text-[17px] font-bold">Put {agent.name} on duty</h2>
      <ol className="mt-4 flex flex-col gap-5">
        {Step({ ok: agent.travelboost_product_ids.length > 0, title: "Package linked", children: agent.travelboost_product_ids.length ? agent.destination : <Link href={`/ai/new?agent=${agent.id}&step=0`} className="font-semibold">Choose the package</Link> })}
        {Step({ ok: itin === "done", title: "Itinerary checked by staff", children: itin === "done" ? "Every question is answered." : itin === null ? "Checking…"
          : <>{review?.questions ? `${review.answered} of ${review.questions} questions answered. ` : ""}<Link href={review?.next_itinerary_id ? `/ai/itinerary/${review.next_itinerary_id}` : `/ai/itinerary/new?agent=${agent.id}`} className="font-semibold">Finish it</Link></> })}
        {Step({ ok: allPass, title: "Pass the test", children: <>
          <p>{agent.name} answers about 30 made-up customers. Nothing is sent to anyone. It takes a few minutes.</p>
          {busy === "writing" ? <p role="status" className="mt-2 font-semibold text-ink">Writing the customer questions…</p> : null}
          {busy === "testing" ? (
            <div role="status" className="mt-2"><p className="font-semibold text-ink">{runs.length} of {total || "…"} done</p>
              <div className="mt-1.5 h-2 max-w-md overflow-hidden rounded-full bg-chip"><div className="h-full rounded-full bg-brand transition-[width]" style={{ width: `${total ? (runs.length / total) * 100 : 0}%` }} /></div></div>
          ) : null}
          {!busy && runs.length ? <p className={cn("mt-2 font-semibold", allPass ? "text-success" : "text-danger")}>{passed} of {runs.length} passed, {ago(runs[0].created_at, now)}</p> : null}
          {!busy && failed.length ? (
            <ul className="mt-2 flex flex-col gap-2">{failed.map((r) => (
              <li key={r.id} className="rounded-xl bg-canvas px-4 py-3">
                <details><summary className="cursor-pointer font-semibold text-ink">{r.scenario?.name ?? "Question"}</summary>
                  <ul className="mt-2 list-disc pl-5 text-danger">{(r.details?.failures ?? []).map((f) => <li key={f}>{f.replace(/^Judge: /, "")}</li>)}</ul>
                  <div className="mt-2 flex flex-col gap-1.5">{r.transcript.map((t, i) => <p key={i} className="whitespace-pre-wrap text-body"><strong>{t.role === "customer" ? "Customer" : t.role === "system" ? "System" : agent.name}:</strong> {t.text}</p>)}</div>
                </details>
              </li>
            ))}</ul>
          ) : null}
          {!busy ? <Button variant={allPass ? "secondary" : "primary"} className="mt-3" onClick={test} disabled={!agent.travelboost_product_ids.length}>{runs.length ? "Test again" : "Start the test"}</Button> : null}
        </> })}
        {Step({ ok: false, title: "Owner approves", children: (
          <>
            <p>After this, new chats about {agent.destination ?? "this package"} go to {agent.name}.</p>
            {me.role === "owner" ? <>
              <div role="radiogroup" aria-label="How it starts" className="mt-2 grid max-w-2xl gap-2 sm:grid-cols-2">{MODES.map(([k, t, d]) => (
                <button key={k} type="button" role="radio" aria-checked={mode === k} onClick={() => setMode(k)} className={cn("rounded-xl border p-3 text-left", mode === k ? "border-brand bg-brand-tint ring-1 ring-brand" : "border-line bg-white")}>
                  <span className="block font-semibold text-ink">{t}</span><span className="block text-[13px]">{d}</span></button>))}</div>
              <Button className="mt-3" onClick={approve} disabled={!allPass || busy !== ""}>{busy === "approving" ? "Approving…" : `Approve ${agent.name}`}</Button>
              {!allPass ? <p className="mt-1.5 text-[13px]">Every test must pass first.</p> : null}
            </> : <p>Only the owner can do this.</p>}
          </>) })}
      </ol>
      {msg ? <p role="alert" className="mt-4 rounded-xl bg-danger-soft px-4 py-3 text-sm text-danger">{msg}</p> : null}
    </Card>
  );
}
