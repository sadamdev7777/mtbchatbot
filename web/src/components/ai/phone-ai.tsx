"use client";
import { useCallback, useEffect, useState } from "react";
import { AgentAvatar } from "@/components/ai/common";
import { useMe } from "@/components/shell/me-context";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Card, Empty, Skeleton, Toggle } from "@/components/ui/misc";
import { isAdmin } from "@/lib/roles";
import { supabaseBrowser } from "@/lib/supabase/client";
import { ago, cn } from "@/lib/utils";

interface Agent { id: string; name: string; avatar_color: string; subtitle: string | null; status: string; now_mode: "auto" | "assist" | "off"; open_chats: number; needs_staff: number; replies_today: number; last_active: string | null }
const DOING = { auto: ["Replying to customers", "text-success"], assist: ["Drafting for staff", "text-warn-ink"], off: ["Off duty", "text-muted"] } as const;

/** AI Team on a phone: who is working, and a switch to pause one. Training an agent stays on a computer. */
export function PhoneAi() {
  const admin = isAdmin(useMe().role);
  const [agents, setAgents] = useState<Agent[] | null>(null);
  const [now, setNow] = useState(0);
  const [ask, setAsk] = useState<Agent | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    const { data } = await supabaseBrowser().rpc("rpc_agent_status");
    setAgents(((data as { agents?: Agent[] } | null)?.agents ?? []));
    setNow(Date.now());
  }, []);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  async function set(a: Agent, status: "live" | "resting") {
    setBusy(true);
    setErr("");
    const { data, error } = await supabaseBrowser().from("agents").update({ status }).eq("id", a.id).select("id");
    if (error || !data?.length) setErr(`${a.name} was not changed. Try again.`);
    setAsk(null);
    await load();
    setBusy(false);
  }
  const team = (agents ?? []).filter((a) => a.status !== "training");
  const training = (agents ?? []).length - team.length;
  return (
    <div className="flex flex-col gap-3 p-4">
      <h1 className="text-xl font-bold">AI Team</h1>
      {err ? <p role="alert" className="rounded-xl bg-danger-soft px-4 py-3 text-sm text-danger">{err}</p> : null}
      {agents === null ? <Skeleton rows={4} /> : !team.length ? <Card><Empty title="No agent is on duty" /></Card> : team.map((a) => {
        const live = a.status === "live";
        const [label, tone] = live ? DOING[a.now_mode] : (["Paused", "text-warn-ink"] as const);
        return (
          <Card key={a.id} className="p-4">
            <div className="flex items-center gap-3">
              <AgentAvatar name={a.name} colour={a.avatar_color} size={44} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-bold">{a.name}</p>
                <p className="truncate text-[13px] text-muted">{a.subtitle ?? "AI agent"}</p>
                <p className={cn("text-[13px] font-semibold", tone)}>{label}{a.last_active ? <span className="font-normal text-muted"> · last reply {ago(a.last_active, now)}</span> : null}</p>
              </div>
              {admin ? <Toggle label={live ? `Pause ${a.name}` : `Put ${a.name} back on duty`} checked={live} disabled={busy} onChange={(on) => (on ? set(a, "live") : setAsk(a))} /> : null}
            </div>
            <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-line pt-3 text-center">
              {([["replies today", a.replies_today], ["open chats", a.open_chats], ["need staff", a.needs_staff]] as const).map(([k, v]) => <div key={k}><dd className="text-lg font-bold tabular-nums">{v}</dd><dt className="text-xs text-muted">{k}</dt></div>)}
            </dl>
          </Card>
        );
      })}
      <p className="px-1 text-[13px] text-muted">{training ? `${training} more ${training === 1 ? "agent is" : "agents are"} in training. ` : ""}Training an agent and changing what it says is done on a computer.</p>
      <Dialog open={!!ask} onClose={() => setAsk(null)} title={`Pause ${ask?.name ?? ""}?`} footer={<>
        <Button variant="secondary" size="lg" onClick={() => setAsk(null)}>Cancel</Button>
        <Button size="lg" disabled={busy} onClick={() => ask && set(ask, "resting")}>{busy ? "Pausing…" : "Pause"}</Button></>}>
        <p className="text-sm">{ask?.name} stops answering customers until you switch it back on.{ask?.open_chats ? ` It has ${ask.open_chats} open ${ask.open_chats === 1 ? "chat" : "chats"}, so staff need to answer them.` : ""}</p>
      </Dialog>
    </div>
  );
}
