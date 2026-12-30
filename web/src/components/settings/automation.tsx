"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Input, Textarea } from "@/components/ui/input";
import { Card, Skeleton, Toggle } from "@/components/ui/misc";
import { supabaseBrowser } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

interface Rule { id: string; key: string; enabled: boolean; config: Record<string, any>; runs_count: number }
/** Each rule in plain words. A part in {braces} is a number the owner can change; [unit] follows it. */
const RULES: Record<string, { name: string; text: string; group: string }> = {
  round_robin: { name: "Share new chats fairly", text: "Each new chat goes to the next person in its team, in turn. Someone who has not opened the app for 3 days is skipped. Staff see only the chats given to them.", group: "Sharing chats" },
  leave: { name: "Staff on leave", text: "Someone on leave gets no new chats, and their open chats move to the rest of the team.", group: "Sharing chats" },
  staff_reminder: { name: "Remind staff to reply", text: "Alert the staff member after {minutes} minutes without a reply, and the team lead after {lead_after_minutes} minutes.", group: "When nobody replies" },
  bot_takeback: { name: "Give the chat back to the bot", text: "If staff have not replied for {minutes} minutes, the bot answers the customer. The lead stays with its person, and their next reply takes the chat back.", group: "When nobody replies" },
  out_of_hours: { name: "Reply after office hours", text: "Destinations without their own agent get this message, and staff see the chat in the morning.", group: "When nobody replies" },
  auto_close: { name: "Close old chats", text: "Close a chat after {days} quiet days. It opens again when the customer writes.", group: "Tidying up" },
};

export function AutomationSettings() {
  const sb = supabaseBrowser();
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [saved, setSaved] = useState("");
  const load = useCallback(async () => {
    const { data } = await sb.from("automation_rules").select("*");
    setRules((data ?? []) as Rule[]);
  }, [sb]);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);
  async function patch(r: Rule, p: Partial<Rule>) {
    const { error } = await sb.from("automation_rules").update(p).eq("id", r.id);
    setSaved(error ? "" : r.id);
    load();
  }
  if (!rules) return <Skeleton rows={6} />;
  return (
    <div className="flex flex-col gap-6">
      {["Sharing chats", "When nobody replies", "Tidying up"].map((g) => {
        const list = Object.entries(RULES).filter(([, d]) => d.group === g).map(([k, d]) => ({ d, r: rules.find((x) => x.key === k) })).filter((x): x is { d: (typeof RULES)[string]; r: Rule } => !!x.r);
        return list.length ? (
          <section key={g} className="flex flex-col gap-2">
            <h2 className="px-1 text-sm font-semibold text-muted">{g}</h2>
            <Card>{list.map(({ d, r }) => (
              <div key={r.id} className="flex items-start gap-4 border-b border-line px-4 py-4 last:border-0 md:px-6 md:py-5">
                <div className="min-w-0 flex-1">
                  <h3 className="text-[15px] font-semibold">{d.name}</h3>
                  <div className={cn("mt-1 text-sm leading-7", r.enabled ? "text-body" : "text-muted")}>{d.text.split(/(\{\w+\})/).map((part, i) => {
                    const key = /^\{(\w+)\}$/.exec(part)?.[1];
                    return key ? <Input key={i} type="number" min={1} aria-label={`${d.name}: ${key.replace(/_/g, " ")}`} disabled={!r.enabled} defaultValue={r.config[key]} className="mx-1 inline-block h-8 w-[68px] px-2 text-center font-semibold"
                      onBlur={(e) => { const v = Number(e.target.value); if (v > 0 && v !== Number(r.config[key])) patch(r, { config: { ...r.config, [key]: v } }); }} /> : <span key={i}>{part}</span>;
                  })}</div>
                  {r.key === "out_of_hours" && r.enabled ? <Textarea aria-label="Message after office hours" className="mt-2" defaultValue={r.config.message} onBlur={(e) => { if (e.target.value !== r.config.message) patch(r, { config: { ...r.config, message: e.target.value } }); }} /> : null}
                  <p className="mt-1 text-[13px] text-muted">{saved === r.id ? <span role="status" className="font-semibold text-success">Saved</span> : !r.enabled ? "Off" : r.runs_count ? `Used ${r.runs_count} ${r.runs_count === 1 ? "time" : "times"}` : "Not needed yet"}</p>
                </div>
                <Toggle checked={r.enabled} onChange={(v) => patch(r, { enabled: v })} label={`${r.enabled ? "Turn off" : "Turn on"}: ${d.name}`} />
              </div>
            ))}</Card>
          </section>
        ) : null;
      })}
      <p className="px-1 text-[13px] text-muted">Which agent answers a chat is set in <Link href="/ai/router">AI Team</Link>. Follow-up messages are set in each agent&apos;s profile.</p>
    </div>
  );
}
