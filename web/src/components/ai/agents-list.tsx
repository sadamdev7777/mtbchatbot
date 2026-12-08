"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useMe } from "@/components/shell/me-context";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/misc";
import { reviewLabel, reviewState, reviewTotals, type ReviewRow } from "@/lib/itinerary-review";
import { isAdmin } from "@/lib/roles";
import { supabaseBrowser } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { AgentAvatar, AiFrame, MODE_LABEL, StatusPill } from "./common";

interface AgentRow {
  id: string; name: string; avatar_color: string; description: string | null; destination: string | null; status: string; mode: string;
  is_general: boolean; team: { id: string; name: string; is_general: boolean } | null;
}
type Filter = "all" | "live" | "training" | "review";
const OTHER = "Other countries";

/** The country an agent belongs to is the staff team it hands over to. "Overseas" is the catch-all. */
function countryOf(a: AgentRow): string {
  if (!a.team || a.team.is_general) return OTHER;
  return a.team.name === "Overseas" ? OTHER : a.team.name;
}

export function AgentsList() {
  const me = useMe();
  const [agents, setAgents] = useState<AgentRow[] | null>(null);
  const [counts, setCounts] = useState<Record<string, { close: number; after: number }>>({});
  const [routes, setRoutes] = useState<{ type: string; n: number }[]>([]);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [review, setReview] = useState<Record<string, ReviewRow> | null>(null);
  // The night trainer: an AI staff member who talks to no customer; she reads staff chats and proposes what the bot should learn.
  const [trainer, setTrainer] = useState<{ name: string; read: number; waiting: number } | null>(null);
  useEffect(() => {
    const sb = supabaseBrowser();
    sb.from("agents").select("id, name, avatar_color, description, destination, status, mode, is_general, team:teams(id, name, is_general)").order("name")
      .then(({ data }) => setAgents((data ?? []) as unknown as AgentRow[]));
    sb.from("conversations").select("agent_id, stage").not("agent_id", "is", null).neq("status", "closed").then(({ data }) => {
      const c: Record<string, { close: number; after: number }> = {};
      for (const r of data ?? []) {
        c[r.agent_id] ??= { close: 0, after: 0 };
        if (["lead", "booking"].includes(r.stage)) c[r.agent_id].close++;
        if (["deposit", "full_payment"].includes(r.stage)) c[r.agent_id].after++;
      }
      setCounts(c);
    });
    Promise.all([
      sb.from("night_reports").select("phases").order("report_date", { ascending: false }).limit(1).maybeSingle(),
      sb.from("suggestions").select("id", { count: "exact", head: true }).eq("kind", "official_answer").eq("status", "pending").eq("payload->>from", "staff_chat"),
    ]).then(([rep, sug]) => {
      const p = (rep.data?.phases as Record<string, any> | undefined)?.proposals ?? {};
      setTrainer({ name: p.trainer ?? "Cikgu Zara", read: Number(p.staff_chats_read ?? 0), waiting: sug.count ?? 0 });
    });
    sb.rpc("rpc_itinerary_review").then(({ data }) => setReview(Object.fromEntries(((data ?? []) as ReviewRow[]).map((r) => [r.agent_id, r]))));
    sb.from("routing_rules").select("type").eq("enabled", true).then(({ data }) => {
      const m = new Map<string, number>();
      for (const r of data ?? []) m.set(r.type, (m.get(r.type) ?? 0) + 1);
      setRoutes([...m.entries()].map(([type, n]) => ({ type, n })));
    });
  }, []);

  const general = (agents ?? []).filter((a) => a.is_general);
  const packageAgents = useMemo(() => (agents ?? []).filter((a) => !a.is_general), [agents]);
  const q = search.trim().toLowerCase();
  const notReviewed = (a: AgentRow) => !!review && reviewState(review[a.id]) !== "done";
  const shown = packageAgents.filter((a) => (filter === "all" || (filter === "review" ? notReviewed(a) : a.status === filter)) && (!q || `${a.name} ${a.destination ?? ""} ${countryOf(a)}`.toLowerCase().includes(q)));
  // Countries with a live agent first, then by name; the catch-all last.
  const countries = useMemo(() => {
    const by = new Map<string, AgentRow[]>();
    for (const a of shown) by.set(countryOf(a), [...(by.get(countryOf(a)) ?? []), a]);
    const live = (list: AgentRow[]) => list.filter((a) => a.status === "live").length;
    return [...by.entries()].map(([name, list]) => ({ name, list: list.sort((a, b) => Number(b.status === "live") - Number(a.status === "live") || (a.destination ?? a.name).localeCompare(b.destination ?? b.name)), live: live(list) }))
      .sort((a, b) => Number(a.name === OTHER) - Number(b.name === OTHER) || Number(b.live > 0) - Number(a.live > 0) || a.name.localeCompare(b.name));
  }, [shown]);
  const progress = reviewTotals(packageAgents.map((a) => a.id), review ?? {});
  const total = { all: packageAgents.length, live: packageAgents.filter((a) => a.status === "live").length, training: packageAgents.filter((a) => a.status === "training").length, review: review ? progress.todo : 0 };
  const slug = (name: string) => `country-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

  return (
    <AiFrame title="AI Team" description="One agent looks after one destination, from close sale to after-sales. Agents are grouped by country."
      actions={isAdmin(me.role) ? <Link href="/ai/new" className="inline-flex h-10 items-center rounded-lg bg-brand px-4 text-sm font-semibold text-white no-underline hover:text-white">Hire new agent</Link> : null}>

      {/* What answers a chat before any package agent: the router, then the general assistant. */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="flex items-center justify-between gap-3 p-4 md:p-5">
          <div className="min-w-0">
            <h2 className="font-semibold">Router</h2>
            <p className="text-sm text-muted">Sends each new chat to the right agent. An enquiry form goes to its package&apos;s agent automatically{routes.length ? `; plus ${routes.map((r) => `${r.n} ${r.type}`).join(", ")} rule(s)` : ""}.</p>
          </div>
          <Link href="/ai/router" className="shrink-0 text-sm font-semibold">Edit rules</Link>
        </Card>
        {general.map((a) => (
          <Link key={a.id} href={`/ai/agents/${a.id}`} aria-label={`Open ${a.name}'s profile`} className="no-underline">
            <Card className="flex h-full items-center gap-3 p-4 text-ink transition-shadow hover:shadow-md md:p-5">
              <AgentAvatar name={a.name} colour={a.avatar_color} size={44} />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{a.name} <span className="font-normal text-muted">· general assistant</span></p>
                <p className="text-sm text-muted">Answers any enquiry that has no live agent yet, with dates and prices from the CRM.</p>
              </div>
              <StatusPill status={a.status} />
            </Card>
          </Link>
        ))}
      </div>

      {/* How far the itinerary review has got across the whole team. */}
      {review && packageAgents.length ? (
        <Card className="flex flex-col gap-3 p-4 md:flex-row md:items-center md:gap-5 md:p-5">
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">Itinerary review</h2>
            <p className="text-sm text-muted">
              {progress.todo === 0 ? "Every agent's itinerary has been checked by staff." : <><strong className="text-ink">{progress.done} of {progress.agents}</strong> agents reviewed · {progress.todo} to go{progress.questionsLeft ? `, ${progress.questionsLeft} questions left to answer` : ""}.</>}
            </p>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-chip" role="progressbar" aria-label="Agents reviewed" aria-valuemin={0} aria-valuemax={progress.agents} aria-valuenow={progress.done}>
              <div className="h-full rounded-full bg-brand" style={{ width: `${progress.agents ? (progress.done / progress.agents) * 100 : 0}%` }} />
            </div>
          </div>
          {progress.todo ? (
            <button type="button" onClick={() => setFilter(filter === "review" ? "all" : "review")}
              className="inline-flex h-10 shrink-0 items-center justify-center rounded-lg border border-input bg-white px-4 text-sm font-semibold text-body hover:bg-panel">
              {filter === "review" ? "Show all agents" : `Show the ${progress.todo} not reviewed`}
            </button>
          ) : null}
        </Card>
      ) : null}

      {/* Find an agent */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by status">
          {([["all", "All"], ["live", "Live"], ["training", "In training"], ...(review && progress.todo ? [["review", "Itinerary not reviewed"]] : [])] as [Filter, string][]).map(([key, label]) => (
            <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}
              className={cn("inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold md:h-10 md:gap-2 md:px-4 md:text-sm", filter === key ? "border-brand bg-brand-soft text-brand-dark" : "border-input bg-white text-body hover:bg-panel")}>
              {label}<span className="tabular-nums text-muted">{total[key]}</span>
            </button>
          ))}
        </div>
        <div className="md:w-72"><Input type="search" aria-label="Search agents" placeholder="Search agent, destination or country" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
      </div>

      {/* Jump to a country */}
      {countries.length > 3 ? (
        <nav aria-label="Countries" className="-mx-3 flex gap-2 overflow-x-auto px-3 [scrollbar-width:none] md:mx-0 md:flex-wrap md:px-0">
          {countries.map((c) => (
            <a key={c.name} href={`#${slug(c.name)}`} className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-chip px-3 py-1.5 text-[13px] font-semibold text-body no-underline hover:bg-brand-soft md:text-sm">
              {c.live ? <span aria-hidden className="h-2 w-2 rounded-full bg-success" /> : null}{c.name}<span className="tabular-nums font-normal text-muted">{c.list.length}</span>
            </a>
          ))}
        </nav>
      ) : null}

      {agents === null ? <p className="text-sm text-muted">Loading the team…</p> : null}
      {agents !== null && shown.length === 0 ? (
        <Card className="p-8 text-center"><p className="font-semibold">No agent matches</p><p className="text-sm text-muted">Try another name or clear the filter.</p></Card>
      ) : null}

      {filter === "review" && shown.length ? <p className="text-sm text-muted">Open an agent below to go straight to its itinerary questions. Answer them, then press <strong className="text-ink">Update the bot with these answers</strong>.</p> : null}
      {countries.map((c) => (
        <section key={c.name} id={slug(c.name)} aria-labelledby={`${slug(c.name)}-h`} className="scroll-mt-24">
          <div className="mb-3 flex items-baseline justify-between gap-3 border-b border-line pb-2">
            <h2 id={`${slug(c.name)}-h`} className="text-lg font-bold text-ink">{c.name}</h2>
            <p className="text-sm text-muted">{c.list.length} {c.list.length === 1 ? "agent" : "agents"}{c.live ? <> · <span className="font-semibold text-success">{c.live} live</span></> : " · none live yet"}</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {c.list.map((a) => {
              const n = counts[a.id];
              const r = review?.[a.id];
              const state = review ? reviewState(r) : null;
              // While working through the review, a card opens the itinerary that still needs answers.
              const href = filter === "review" ? (r?.next_itinerary_id ? `/ai/itinerary/${r.next_itinerary_id}` : `/ai/itinerary/new?agent=${a.id}`) : `/ai/agents/${a.id}`;
              return (
                <Link key={a.id} href={href} aria-label={filter === "review" ? `Review ${a.name}'s itinerary` : `Open ${a.name}'s profile`} className="no-underline">
                  <Card className={cn("flex h-full items-center gap-3 p-3 text-ink transition-shadow hover:shadow-md md:p-4", a.status === "live" && "border-brand/40")}>
                    <AgentAvatar name={a.name} colour={a.avatar_color} size={44} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold" title={a.destination ?? undefined}>{a.destination ?? a.description ?? a.name}</p>
                      <p className="truncate text-sm text-muted">{a.name}{a.status === "live" ? ` · ${MODE_LABEL[a.mode]}` : ""}{n && n.close + n.after > 0 ? ` · ${n.close + n.after} open ${n.close + n.after === 1 ? "chat" : "chats"}` : ""}</p>
                      {state ? (
                        <p className={cn("mt-0.5 flex items-center gap-1.5 truncate text-xs font-semibold", state === "done" ? "text-success" : state === "partly" || state === "not_sent" ? "text-warn-ink" : "text-muted")}>
                          <span aria-hidden className={cn("h-1.5 w-1.5 shrink-0 rounded-full", state === "done" ? "bg-success" : state === "partly" || state === "not_sent" ? "bg-orange" : "bg-faint")} />{reviewLabel(r)}
                        </p>
                      ) : null}
                    </div>
                    <StatusPill status={a.status} />
                  </Card>
                </Link>
              );
            })}
          </div>
        </section>
      ))}

      {trainer ? (
        <section aria-label="Back office" className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Back office</h2>
          <Link href="/morning-report" className="no-underline">
            <Card className="flex items-center gap-3 p-4 text-ink hover:bg-panel">
              <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#F5F3FF] text-xl">🎓</span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{trainer.name} <span className="font-normal text-muted">· AI trainer</span></p>
                <p className="text-sm text-muted">Reads every chat your staff answered, each night, and proposes what the bot should learn. Nothing reaches the bot until a team lead or admin approves it.</p>
                <p className="mt-0.5 text-xs font-semibold text-ai-dark">{trainer.read ? `Last night: ${trainer.read} staff ${trainer.read === 1 ? "chat" : "chats"} read · ` : ""}{trainer.waiting ? `${trainer.waiting} ${trainer.waiting === 1 ? "answer" : "answers"} waiting for review` : "nothing waiting for review"}</p>
              </div>
            </Card>
          </Link>
        </section>
      ) : null}

      {isAdmin(me.role) && agents !== null ? (
        <Link href="/ai/new" className="no-underline">
          <Card className="flex flex-col items-center justify-center gap-1 border-dashed p-5 text-center text-ink hover:bg-panel">
            <p className="font-semibold">Agent for a new destination</p>
            <p className="text-sm text-muted">Pick a package from the CRM, or open an agent and press Duplicate to copy how it works.</p>
          </Card>
        </Link>
      ) : null}
    </AiFrame>
  );
}
