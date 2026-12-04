"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge, Card, Toggle } from "@/components/ui/misc";
import { useDirectory } from "@/lib/directory";
import { type Lesson, MAX_LIVE, SITUATION_LABEL, SITUATIONS, type Situation } from "@/lib/lessons";
import { supabaseBrowser } from "@/lib/supabase/client";
import { cn, fmtDate } from "@/lib/utils";
import { TeachForm } from "./teach-form";

/** AI Team → agent → Train: everything this agent was taught, and the form to teach more. */
export function TrainTab({ agentId, agentName, admin, canTeach }: { agentId: string; agentName: string; admin: boolean; canTeach: boolean }) {
  const sb = supabaseBrowser();
  const dir = useDirectory();
  const [rows, setRows] = useState<Lesson[]>([]);
  const [filter, setFilter] = useState<Situation | "all">("all");
  const [confirmDel, setConfirmDel] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    const { data } = await sb.from("agent_lessons").select("*").eq("agent_id", agentId).order("created_at", { ascending: false });
    setRows((data ?? []) as Lesson[]);
  }, [sb, agentId]);
  useEffect(() => { load(); }, [load]);

  async function setStatus(l: Lesson, live: boolean) {
    setErr("");
    if (live && rows.filter((r) => r.status === "live").length >= MAX_LIVE) return setErr(`Only ${MAX_LIVE} lessons can be live at once. Switch another one off first.`);
    const { error } = await sb.from("agent_lessons").update({ status: live ? "live" : "off" }).eq("id", l.id);
    if (error) setErr(error.message);
    load();
  }
  async function remove(l: Lesson) {
    const { error } = await sb.from("agent_lessons").delete().eq("id", l.id);
    if (error) setErr(error.message);
    setConfirmDel("");
    load();
  }

  const shown = rows.filter((r) => filter === "all" || r.situation === filter);
  const live = rows.filter((r) => r.status === "live").length;
  const used = SITUATIONS.filter(([k]) => rows.some((r) => r.situation === k));

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card className="flex flex-col gap-3 p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-semibold">What {agentName} was taught</h2>
          <span className="text-sm text-muted">{live} of {MAX_LIVE} live</span>
        </div>
        <p className="text-sm text-muted">The quickest way to add one: open a chat in the <Link href="/inbox">Inbox</Link> and press <strong>Teach</strong> under a reply.</p>
        {used.length > 1 ? (
          <div role="tablist" aria-label="Situation" className="flex flex-wrap gap-1.5">
            {([["all", "All"], ...used] as [Situation | "all", string][]).map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={filter === k} onClick={() => setFilter(k)}
                className={cn("h-8 rounded-full border px-3 text-[13px]", filter === k ? "border-brand bg-brand-soft font-semibold text-brand-darker" : "border-input bg-white font-medium text-body")}>{l}</button>
            ))}
          </div>
        ) : null}
        {err ? <p role="alert" className="text-sm text-danger">{err}</p> : null}
        {rows.length === 0 ? <p className="rounded-lg bg-panel p-4 text-sm text-muted">Nothing yet. Teach the first reply on the right, or from a real chat in the Inbox.</p> : null}
        <ul className="flex flex-col divide-y divide-line">
          {shown.map((l) => (
            <li key={l.id} className={cn("flex flex-col gap-1.5 py-3 text-sm", l.status === "off" && "opacity-60")}>
              {l.kind === "example" ? (
                <>
                  <p className="text-xs font-semibold text-muted">When the customer says</p>
                  <p>&ldquo;{l.customer_text}&rdquo;</p>
                  <p className="text-xs font-semibold text-muted">Reply like this</p>
                  <p className="whitespace-pre-wrap">{l.reply_text}</p>
                </>
              ) : (
                <>
                  <p className="text-xs font-semibold text-muted">Rule</p>
                  <p className="whitespace-pre-wrap">{l.reply_text}</p>
                </>
              )}
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                <Badge tone={l.status === "live" ? "success" : "neutral"}>{l.status === "live" ? "Live" : "Off"}</Badge>
                <span>{SITUATION_LABEL[l.situation]} · {l.source === "inbox" ? "from a chat" : "typed in"} · {dir?.member(l.created_by)?.display_name ?? "Someone"} · {fmtDate(l.created_at)}</span>
                {admin ? (
                  <span className="ml-auto flex items-center gap-2">
                    <Toggle label={`${l.status === "live" ? "Switch off" : "Switch on"} this lesson`} checked={l.status === "live"} onChange={(v) => setStatus(l, v)} />
                    {confirmDel === l.id
                      ? <><Button size="sm" variant="ghost" onClick={() => setConfirmDel("")}>Keep</Button><Button size="sm" variant="danger" onClick={() => remove(l)}>Delete</Button></>
                      : <Button size="sm" variant="ghost" onClick={() => setConfirmDel(l.id)}>Delete</Button>}
                  </span>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      </Card>
      <Card className="flex flex-col gap-3 p-5">
        <h2 className="font-semibold">Teach {agentName}</h2>
        <p className="text-sm text-muted">A lesson is checked against the fixed rules (prices from the CRM, no discounts, no pressure) before it is saved.</p>
        <TeachForm agentId={agentId} agentName={agentName} canSave={canTeach} onSaved={load} />
      </Card>
    </div>
  );
}
