"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { HBars, ShareBar } from "@/components/charts/bars";
import { useMe } from "@/components/shell/me-context";
import { Select } from "@/components/ui/input";
import { Card, CardHeader, Stat, Skeleton } from "@/components/ui/misc";
import { useDirectory } from "@/lib/directory";
import { isAdmin } from "@/lib/roles";
import { supabaseBrowser } from "@/lib/supabase/client";
import { cn, timeAgo } from "@/lib/utils";
import { AgentStatusCard } from "./agent-status";
import { DashboardHome } from "./home";
import { SetupCard } from "./setup-card";

export const RANGES = { today: "Today", "7d": "Last 7 days", "30d": "Last 30 days" } as const;
export function rangeDates(r: keyof typeof RANGES): { from: string; to: string } {
  const now = new Date();
  const myt = new Date(now.getTime() + 8 * 3600_000);
  const startToday = new Date(Date.UTC(myt.getUTCFullYear(), myt.getUTCMonth(), myt.getUTCDate()) - 8 * 3600_000);
  const days = r === "today" ? 0 : r === "7d" ? 6 : 29;
  return { from: new Date(startToday.getTime() - days * 86400000).toISOString(), to: new Date(now.getTime() + 60000).toISOString() };
}
export const dur = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m` : s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`);

export interface Destination { agent_id: string; agent: string; destination: string; general: boolean; enquiries: number; deposits: number }
interface Extra { claude: { spent_rm: number; cap_rm: number | null } | null; destinations: Destination[] }
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

/** The dashboard this person uses: the new one once their design is switched on. */
export function Dashboard() { return useMe().new_design ? <DashboardHome /> : <DashboardOverview />; }

