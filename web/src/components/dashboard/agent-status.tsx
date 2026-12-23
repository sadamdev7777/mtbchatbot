"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { AgentAvatar } from "@/components/ai/common";
import { Card, CardHeader } from "@/components/ui/misc";
import { supabaseBrowser } from "@/lib/supabase/client";
import { cn, ago } from "@/lib/utils";

interface AgentStatus {
  id: string; name: string; avatar_color: string; subtitle: string | null;
  status: string; mode: string; now_mode: "auto" | "assist" | "off"; why: string;
  open_chats: number; needs_staff: number; replies_today: number; drafts_today: number; last_active: string | null;
}
interface Data { claude: string; cap_reached: boolean; agents: AgentStatus[] }

const NOW: Record<AgentStatus["now_mode"], { label: string; dot: string; text: string }> = {
  auto: { label: "Replying to customers", dot: "bg-success", text: "text-success" },
  assist: { label: "Drafting for staff", dot: "bg-warn", text: "text-warn-ink" },
  off: { label: "Off duty", dot: "bg-faint", text: "text-muted" },
};

/**
 * The AI colleagues on duty, shown the way a staff roster would be: who is working, what they are
 * doing and how busy they are. Agents still in training are counted, not listed, so a long team
 * does not push the day's numbers off the screen.
 */
export function AgentStatusCard({ results, period, onTeamPage }: { onTeamPage?: boolean; results?: Record<string, { enquiries: number; deposits: number }>; period?: string } = {}) {
  const [d, setD] = useState<Data | null>(null);
  const [now, setNow] = useState(0);
  useEffect(() => {
    const load = () => supabaseBrowser().rpc("rpc_agent_status").then(({ data }) => { if (data) { setD(data as Data); setNow(Date.now()); } });
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, []);
  if (!d) return null;
  // On duty: live agents, plus anyone else who actually worked today or holds open chats.
  const onDuty = d.agents.filter((a) => a.status === "live" || a.replies_today + a.drafts_today + a.open_chats > 0)
    .sort((a, b) => b.replies_today + b.open_chats - (a.replies_today + a.open_chats));
  const training = d.agents.filter((a) => a.status === "training" && !onDuty.includes(a)).length;
  const resting = d.agents.filter((a) => a.status === "resting" && !onDuty.includes(a)).length;
  const replying = onDuty.filter((a) => a.now_mode === "auto").length;
  return (
    <Card>
      <CardHeader title={onTeamPage ? "On duty now" : "AI team on duty"} description={onDuty.length ? `${replying} of ${onDuty.length} replying to customers right now` : "No agent is on duty"}
        action={onTeamPage ? null : <Link href="/ai" className="text-sm font-semibold">AI Team</Link>} />
      {d.claude !== "connected" ? <p role="status" className="mx-5 mt-4 rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn-ink">Claude is not connected or its last test failed. Agents cannot write real replies until it works (Settings › Integrations).</p> : null}
      {d.cap_reached ? <p role="status" className="mx-5 mt-4 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">This month&apos;s Claude budget is used up. All agents are paused until next month or until the cap is raised.</p> : null}
      {onDuty.length ? (
        <ul className="grid gap-3 p-3 sm:grid-cols-2 md:p-5 xl:grid-cols-3 2xl:grid-cols-4">
          {onDuty.map((a) => {
            const n = NOW[a.now_mode];
            return (
              <li key={a.id}>
                <Link href={`/ai/agents/${a.id}`} aria-label={`Open ${a.name}'s profile`} className="flex h-full flex-col gap-2.5 rounded-xl border border-line p-3 text-sm md:gap-3 md:p-4 text-ink no-underline transition-shadow hover:shadow-md">
                  <span className="flex items-center gap-3">
                    <AgentAvatar name={a.name} colour={a.avatar_color} size={44} />
                    <span className="min-w-0">
                      <strong className="block truncate text-base">{a.name}</strong>
                      <span className="block truncate text-muted">{a.subtitle ?? "AI agent"}</span>
                    </span>
                  </span>
                  <span>
                    <span className={cn("inline-flex items-center gap-1.5 font-semibold", n.text)}><span aria-hidden className={cn("h-2 w-2 rounded-full", n.dot)} />{n.label}</span>
                    <span className="block text-xs text-muted">{a.last_active ? `Last reply ${ago(a.last_active, now)}` : "No replies yet"}{a.now_mode !== "auto" && a.why ? ` · ${a.why}` : ""}</span>
                  </span>
                  {results?.[a.id]?.enquiries ? (
                    <span className="rounded-lg bg-panel px-3 py-2 text-xs text-muted">
                      <strong className="text-sm text-ink">{results[a.id].deposits} of {results[a.id].enquiries}</strong> enquiries became a deposit{period ? `, ${period}` : ""}
                      <span className="ml-1 font-semibold text-success">({Math.round((results[a.id].deposits / results[a.id].enquiries) * 100)}%)</span>
                    </span>
                  ) : null}
                  <span className="mt-auto grid grid-cols-3 gap-2 border-t border-line pt-3 text-center text-xs text-muted">
                    <span><strong className="block text-lg tabular-nums text-ink">{a.replies_today}</strong>replies today</span>
                    <span><strong className="block text-lg tabular-nums text-ink">{a.open_chats}</strong>open chats</span>
                    <span><strong className={cn("block text-lg tabular-nums", a.needs_staff ? "text-warn-ink" : "text-ink")}>{a.needs_staff}</strong>need staff</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : <p className="px-5 py-6 text-center text-sm text-muted">Approve an agent in AI Team to put it on duty.</p>}
      {!onTeamPage && training + resting > 0 ? (
        <p className="border-t border-line px-5 py-3 text-sm text-muted">
          {[training ? `${training} in training (not answering customers yet)` : "", resting ? `${resting} resting` : ""].filter(Boolean).join(" · ")}. <Link href="/ai" className="font-semibold">See the whole team</Link>
        </p>
      ) : null}
    </Card>
  );
}