export function DashboardOverview() {
  const me = useMe();
  const dir = useDirectory();
  const [range, setRange] = useState<keyof typeof RANGES>("today");
  const [team, setTeam] = useState("");
  const [d, setD] = useState<any>(null);
  const [now, setNow] = useState(0);
  const [x, setX] = useState<Extra | null>(null);
  useEffect(() => {
    const { from, to } = rangeDates(range);
    supabaseBrowser().rpc("rpc_dashboard_extra", { p_from: from, p_to: to, p_team: team || null }).then(({ data }) => setX((data as Extra) ?? null));
    supabaseBrowser().rpc("rpc_dashboard", { p_from: from, p_to: to, p_team: team || null }).then(({ data }) => { setD(data); setNow(Date.now()); });
  }, [range, team]);
  const hour = Number(new Date().toLocaleString("en-MY", { hour: "numeric", hour12: false, timeZone: "Asia/Kuala_Lumpur" }));
  const greet = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  return (
    <div className="flex flex-col gap-4 md:gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-base font-semibold md:text-lg">{greet}, {me.display_name}</p>
          <p className="text-sm text-muted">{new Date().toLocaleDateString("en-MY", { weekday: "long", day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kuala_Lumpur" })} · {me.role === "staff" ? "your chats" : me.role === "team_lead" ? "your teams" : "all teams"}</p>
        </div>
        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
          <label className="text-[13px] font-semibold">Period <Select value={range} onChange={(e) => setRange(e.target.value as keyof typeof RANGES)} className="h-9 w-full sm:w-40">{Object.entries(RANGES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></label>
          {me.role !== "staff" ? <label className="text-[13px] font-semibold">Team <Select value={team} onChange={(e) => setTeam(e.target.value)} className="h-9 w-full sm:w-40"><option value="">All teams</option>{dir?.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></label> : null}
        </div>
      </div>
      {!d ? <Skeleton rows={6} /> : (
        <>
          {/* 1. The numbers that matter, first. */}
          <div className={cn("grid grid-cols-2 gap-3", x?.claude ? "lg:grid-cols-5" : "lg:grid-cols-4")}>
            <Link href="/inbox?tab=needs" className="no-underline"><Stat label="Needs staff now" value={d.needs_staff} tone={d.needs_staff ? "warn" : undefined} sub={d.needs_staff ? `${d.needs_staff_over_1h} waiting over 1 hour · open inbox` : "Nobody is waiting"} /></Link>
            <Stat label="Incoming chats" value={d.incoming_chats} sub={`${d.incoming_chats - d.incoming_prev >= 0 ? "+" : ""}${d.incoming_chats - d.incoming_prev} vs previous period`} />
            <Stat label="Deposits from chat" value={d.deposits} sub={`${d.deposits_bot} from bot, ${d.deposits - d.deposits_bot} from staff`} />
            <Stat label="First reply time" value={d.first_reply_bot_s ? dur(d.first_reply_bot_s) : "–"} sub={`Bot on average · staff ${d.first_reply_staff_s ? dur(d.first_reply_staff_s) : "–"}`} />
            {x?.claude ? <SpendTile spent={Number(x.claude.spent_rm)} cap={x.claude.cap_rm == null ? null : Number(x.claude.cap_rm)} /> : null}
          </div>

          {/* 2. Who to help first, and how enquiries are turning into deposits. */}
          <div className="grid gap-5 lg:grid-cols-2">
            <Card>
              <CardHeader title="Waiting longest for staff" description="Customers the bot handed over" action={<Link href="/inbox?tab=needs" className="text-sm font-semibold">View all</Link>} />
              <ul className="divide-y divide-line">
                {d.waiting_longest.length === 0 ? <li className="px-5 py-8 text-center text-sm text-muted">Nobody is waiting for staff.</li> : null}
                {d.waiting_longest.map((w: any) => (
                  <li key={w.id}><Link href={`/inbox?c=${w.id}`} className="flex justify-between gap-3 px-5 py-3 text-sm text-ink no-underline hover:bg-panel">
                    <span className="min-w-0"><strong>{w.name}</strong><span className="block truncate text-muted">{w.why}</span></span>
                    <span className="shrink-0 text-right"><span className={cn("font-semibold", now - Date.parse(w.since) > 3600_000 ? "text-danger" : "text-warn-ink")}>{timeAgo(w.since, now)}</span><span className="block text-xs text-muted">{w.team}</span></span>
                  </Link></li>
                ))}
              </ul>
            </Card>
            <Card>
              <CardHeader title="Funnel" description="From incoming chat to deposit" action={<Link href="/dashboard/reports" className="text-sm font-semibold">Reports</Link>} />
              <div className="p-5"><HBars label="Funnel" data={d.funnel} />
                {d.priced_no_link ? <p className="mt-3 text-sm text-muted">{d.priced_no_link} {d.priced_no_link === 1 ? "chat" : "chats"} got a price but never reached the booking link. The night audit will review them.</p> : null}</div>
            </Card>
          </div>
        </>
      )}

      {/* 3. Which destinations turn enquiries into deposits. */}
      {x ? <DestinationsCard rows={x.destinations} period={RANGES[range].toLowerCase()} /> : null}

      {/* 4. The AI colleagues on duty. */}
      <AgentStatusCard results={x ? Object.fromEntries(x.destinations.map((r) => [r.agent_id, r])) : undefined} period={RANGES[range].toLowerCase()} />

      {d ? (
        <div className="grid gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader title="Bot and staff" description="Who handled the chats in this period" />
            <div className="flex flex-col gap-3 p-5 text-sm">
              <ShareBar a={{ label: "Bot only", n: d.bot_only }} b={{ label: "Handed to staff", n: d.handed_to_staff }} />
              <ul className="flex flex-col gap-1">{d.handover_reasons.map((r: any) => <li key={r.reason} className="flex justify-between gap-3"><span>{r.reason}</span><strong className="tabular-nums">{r.n}</strong></li>)}
                <li className={cn("flex justify-between gap-3", d.failed_messages ? "text-danger" : "")}><span>Messages failed to send</span><strong className="tabular-nums">{d.failed_messages}</strong></li></ul>
            </div>
          </Card>
          <TeamsCard teams={d.teams} />
        </div>
      ) : null}
      {isAdmin(me.role) ? <SetupCard /> : null}
    </div>
  );
}

/** Teams that have something open, busiest first. Quiet teams are counted, not listed. */
function TeamsCard({ teams }: { teams: { id: string; name: string; open: number; needs_staff: number }[] }) {
  const busy = teams.filter((t) => t.open > 0 || t.needs_staff > 0).sort((a, b) => b.needs_staff - a.needs_staff || b.open - a.open);
  const quiet = teams.length - busy.length;
  return (
    <Card>
      <CardHeader title="Teams" description="Open chats by staff team" />
      {busy.length ? (
        <table className="w-full text-left text-sm"><thead className="text-xs text-muted"><tr><th className="px-5 py-2 font-medium">Team</th><th className="px-3 py-2 text-right font-medium">Open</th><th className="px-5 py-2 text-right font-medium">Needs staff</th></tr></thead>
          <tbody className="divide-y divide-line">{busy.map((t) => <tr key={t.id}><td className="px-5 py-2.5 font-medium">{t.name}</td><td className="px-3 py-2.5 text-right tabular-nums">{t.open}</td><td className={cn("px-5 py-2.5 text-right tabular-nums", t.needs_staff ? "font-semibold text-warn-ink" : "text-muted")}>{t.needs_staff}</td></tr>)}</tbody></table>
      ) : <p className="px-5 py-8 text-center text-sm text-muted">No team has an open chat.</p>}
      {quiet > 0 && busy.length ? <p className="border-t border-line px-5 py-3 text-sm text-muted">{quiet} other {quiet === 1 ? "team has" : "teams have"} no open chats.</p> : null}
    </Card>
  );
}

/** Claude's cost this month against the cap the owner set. Always this calendar month, whatever period is chosen. */
function SpendTile({ spent, cap }: { spent: number; cap: number | null }) {
  const used = cap ? Math.min(100, pct(spent, cap)) : 0;
  const tone = cap && used >= 100 ? "bg-danger" : cap && used >= 80 ? "bg-warn" : "bg-brand";
  return (
    <Card className={cn("col-span-2 p-4 lg:col-span-1", cap && used >= 80 && "border-warn-line bg-warn-soft")}>
      <p className="text-[13px] font-medium text-muted">Claude cost this month</p>
      <p className="mt-1 text-2xl font-bold tabular-nums text-ink">RM{spent.toFixed(spent < 100 ? 2 : 0)}</p>
      {cap ? (
        <>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-chip" role="img" aria-label={`${used}% of the monthly cap used`}><div className={cn("h-full rounded-full", tone)} style={{ width: `${Math.max(used, 2)}%` }} /></div>
          <p className="mt-1 text-xs text-muted">{used}% of the RM{cap.toFixed(0)} cap{used >= 100 ? " · agents are paused" : ""}</p>
        </>
      ) : <p className="mt-0.5 text-xs text-muted">No monthly cap set</p>}
    </Card>
  );
}

/** Enquiries and deposits per destination: which ads are turning into money. */
export function DestinationsCard({ rows, period }: { rows: Destination[]; period: string }) {
  const top = rows.slice(0, 8);
  const most = Math.max(1, ...top.map((r) => r.enquiries));
  return (
    <Card>
      <CardHeader title="Destinations" description={`Enquiries and deposits by destination, ${period}`} action={<Link href="/dashboard/reports" className="text-sm font-semibold">Reports</Link>} />
      {top.length === 0 ? <p className="px-5 py-8 text-center text-sm text-muted">No enquiries in this period.</p> : (
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-muted"><tr><th className="px-5 py-2 font-medium">Destination</th><th className="hidden px-3 py-2 font-medium sm:table-cell">Enquiries</th><th className="px-3 py-2 text-right font-medium sm:hidden">Enq.</th><th className="px-3 py-2 text-right font-medium">Deposits</th><th className="px-5 py-2 text-right font-medium">Converted</th></tr></thead>
          <tbody className="divide-y divide-line">
            {top.map((r) => (
              <tr key={r.agent_id}>
                <td className="px-5 py-2.5"><Link href={`/ai/agents/${r.agent_id}`} className="font-medium text-ink no-underline hover:underline">{r.general ? "Other enquiries" : r.destination}</Link><span className="block text-xs text-muted">{r.agent}{r.general ? " · general assistant" : ""}</span></td>
                <td className="hidden px-3 py-2.5 sm:table-cell"><span className="flex items-center gap-2"><span className="h-2 rounded-full bg-brand/70" style={{ width: `${Math.max(4, (r.enquiries / most) * 100)}%`, maxWidth: "10rem" }} aria-hidden /><span className="tabular-nums">{r.enquiries}</span></span></td>
                <td className="px-3 py-2.5 text-right tabular-nums sm:hidden">{r.enquiries}</td>
                <td className={cn("px-3 py-2.5 text-right tabular-nums", r.deposits ? "font-semibold text-success" : "text-muted")}>{r.deposits}</td>
                <td className="px-5 py-2.5 text-right tabular-nums">{r.enquiries ? `${pct(r.deposits, r.enquiries)}%` : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {rows.length > top.length ? <p className="border-t border-line px-5 py-3 text-sm text-muted">{rows.length - top.length} more with fewer enquiries. See Reports for the full list.</p> : null}
    </Card>
  );
}
