// AI orchestration: debounce → route → decide mode → run agent → re-check → send / draft / discard.
import { customerWritesEnglish } from "../core/lang.ts";
import { isAutoReply, asksForHuman, effectiveMode, routeFirstMessage, type RoutingRule, stageMode, temperatureFrom, type Temperature, waitsForOffice, botCovers, OFFICE_WAIT } from "../core/rules.ts";
import { isWithinOfficeHours, type OfficeHours } from "../core/time.ts";
import { db } from "../db.ts";
import { type SendRequest, sendViaGateway } from "../functions.ts";
import { HttpError } from "../http.ts";
import { gatewaySend } from "../../wa-send/send.ts";
import { travelBoostFor } from "../providers/travelboost.ts";
import { type AgentRow, runAgentTurn, type TurnResult } from "./agent.ts";
import { type EnquiryForm, matchPackage, parseEnquiryForm } from "./enquiry-form.ts";
import { scheduleCloseSaleFollowups } from "./lifecycle.ts";
import { type ChatModel, jsonOf, modelFor, textOf } from "./model.ts";
import { describeQuote, mergeReplies, type TranscriptMessage } from "./prompt.ts";
import { attachImages } from "./images.ts";
import { chaseLine, closedLine, closedSince, hideHandover, hoursToday, isChaseLine, isChasing, titleOf, withoutHandoverTalk } from "../core/silent.ts";
import { passportContext } from "../passports.ts";
import { needsAnswer, repeatsEarlier, sameText, withoutRepeats } from "../core/quiet.ts";

export const DEFAULT_MODELS = { router: "claude-haiku-5-5", chat: "claude-sonnet-5-5", night: "claude-opus-5-5", judge: "claude-haiku-5-5" };

export function debounceMs(settings: Record<string, any>): number {
  const o = Deno.env.get("DEBOUNCE_SECONDS_OVERRIDE");
  return 1000 * (o ? Number(o) : Number(settings?.debounce_seconds ?? 8));
}

export function modelName(settings: Record<string, any>, kind: keyof typeof DEFAULT_MODELS, agentOverride?: string | null): string {
  return agentOverride || settings?.models?.[kind] || DEFAULT_MODELS[kind];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Called by wa-webhook for every inbound message. Waits for the debounce, then runs once for the burst. */
export async function handleInbound(conversationId: string, messageId: string, waitMs?: number): Promise<string> {
  const { data: conv } = await db().from("conversations").select("company:companies(settings)").eq("id", conversationId).single();
  await sleep(waitMs ?? debounceMs((conv?.company as any)?.settings ?? {}));
  const { data: latest } = await db().from("messages").select("id").eq("conversation_id", conversationId).eq("direction", "in")
    .order("created_at", { ascending: false }).limit(1).single();
  if (latest?.id !== messageId) return "superseded"; // a newer message restarted the debounce
  return (await processConversation(conversationId, { claim: true })).decision;
}

/** Runs chats whose debounce passed but were never processed (lost background tasks). */
export async function sweep(): Promise<number> {
  const { data } = await db().from("conversations").select("id, company:companies(settings)").not("ai_pending_since", "is", null)
    .lt("ai_pending_since", new Date(Date.now() - 45_000).toISOString()).limit(50);
  for (const c of data ?? []) await processConversation(c.id, { claim: true }).catch((e) => console.error("sweep", c.id, e));
  return data?.length ?? 0;
}

async function logRun(companyId: string, conversationId: string | null, agentId: string | null, purpose: string, t: { model: string; usage: TurnResult["usage"]; costUsd: number }, extra: Record<string, unknown>) {
  const { data } = await db().from("ai_runs").insert({
    company_id: companyId, conversation_id: conversationId, agent_id: agentId, purpose, model: t.model,
    input_tokens: t.usage.input, output_tokens: t.usage.output, cache_read_tokens: t.usage.cacheRead, cache_write_tokens: t.usage.cacheWrite,
    cost: t.costUsd, ...extra,
  }).select("id").single();
  if (t.costUsd > 0) await addClaudeSpend(companyId, t.costUsd);
  return data?.id as string;
}

/** Track spend in RM; notify the owner once per month when the cap is reached (rule 15). */
export async function addClaudeSpend(companyId: string, usd: number) {
  const { data: co } = await db().from("companies").select("settings").eq("id", companyId).single();
  const rate = Number(co?.settings?.usd_to_myr ?? 4.4);
  const total = Number((await db().rpc("add_spend", { p_company: companyId, p_provider: "claude", p_amount: usd * rate })).data ?? 0);
  const { data: cap } = await db().rpc("claude_cap_state", { p_company: companyId });
  const crossed = (share: number) => !!cap?.cap_rm && total >= Number(cap.cap_rm) * share && total - usd * rate < Number(cap.cap_rm) * share;
  if (crossed(0.8)) {
    const { data: owners } = await db().from("members").select("id").eq("company_id", companyId).eq("role", "owner").eq("status", "active");
    for (const o of owners ?? []) {
      await db().rpc("notify_member", { p_member: o.id, p_event: "spend_cap", p_title: "80% of the Claude budget is used",
        p_body: `RM${total.toFixed(0)} of RM${cap.cap_rm} this month. Check the credit at platform.claude.com, Billing, so the assistants do not stop.`, p_link: "/settings/integrations" });
    }
  }
  if (crossed(1)) {
    const { data: owners } = await db().from("members").select("id").eq("company_id", companyId).eq("role", "owner").eq("status", "active");
    for (const o of owners ?? []) {
      await db().rpc("notify_member", { p_member: o.id, p_event: "spend_cap", p_title: "Claude monthly cap reached",
        p_body: `RM${total.toFixed(2)} of RM${cap.cap_rm} used. AI agents are now in Assist mode with drafts off until next month or a higher cap.`, p_link: "/settings/integrations" });
    }
  }
}

export async function capReached(companyId: string): Promise<boolean> {
  const { data } = await db().rpc("claude_cap_state", { p_company: companyId });
  return !!data?.cap_rm && Number(data.spent_rm) >= Number(data.cap_rm);
}

async function staffNameFor(conv: any, agent: AgentRow): Promise<string> {
  for (const id of [conv.holder_type === "staff" ? conv.holder_member_id : null, agent.default_staff_member_id]) {
    if (!id) continue;
    const { data } = await db().from("members").select("display_name").eq("id", id).maybeSingle();
    if (data) return data.display_name;
  }
  return "Muslimtravelbug";
}

/** The messages a customer answered with WhatsApp's reply function, described in a few words for the assistant. */
async function quotedMessages(conversationId: string, ids: (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((x): x is string => !!x))];
  if (!wanted.length) return new Map();
  const { data } = await db().from("messages").select("wa_message_id, direction, type, body, media_filename").eq("conversation_id", conversationId).in("wa_message_id", wanted);
  return new Map((data ?? []).map((q) => [q.wa_message_id as string, describeQuote(q)]));
}

/** `since`: a new enquiry form starts the chat afresh, so the agent is not shown the previous enquiry. */
async function transcriptFor(conversationId: string, since?: string | null): Promise<TranscriptMessage[]> {
  let q = db().from("messages").select("direction, sender_type, body, type, created_at, media_path, media_mime, reply_to_wa_id, member:members(display_name)")
    .eq("conversation_id", conversationId).eq("is_internal_note", false);
  if (since) q = q.gte("created_at", since);
  const { data } = await q.order("created_at", { ascending: false }).limit(40);
  const quotes = await quotedMessages(conversationId, (data ?? []).filter((m) => m.direction === "in").map((m) => m.reply_to_wa_id));
  return (data ?? []).reverse().map((m: any) => ({ ...m, staff_name: m.member?.display_name ?? null, quoted: (m.direction === "in" && quotes.get(m.reply_to_wa_id)) || null }));
}

// ---------------------------------------------------------------------------
// Router (section 7.1)
// ---------------------------------------------------------------------------
async function route(conv: any, company: any, model: ChatModel | null): Promise<string> {
  const { data: rules } = await db().from("routing_rules").select("*").eq("company_id", conv.company_id);
  // The whole debounced burst (and anything before routing) counts, not only the latest message.
  const { data: inbound } = await db().from("messages").select("body, meta").eq("conversation_id", conv.id).eq("direction", "in").order("created_at", { ascending: false }).limit(10);
  const latest = inbound?.[0];
  const text = (inbound ?? []).map((m) => m.body ?? "").reverse().join("\n");
  const buttonId = latest?.meta?.button_id ?? null;
  let d = routeFirstMessage((rules ?? []) as RoutingRule[], { text, referralSourceId: conv.referral?.source_id ?? null, buttonId, allowAsk: conv.routing_state !== "asked" });

  // A customer who asks for a person on the first message goes straight to staff (no destination question).
  if (!buttonId && asksForHuman(latest?.body ?? "")) {
    let teamId: string | null = conv.team_id ?? (d.kind === "team" ? d.teamId : null);
    if (!teamId && d.kind === "agent") teamId = (await db().from("agents").select("team_id").eq("id", d.agentId).single()).data?.team_id ?? null;
    if (!teamId) {
      const fb = ((rules ?? []) as RoutingRule[]).filter((r) => r.enabled && r.type === "fallback" && r.target_team_id).sort((a, b) => a.priority - b.priority)[0];
      teamId = fb?.target_team_id ?? null;
    }
    await db().from("conversations").update({ team_id: teamId, routing_state: "routed" }).eq("id", conv.id);
    await sendClosedLine(conv, company);
    await db().rpc("set_needs_staff", { p_conv: conv.id, p_reason: "Customer asked for a staff member" });
    if (teamId && conv.holder_type !== "staff") await db().rpc("assign_round_robin", { p_conv: conv.id, p_team: teamId });
    return "routed_human";
  }

  // Haiku classifies free text only when ad/keywords were inconclusive.
  if ((d.kind === "ask" || (d.kind === "team" && d.via === "fallback")) && model && text.trim().length > 3) {
    const { data: agents } = await db().from("agents").select("id, name, destination, description, destination_keywords, status").eq("company_id", conv.company_id).in("status", isTester(company.settings, conv.contact?.wa_id) ? ["live", "training"] : ["live"]).eq("is_general", false);
    if (agents?.length) {
      const res = await model.call({
        purpose: "router", model: modelName(company.settings, "router"), maxTokens: 300, effort: "low",
        system: [{ type: "text", text: "Classify which travel package a WhatsApp customer message is about. Answer with JSON only." }],
        messages: [{ role: "user", content: `Packages:\n${agents.map((a) => `- ${a.id}: ${a.destination ?? a.name} (${a.description ?? ""}; ${a.destination_keywords.join(", ")})`).join("\n")}\n\nMessage: """${text.slice(0, 500)}"""\n\nReply {"agent_key": "<id>"} or {"agent_key": "unclear"}.` }],
        jsonSchema: { type: "object", additionalProperties: false, required: ["agent_key"], properties: { agent_key: { type: "string" } } },
      });
      await logRun(conv.company_id, conv.id, null, "router", { model: res.model, usage: res.usage, costUsd: res.costUsd }, { decision: "none" });
      const key = jsonOf<{ agent_key: string }>(res.content)?.agent_key;
      const hit = agents.find((a) => a.id === key);
      if (hit) d = { kind: "agent", agentId: hit.id, ruleId: "classifier", via: "classifier" };
    }
  }

  // A rule that points at an agent still in training (or resting) must not swallow the chat: that agent
  // only drafts, so the customer would get no reply. Treat it as unmatched, except for the owner's test numbers.
  if (d.kind === "agent" && d.via !== "classifier") {
    const { data: target } = await db().from("agents").select("status").eq("id", d.agentId).maybeSingle();
    const onDuty = target?.status === "live" || (target?.status === "training" && isTester(company.settings, conv.contact?.wa_id));
    if (!onDuty) d = { kind: "none" };
  }

  // Nothing matched: the general assistant takes it (when one is on duty) instead of the destination buttons or a staff queue.
  let viaGeneral = false;
  if (d.kind === "ask" || (d.kind === "team" && d.via === "fallback") || d.kind === "none") {
    const { data: general } = await db().from("agents").select("id").eq("company_id", conv.company_id).eq("is_general", true).eq("status", "live").limit(1);
    if (general?.length && model) { d = { kind: "agent", agentId: general[0].id, ruleId: "general", via: "classifier" }; viaGeneral = true; }
  }

  if (d.kind === "agent") {
    const { data: agent } = await db().from("agents").select("id, name, team_id").eq("id", d.agentId).single();
    await db().from("conversations").update({
      agent_id: agent!.id, team_id: conv.team_id ?? agent!.team_id, routing_state: "routed",
      ...(conv.holder_type === "staff" ? {} : { holder_type: "ai", holder_member_id: null, holder_since: new Date().toISOString() }),
    }).eq("id", conv.id);
    await db().rpc("add_system_event", { p_conv: conv.id, p_body: `Routed to ${agent!.name} (${viaGeneral ? "general enquiry" : d.via === "ad" ? "ad referral" : d.via})`, p_meta: { kind: "route", agent_id: agent!.id, via: d.via } });
    return "routed_agent";
  }
  if (d.kind === "team") {
    await db().from("conversations").update({ team_id: d.teamId, routing_state: "routed" }).eq("id", conv.id);
    const { data: team } = await db().from("teams").select("name").eq("id", d.teamId).single();
    await db().rpc("add_system_event", { p_conv: conv.id, p_body: `Routed to team ${team?.name} (${d.via})`, p_meta: { kind: "route", team_id: d.teamId, via: d.via } });
    // Automation: outside office hours for destinations without an agent.
    const { data: rule } = await db().from("automation_rules").select("enabled, config").eq("company_id", conv.company_id).eq("key", "out_of_hours").maybeSingle();
    if (rule?.enabled && !isWithinOfficeHours(new Date(), hoursToday(company.office_hours as OfficeHours, company.settings?.holidays), company.timezone)) {
      await sendClosedLine(conv, company);
      await db().rpc("set_needs_staff", { p_conv: conv.id, p_reason: "Message outside office hours (no AI agent for this destination)" });
      await db().rpc("bump_automation", { p_company: conv.company_id, p_key: "out_of_hours" });
    }
    if (conv.holder_type !== "staff") await db().rpc("assign_round_robin", { p_conv: conv.id, p_team: d.teamId });
    return "routed_team";
  }
  if (d.kind === "ask") {
    await sendViaGateway({ conversation_id: conv.id, kind: "interactive", sender_type: "system", purpose: "router", interactive: { body: d.text, buttons: d.buttons } });
    await db().from("conversations").update({ routing_state: "asked" }).eq("id", conv.id);
    return "asked";
  }
  return "unrouted";
}

// ---------------------------------------------------------------------------
// Main entry
// ---------------------------------------------------------------------------
/** Numbers the owner tests with: for them an agent still in training answers as if it were live. */
export function isTester(settings: Record<string, unknown> | null | undefined, waId: string | null | undefined): boolean {
  const list = (settings?.test_numbers ?? []) as unknown;
  return !!waId && Array.isArray(list) && list.map(String).includes(String(waId));
}

/**
 * The agent for the package named in an enquiry form: the package's own agent when it is on duty
 * (live; in training too for a tester), otherwise the general assistant, so a form about a package
 * nobody looks after yet is not answered by the agent of a different package.
 */
async function agentForForm(companyId: string, form: EnquiryForm, tester: boolean, currentAgentId: string | null): Promise<{ id: string; name: string; team_id: string | null } | null> {
  const tb = await travelBoostFor(companyId);
  const pid = tb.packageNames ? matchPackage(form, await tb.packageNames().catch(() => [])) : null;
  if (!pid) return null; // package not recognised: leave the chat where it is
  const { data } = await db().from("agents").select("id, name, team_id, status").eq("company_id", companyId).eq("is_general", false)
    .in("status", tester ? ["live", "training"] : ["live"]).contains("travelboost_product_ids", [pid]).order("status").limit(1);
  if (data?.[0]) return data[0];
  if (currentAgentId) {
    const { data: cur } = await db().from("agents").select("travelboost_product_ids, is_general").eq("id", currentAgentId).maybeSingle();
    if (cur?.is_general || (cur?.travelboost_product_ids ?? []).includes(pid)) return null;
  }
  const { data: general } = await db().from("agents").select("id, name, team_id").eq("company_id", companyId).eq("is_general", true).eq("status", "live").limit(1);
  return general?.[0] ?? null;
}

type RunResult = { decision: string; reason?: string; run_id?: string };
type RunOpts = { claim?: boolean; depth?: number; lease?: { token: string; started: string }; /** Staff asked for a draft: write one, send nothing. */ forceDraft?: boolean; /** The previous run was cut off halfway: finish the answer even if the customer only said "ok". */ cutOff?: boolean };
const LEASE_MS = 150_000;

/**
 * One reply run at a time per chat. The run holds a lease on the chat; another run that finds it
 * taken leaves ("busy"). When the holder finishes and a customer message arrived after its last
 * run started, it runs again, so nothing is left unanswered and nothing is answered twice.
 */
export async function processConversation(conversationId: string, opts: RunOpts = {}): Promise<RunResult> {
  if (opts.lease) return runConversation(conversationId, opts);
  if (opts.claim) {
    const { data: claimed } = await db().from("conversations").update({ ai_pending_since: null }).eq("id", conversationId).not("ai_pending_since", "is", null).select("id");
    if (!claimed?.length) return { decision: "already_handled" };
  }
  const lease = { token: crypto.randomUUID(), started: new Date().toISOString() };
  const hold = async () => {
    const { data, error } = await db().from("conversations").update({ ai_run_token: lease.token, ai_run_until: new Date(Date.now() + LEASE_MS).toISOString() })
      .eq("id", conversationId).or(`ai_run_until.is.null,ai_run_until.lt."${new Date().toISOString()}",ai_run_token.eq.${lease.token}`).select("id");
    // If the lease itself cannot be read or written, answer anyway: a rare double reply is better than a silent bot.
    if (error) { console.error("ai lease", conversationId, error.message); return true; }
    return data?.length === 1;
  };
  if (!(await hold())) return { decision: "busy" };
  try {
    let res: RunResult = { decision: "none" };
    for (let round = 0; round < 3; round++) {
      res = await runConversation(conversationId, { depth: opts.depth, lease, cutOff: res.decision === "discarded" });
      const { count } = await db().from("messages").select("id", { count: "exact", head: true }).eq("conversation_id", conversationId).eq("direction", "in").gt("created_at", lease.started);
      if (!count || !(await hold())) break;
      await sleep(1500); // the customer may still be typing a second line
    }
    return res;
  } finally {
    await db().from("conversations").update({ ai_run_until: null, ai_run_token: null }).eq("id", conversationId).eq("ai_run_token", lease.token);
  }
}

async function runConversation(conversationId: string, opts: RunOpts): Promise<RunResult> {
  const depth = opts.depth ?? 0;
  const runStartedAt = new Date().toISOString();
  let seenUntil = runStartedAt; // customer messages up to here are in this reply
  if (opts.lease) opts.lease.started = runStartedAt;
  const load = async () => (await db().from("conversations").select("*, contact:contacts(*), company:companies(id, settings, office_hours, timezone)").eq("id", conversationId).single()).data;
  let conv = await load();
  if (!conv) return { decision: "none", reason: "not_found" };
  // A supplier, advertiser or job seeker: the bot stays out. If they do send an enquiry form, they are a customer after all.
  if (conv.not_customer && !opts.forceDraft) {
    const { data: last } = await db().from("messages").select("body").eq("conversation_id", conversationId).eq("direction", "in").order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (!parseEnquiryForm(last?.body ?? null)) return { decision: "none", reason: "not_customer" };
    await db().from("conversations").update({ not_customer: null, holder_type: "ai", holder_member_id: null }).eq("id", conversationId);
    await db().rpc("add_system_event", { p_conv: conversationId, p_body: "Sent an enquiry form: marked as a customer again", p_meta: { kind: "not_customer", type: null } });
    conv = await load();
  }
  // A WhatsApp Business away/greeting message is not the customer talking: stay quiet.
  {
    const { data: last } = await db().from("messages").select("body, direction").eq("conversation_id", conversationId).eq("is_internal_note", false).in("direction", ["in"]).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (last && isAutoReply(last.body)) {
      await db().rpc("add_system_event", { p_conv: conversationId, p_body: "The customer's WhatsApp sent an automatic reply. The bot did not answer it.", p_meta: { kind: "auto_reply" } });
      return { decision: "none", reason: "customer_auto_reply" };
    }
  }
  // Nothing to answer: a 👍, a sticker or "ok" after we already said goodbye. Answering those is how the bot repeated itself.
  const { data: lately } = await db().from("messages").select("direction, type, body, meta, sender_type, created_at").eq("conversation_id", conversationId).eq("is_internal_note", false)
    .not("type", "in", "(event,tool,note)").order("created_at", { ascending: false }).limit(25);
  if (!opts.forceDraft && !opts.cutOff && !needsAnswer([...(lately ?? [])].reverse())) {
    await db().from("conversations").update({ status: "waiting_customer" }).eq("id", conversationId).eq("status", "open").eq("needs_staff", false);
    return { decision: "none", reason: "no_answer_needed" };
  }
  // What the bot said in the last hours, so a reply never repeats it word for word.
  const said = (lately ?? []).filter((m) => m.direction === "out" && m.sender_type === "ai" && m.body && Date.parse(m.created_at) > Date.now() - 6 * 3600_000).slice(0, 8).map((m) => m.body as string);
  const company = conv.company;
  const tester = isTester(company.settings, conv.contact?.wa_id);
  // A new enquiry form starts a new enquiry: it goes to the agent of that package, and what the chat
  // held about the previous enquiry (travellers, dates, files already sent) no longer applies.
  // A draft asked for by staff never re-routes the chat or changes who holds it.
  if (conv.holder_type !== "staff" && !opts.forceDraft) {
    const { data: recent } = await db().from("messages").select("id, body, created_at").eq("conversation_id", conversationId).eq("direction", "in").eq("is_internal_note", false).order("created_at", { ascending: false }).limit(5);
    const hit = (recent ?? []).map((m) => ({ m, form: parseEnquiryForm(m.body) })).find((x) => x.form);
    if (hit?.form && (conv.key_details as { enquiry_msg?: string } | null)?.enquiry_msg !== hit.m.id) {
      const target = await agentForForm(conv.company_id, hit.form, tester, conv.agent_id).catch(() => null);
      const moved = !!target && target.id !== conv.agent_id;
      await db().from("conversations").update({
        key_details: { enquiry: hit.form, enquiry_msg: hit.m.id, enquiry_at: hit.m.created_at },
        ...(["lead", "booking", "lost"].includes(conv.stage) ? { stage: "lead" } : {}),
        ...(moved ? { agent_id: target!.id, team_id: target!.team_id ?? conv.team_id, routing_state: "routed", holder_type: "ai", holder_member_id: null, holder_since: new Date().toISOString(), needs_staff: false } : {}),
      }).eq("id", conversationId);
      if (moved) await db().rpc("add_system_event", { p_conv: conversationId, p_body: `New enquiry form: routed to ${target!.name}`, p_meta: { kind: "route", agent_id: target!.id, via: "enquiry_form" } });
      conv = await load();
    }
  }
  const model = await modelFor(conv.company_id);

  if (!conv.agent_id && opts.forceDraft) return { decision: "none", reason: "no_agent" };
  if (!conv.agent_id && conv.routing_state !== "routed") {
    const r = await route(conv, company, model);
    if (r !== "routed_agent") return { decision: r };
    conv = await load();
  }
  if (!conv.agent_id) return { decision: "none", reason: "no_agent" };
  const { data: agent } = await db().from("agents").select("*").eq("id", conv.agent_id).single() as { data: AgentRow | null };
  if (!agent) return { decision: "none", reason: "agent_missing" };

  // --- work mode -------------------------------------------------------------
  if (await capReached(conv.company_id)) return { decision: "none", reason: "spend_cap_reached" };
  // The customer keeps talking to the first name they met: when a chat has moved to another package's assistant,
  // that assistant answers under the earlier name (key_details.front_name) for the rest of the enquiry.
  const frontName = String((conv.key_details as Record<string, unknown> | null)?.front_name ?? "").trim();
  if (frontName && frontName !== agent.name) agent.name = frontName;
  const officeHours = hoursToday((agent as any).schedule?.office_hours ?? company.office_hours, company.settings?.holidays);
  let mode = effectiveMode(agent.mode as any, isWithinOfficeHours(new Date(), officeHours, company.timezone), { claudeConnected: !!model });
  if (mode === "assist" && agent.status === "live" && (agent.mode as string) === "follow_schedule" && botCovers(conv.bot_covers_since)) mode = "auto";
  if (agent.status === "resting") mode = "off";
  // An agent in training only drafts, except for the owner's test numbers, where it answers so it can be tried on real WhatsApp.
  if (agent.status === "training") mode = tester && conv.holder_type === "ai" ? "auto" : mode === "auto" ? "assist" : mode;
  // Staff hold the chat, or it waits for them: a draft is written only when they press "AI draft". One written after
  // every customer message cost a third of the budget and was not used.
  if (conv.holder_type !== "ai" && !opts.forceDraft) {
    if (conv.holder_type === "none" && !conv.needs_staff && model && mode !== "off") {
      const asked = (lately ?? []).find((m) => m.direction === "in" && m.body)?.body ?? "";
      await db().rpc("set_needs_staff", { p_conv: conv.id, p_reason: asked ? asked.replace(/\s+/g, " ").slice(0, 110) : "The customer wrote again" });
    }
    // Only a person may go on here, but a customer who asks for an answer is not left without a word.
    if (conv.holder_type === "none" && conv.needs_staff && mode === "auto" && isChasing((lately ?? []).find((m) => m.direction === "in")?.body)) await answerChaser(conv);
    return { decision: "none", reason: "staff_holds" };
  }
  if (opts.forceDraft && model && agent.status !== "resting") mode = "assist";
  if (mode === "off" || !model) return { decision: "none", reason: "agent_off" };
  if (agent.status === "live" && (agent.mode as string) === "follow_schedule" && !opts.forceDraft) {
    // Office open: staff answer. Told before the draft is written, so a slow or failed draft never hides the customer.
    if (mode === "assist") {
      const asked = (lately ?? []).find((m) => m.direction === "in")?.body ?? "";
      const { error } = await db().rpc("office_wait", { p_conv: conv.id, p_text: asked.replace(/\s+/g, " ").trim() });
      if (error) console.error("office_wait", conv.id, error.message);
      else if (!conv.needs_staff) { conv.needs_staff = true; conv.needs_staff_reason = OFFICE_WAIT + asked.slice(0, 110); }
    } else if (conv.needs_staff && waitsForOffice(conv.needs_staff_reason)) {
      await db().rpc("clear_needs_staff", { p_conv: conv.id });
      conv.needs_staff = false; conv.needs_staff_reason = null;
    }
  }

  // --- run ------------------------------------------------------------------
  const { data: labelRows } = await db().from("conversation_labels").select("label:labels(name)").eq("conversation_id", conv.id);
  const tb = await travelBoostFor(conv.company_id);
  // Auto mode: each finished message is sent while the model is still writing the next one.
  const early: { ids: string[]; stopped: string | null } = { ids: [], stopped: null };
  // What went out in this very reply. After a tool call the model sometimes writes the same message again.
  const sentNow: string[] = [];
  // One message per reply: nothing goes out until the whole reply is written.
  const oneMessage = company.settings?.one_message === true;
  const onPart = mode !== "auto" || oneMessage ? undefined : async (raw: string) => {
    if (early.stopped) return;
    const body = withoutHandoverTalk(raw);
    if (!body) return;
    if (repeatsEarlier(body, sentNow)) return;
    if (repeatsEarlier(body, said)) return; // decided at the end: sent only if there is nothing else to say
    const check = (await db().rpc("ai_try_commit", { p_conv: conv.id, p_run_started_at: seenUntil, p_agent: agent.id })).data as string;
    if (check !== "ok") { early.stopped = check; return; }
    const r = await sendReply({ conversation_id: conv.id, kind: "text", body, sender_type: "ai", agent_id: agent.id, purpose: "reply" });
    if (!r.ok) early.stopped = `send_failed:${r.error}`;
    else {
      sentNow.push(body);
      if (r.message_id) early.ids.push(r.message_id);
    }
  };
  // The customer often adds a line while the reply is being worked out. It used to throw the work away and start again;
  // plain text now joins the same reply. Anything else (a picture, a form, staff stepping in) stops the run right here.
  const onRound = mode !== "auto" ? undefined : async (): Promise<string[] | "stop"> => {
    if (early.stopped) return "stop";
    const check = (await db().rpc("ai_try_commit", { p_conv: conv.id, p_run_started_at: seenUntil, p_agent: agent.id })).data as string;
    if (check === "ok") return [];
    if (check === "newer_inbound") {
      const { data: news } = await db().from("messages").select("type, body, meta, created_at").eq("conversation_id", conv.id).eq("direction", "in").gt("created_at", seenUntil).order("created_at");
      const real = (news ?? []).filter((m) => !["reaction", "unsupported"].includes(m.type));
      if (real.length && real.every((m) => m.type === "text" && m.body && !isAutoReply(m.body) && !parseEnquiryForm(m.body) && !(m.meta as { button_id?: string } | null)?.button_id)) {
        seenUntil = real.at(-1)!.created_at;
        if (opts.lease) opts.lease.started = seenUntil;
        await db().from("conversations").update({ ai_pending_since: null }).eq("id", conv.id);
        return real.map((m) => m.body as string);
      }
    }
    early.stopped = check;
    return "stop";
  };
  const passports = stageMode(conv.stage) === "after_sales" ? await passportContext(conv.id).catch((e) => { console.error("passports", (e as Error).message); return null; }) : null;
  const turn = await runAgentTurn({
    passports,
    model, modelName: modelName(company.settings, "chat", agent.model_chat), tb, agent, conversation: conv, contact: conv.contact,
    transcript: await attachImages(await transcriptFor(conv.id, (conv.key_details as { enquiry_at?: string } | null)?.enquiry_at), conv.company_id), labels: (labelRows ?? []).map((l: any) => l.label.name), staffName: await staffNameFor(conv, agent),
    waitingStaff: mode === "auto" && conv.needs_staff ? conv.needs_staff_reason : null,
    onPart, onRound, shortRules: !!company.settings?.short_rules,
  });
  const runId = await logRun(conv.company_id, conv.id, agent.id, mode === "auto" ? "reply" : "draft", turn, {
    mode, tool_calls: turn.effects.toolCalls, knowledge_versions: turn.knowledgeVersions, official_answer_id: turn.effects.officialAnswerId ?? null,
    latency_ms: Date.now() - Date.parse(runStartedAt), started_at: runStartedAt,
  });
  const finish = async (decision: string, reason?: string) => {
    await db().from("ai_runs").update({ decision, discard_reason: reason ?? null }).eq("id", runId);
    return { decision, reason, run_id: runId };
  };
  if (early.ids.length) await db().from("messages").update({ ai_run_id: runId }).in("id", early.ids);
  // The assistant passed the chat to another one: that assistant answers instead (once; no ping-pong).
  const tr = turn.effects.transfer;
  if (tr && tr.agent_id !== agent.id && depth < 2 && !early.ids.length) {
    const { data: target } = await db().from("agents").select("id, name, team_id").eq("id", tr.agent_id).eq("company_id", conv.company_id).eq("status", "live").maybeSingle();
    if (target) {
      await db().from("conversations").update({ agent_id: target.id, team_id: target.team_id ?? conv.team_id, holder_type: "ai", holder_member_id: null, holder_since: new Date().toISOString(), routing_state: "routed" }).eq("id", conv.id);
      await db().rpc("add_system_event", { p_conv: conv.id, p_body: `${agent.name} passed the chat to ${target.name}: ${tr.reason}`, p_meta: { kind: "route", agent_id: target.id, via: "transfer" } });
      await finish("rerun", `transferred_to_${target.name}: ${tr.reason}`.slice(0, 200));
      return processConversation(conversationId, { depth: depth + 1, lease: opts.lease });
    }
  }
  // Not a customer: mark the chat and say nothing. Never for a chat a person holds or one with a booking.
  const nc = turn.effects.notCustomer;
  if (nc && !early.stopped && mode === "auto" && conv.stage === "lead" && !conv.booking_ref && !early.ids.length && await notACustomer(conv, model, lately ?? [])) {
    await db().rpc("set_not_customer", { p_conv: conv.id, p_type: nc.type, p_reason: nc.reason });
    return finish("none", `not_customer:${nc.type}`);
  }
  let noAnswer = false;
  if (mode === "auto" && !turn.effects.handover) {
    // It wrote "staff will reply" without telling staff, or wrote nothing at all: staff must still hear about it.
    const talked = turn.replies.some((p) => hideHandover(p).promised);
    const nothing = !turn.replies.some((p) => withoutHandoverTalk(p));
    if (talked || (nothing && !opts.cutOff)) {
      noAnswer = true;
      const asked = (lately ?? []).find((m) => m.direction === "in" && m.body)?.body ?? "";
      turn.effects.handover = { reason: asked ? `${asked.replace(/\s+/g, " ").slice(0, 110)} - bot had no answer` : "The bot had no answer", summary: `Customer's last message: ${asked.slice(0, 300) || "(no text)"}. The bot did not have the answer.`, person_only: false };
    }
  }
  if (!turn.replies.length && !turn.effects.handover) return finish("none", "empty_reply");

  // --- assist: draft only -----------------------------------------------------
  if (mode === "assist") {
    const draft = [...turn.replies.map(withoutHandoverTalk), turn.effects.handover?.suggested_reply ?? ""].filter(Boolean).join("\n\n");
    if (draft) await saveDraft(conv, agent, runId, draft, turn.effects.seatData ?? null);
    await applyEffects(conv, agent, turn, { sent: false });
    return finish("draft");
  }

  // --- auto: rule 4 re-check right before sending ---------------------------
  // Something stopped the early sends (staff took over, a newer customer message, a failed send).
  if (early.stopped) {
    if (early.stopped === "newer_inbound" && !early.ids.length && depth < 2) {
      await finish("rerun", early.stopped);
      return processConversation(conversationId, { depth: depth + 1, lease: opts.lease });
    }
    return finish("discarded", early.ids.length ? `stopped_after_${early.ids.length}_messages:${early.stopped}` : early.stopped);
  }
  // Messages already sent while the model was writing are not sent again.
  const left = turn.replies.slice(early.ids.length ? turn.streamed : 0).map(withoutHandoverTalk).filter(Boolean);
  const rest = early.ids.length ? left.filter((p) => !repeatsEarlier(p, said)) : withoutRepeats(left, said);
  let sentCount = early.ids.length;
  for (const body of oneMessage ? mergeReplies(rest) : rest) {
    if (repeatsEarlier(body, sentNow)) continue;
    const check = (await db().rpc("ai_try_commit", { p_conv: conv.id, p_run_started_at: seenUntil, p_agent: agent.id })).data as string;
    if (check === "newer_inbound" && !sentCount && depth < 2) {
      await finish("rerun", check);
      return processConversation(conversationId, { depth: depth + 1, lease: opts.lease });
    }
    if (check !== "ok") return finish("discarded", sentCount ? `stopped_after_${sentCount}_messages:${check}` : check);
    const r = await sendReply({ conversation_id: conv.id, kind: "text", body, sender_type: "ai", agent_id: agent.id, ai_run_id: runId, purpose: "reply" });
    if (!r.ok) return finish("discarded", `send_failed:${r.error}`);
    sentNow.push(body);
    sentCount++;
  }
  // Labels, key details and follow-ups are recorded after the customer has their answer, not before.
  await applyEffects(conv, agent, turn, { sent: true });
  for (const a of turn.effects.attachments) {
    await sendViaGateway({ conversation_id: conv.id, kind: "media", sender_type: "ai", agent_id: agent.id, ai_run_id: runId, media: { path: a.path, mime: a.mime, filename: a.filename } });
  }
  // The question was already with staff and the bot had nothing new to say: the customer is chasing.
  const chasing = conv.needs_staff && !sentCount && !!turn.effects.handover && turn.effects.handover.person_only !== true;
  if (chasing) {
    await answerChaser(conv);
    if (noAnswer) return finish("handover", "customer_chasing"); // nothing new for staff to read
  }
  if (turn.effects.handover) {
    if (!chasing) await sendClosedLine(conv, company, turn.effects.handover.person_only ? "person" : "question");
    await applyHandover(conv, agent, turn.effects.handover);
    if (turn.effects.handover.suggested_reply) await saveDraft(conv, agent, runId, turn.effects.handover.suggested_reply, null);
  }
  else {
    await scheduleCloseSaleFollowups(conv.id, agent.id, turn.effects);
    await refreshSummary(conv, model).catch((e) => console.error("summary refresh failed", conv.id, e));
  }
  return finish(turn.effects.handover ? "handover" : "sent");
}

/**
 * Second opinion before a chat is marked as not a customer: a real customer left without an answer is the worst
 * mistake here. Reads only what they wrote. Any doubt or error means they are a customer.
 */
async function notACustomer(conv: any, model: ChatModel, lately: { direction: string; body: string | null }[]): Promise<boolean> {
  if ((conv.key_details as { enquiry?: unknown } | null)?.enquiry) return false;
  const text = lately.filter((m) => m.direction === "in" && m.body).map((m) => m.body!.slice(0, 600)).reverse().join("\n");
  if (!text) return false;
  try {
    const res = await model.call({
      purpose: "router", model: modelName(conv.company.settings, "router"), maxTokens: 200, effort: "low",
      system: [{ type: "text", text: "A Malaysian travel agency gets WhatsApp messages. Decide who wrote these. \"customer\": asks anything about a trip, package, price, date, hotel, food or booking, for themselves or a group, company or school, or it is unclear. \"not_customer\": plainly offers or sells services to the agency (hotel, transport, tour operator, ads, software, marketplace), looks for a job, or asks about something the agency does not do. When in doubt: customer. Answer with JSON only." }],
      messages: [{ role: "user", content: `Messages:\n"""${text.slice(-3000)}"""` }],
      jsonSchema: { type: "object", additionalProperties: false, required: ["who"], properties: { who: { type: "string", enum: ["customer", "not_customer"] } } },
    });
    await logRun(conv.company_id, conv.id, null, "router", { model: res.model, usage: res.usage, costUsd: res.costUsd }, { decision: "none" });
    return jsonOf<{ who: string }>(res.content)?.who === "not_customer";
  } catch (e) {
    console.error("not-a-customer check", conv.id, e);
    return false;
  }
}

/** A suggested reply staff can check, edit and send. The newest one replaces any earlier one. */
async function saveDraft(conv: any, agent: AgentRow, runId: string, body: string, seatData: unknown) {
  await db().from("ai_drafts").update({ status: "superseded" }).eq("conversation_id", conv.id).eq("status", "pending");
  await db().from("ai_drafts").insert({ company_id: conv.company_id, conversation_id: conv.id, ai_run_id: runId, agent_id: agent.id, body, seat_data: seatData });
}

const customerTitle = (conv: any) => titleOf((conv.key_details as { enquiry?: { name?: string | null } } | null)?.enquiry?.name);
/** "saya" must be the assistant the customer already talks to, not the company. */
const waitingVoice = (conv: any): Pick<SendRequest, "sender_type" | "agent_id"> => (conv.agent_id ? { sender_type: "ai", agent_id: conv.agent_id } : { sender_type: "system" });

/**
 * The office is closed and the bot has no answer: one line says we are checking, once per closed period.
 * During office hours nothing is sent; staff are alerted and answer themselves.
 */
async function sendClosedLine(conv: any, company: any, as: "question" | "person" = "question") {
  const now = new Date();
  const { data: recent } = await db().from("messages").select("direction, type, body").eq("conversation_id", conv.id).eq("direction", "in").order("created_at", { ascending: false }).limit(5);
  const holidays = (company.settings?.holidays ?? []) as string[];
  const line = closedLine(now, company.office_hours as OfficeHours, company.timezone, {
    english: customerWritesEnglish((recent ?? []).reverse()), holidays, title: customerTitle(conv), as: conv.agent_id ? as : null });
  if (!line) return;
  const { count } = await db().from("messages").select("id", { count: "exact", head: true }).eq("conversation_id", conv.id).eq("direction", "out")
    .or("body.like.*check dengan manager saya dulu*,body.like.*pada manager saya dulu*,body.like.*with my manager first*,body.like.*to my manager first*,body.like.*kami semak dulu ya*,body.like.*let us check on that*,body.like.*kami balas*pagi*").gte("created_at", closedSince(now, hoursToday(company.office_hours as OfficeHours, holidays, now), company.timezone).toISOString());
  if (!count) await sendReply({ conversation_id: conv.id, kind: "text", ...waitingVoice(conv), purpose: "system", body: line });
}

/** One short line for a customer who asks again while their question waits, and a fresh alert for the people who can answer it. */
async function answerChaser(conv: any) {
  const now = new Date();
  const { data: recent } = await db().from("messages").select("direction, type, body, sender_type, created_at").eq("conversation_id", conv.id).eq("is_internal_note", false)
    .gte("created_at", conv.needs_staff_since ?? new Date(now.getTime() - 86400_000).toISOString()).order("created_at", { ascending: true }).limit(100);
  const sent = (recent ?? []).filter((m) => m.direction === "out" && isChaseLine(m.body));
  const line = chaseLine(sent, now, { title: customerTitle(conv), english: customerWritesEnglish((recent ?? []).filter((m) => m.direction === "in")) });
  if (!line) return;
  const { data: fresh } = await db().from("conversations").select("holder_type, needs_staff").eq("id", conv.id).single();
  if (!fresh?.needs_staff || fresh.holder_type === "staff") return; // somebody took it while we were thinking
  await sendReply({ conversation_id: conv.id, kind: "text", ...waitingVoice(conv), purpose: "system", body: line });
  const [{ data: team }, { data: owners }] = await Promise.all([
    db().from("team_members").select("member_id").eq("team_id", conv.team_id ?? "00000000-0000-0000-0000-000000000000"),
    db().from("members").select("id").eq("company_id", conv.company_id).eq("role", "owner").eq("status", "active"),
  ]);
  const last = [...(recent ?? [])].reverse().find((m) => m.direction === "in" && m.body)?.body ?? "";
  for (const id of new Set([...(team ?? []).map((t) => t.member_id as string), ...(owners ?? []).map((o) => o.id as string)])) {
    await db().rpc("notify_member", { p_member: id, p_event: "needs_staff_assigned", p_title: `${conv.contact?.name ?? "A customer"} is asking again`,
      p_body: `"${last.replace(/\s+/g, " ").slice(0, 80)}" · waiting for: ${conv.needs_staff_reason ?? "an answer"}`.slice(0, 200), p_link: `/inbox?c=${conv.id}` });
  }
}

/** The bot's own replies skip the extra hop to the wa-send function (about a second each) and go through the same gateway code directly. */
async function sendReply(req: SendRequest): Promise<{ ok: boolean; message_id?: string; error?: string }> {
  try {
    // Last check at the door, whatever went wrong before it: the same text never reaches a customer twice in a row.
    if (req.sender_type === "ai" && req.kind === "text" && req.body) {
      const { data: just } = await db().from("messages").select("body").eq("conversation_id", req.conversation_id).eq("direction", "out").eq("type", "text").neq("status", "failed")
        .gte("created_at", new Date(Date.now() - 90_000).toISOString()).limit(10);
      if ((just ?? []).some((m) => sameText(m.body ?? "", req.body!))) return { ok: true };
    }
    return await gatewaySend(req, { kind: "service" });
  } catch (e) {
    return { ok: false, error: e instanceof HttpError ? e.code : String((e as Error).message ?? e) };
  }
}

/** Keeps the staff-facing chat summary current after each bot reply (small model, two sentences). */
async function refreshSummary(conv: any, model: ChatModel): Promise<void> {
  const lines = (await transcriptFor(conv.id)).filter((m) => m.body && !["event", "tool", "note"].includes(m.type))
    .map((m) => `${m.direction === "in" ? "CUSTOMER" : m.sender_type === "staff" ? "STAFF" : "BOT"}: ${(m.body ?? "").replace(/^\*[^*\n]+\*\n/, "").slice(0, 400)}`);
  if (lines.length < 2) return;
  const res = await model.call({
    purpose: "summary", model: modelName(conv.company.settings, "router"), maxTokens: 200, effort: "low",
    system: [{ type: "text", text: "Summarise a WhatsApp travel-sales chat for a staff member who is about to read it. English, two sentences, at most 45 words: what the customer wants (package, dates, travellers) and where the chat stands now, including anything still unanswered. Describe the current state only; do not repeat problems that were later resolved. No greeting, no advice." }],
    messages: [{ role: "user", content: lines.slice(-30).join("\n") }],
  });
  await logRun(conv.company_id, conv.id, null, "summary", { model: res.model, usage: res.usage, costUsd: res.costUsd }, { decision: "none" });
  const text = textOf(res.content).trim();
  if (text) await db().from("conversations").update({ ai_summary: text.slice(0, 600) }).eq("id", conv.id);
}

async function labelId(companyId: string, group: string, name: string): Promise<string | null> {
  const { data } = await db().from("labels").select("id").eq("company_id", companyId).eq("group", group).eq("name", name).maybeSingle();
  return data?.id ?? null;
}

/**
 * The customer's main interest moved to another package. From the next message the chat belongs to that package's
 * team, and to its assistant when that assistant is live. Nothing is said to the customer, and the name they have
 * been talking to stays (front_name). An assistant still in training cannot take a live chat, so then only the
 * team changes and the current assistant keeps answering with what it can look up.
 */
async function moveToPackage(conv: any, agent: AgentRow, m: { product_id: string; reason: string }, keyDetails: Record<string, unknown>) {
  const { data: owners } = await db().from("agents").select("id, name, team_id, status, destination").eq("company_id", conv.company_id).eq("is_general", false)
    .contains("travelboost_product_ids", [m.product_id]).neq("status", "resting");
  const target = (owners ?? []).find((a) => a.status === "live") ?? (owners ?? [])[0];
  if (!target || target.id === conv.agent_id) return;
  const live = target.status === "live";
  const { data: team } = target.team_id ? await db().from("teams").select("name").eq("id", target.team_id).maybeSingle() : { data: null };
  await db().from("conversations").update({
    ...(live ? { agent_id: target.id, routing_state: "routed" } : {}),
    team_id: target.team_id ?? conv.team_id,
    key_details: { ...keyDetails, destination: target.destination ?? keyDetails.destination, ...(live ? { front_name: String(keyDetails.front_name ?? agent.name) } : {}) },
  }).eq("id", conv.id);
  await db().rpc("add_system_event", {
    p_conv: conv.id,
    p_body: live ? `Customer now wants ${target.destination}: chat moved to ${target.name}${team?.name ? ` (${team.name} team)` : ""}. The customer still sees ${String(keyDetails.front_name ?? agent.name)}.`
      : `Customer now wants ${target.destination}: ${team?.name ? `${team.name} team` : "its team"} looks after this chat. ${agent.name} keeps answering (${target.name} is still in training).`,
    p_meta: { kind: "route", agent_id: live ? target.id : conv.agent_id, via: "main_package", product_id: m.product_id },
  });
}

/**
 * Lead temperature from the customer's signals, by fixed rules (core/rules.ts). The number of questions only
 * goes up, so a rerun or a draft cannot lower it. A temperature a person set in the last 7 days is left alone,
 * unless the customer has now said they are not going.
 */
async function applyTemperature(conv: any, agent: AgentRow, e: TurnResult["effects"]) {
  const { data: rows } = await db().from("conversation_labels").select("set_by_type, updated_at, label:labels!inner(name, group)")
    .eq("conversation_id", conv.id).eq("label.group", "temperature").limit(1);
  const row = (rows ?? [])[0] as unknown as { set_by_type: string; updated_at: string; label: { name: string } } | undefined;
  const current = (row?.label.name ?? null) as Temperature | null;
  const known = Number((conv.key_details ?? {}).questions_asked ?? 0);
  const questions = Math.max(known, e.signals?.questions_so_far ?? 0);
  if (questions > known) e.keyDetails = { ...e.keyDetails, questions_asked: questions };
  const { count: messages } = await db().from("messages").select("id", { count: "exact", head: true }).eq("conversation_id", conv.id).eq("direction", "in").not("type", "in", "(reaction,sticker)");
  const next = temperatureFrom(current, e.signals ?? { questions_so_far: 0, ready_to_book: null, lost: null, detail: "" }, questions, messages ?? 0);
  if (!next) return;
  const byStaff = row?.set_by_type === "staff" && Date.now() - Date.parse(row.updated_at) < 7 * 86400000;
  if (byStaff && next.name !== "COLD") return;
  const id = await labelId(conv.company_id, "temperature", next.name);
  if (id) await db().rpc("apply_label", { p_conv: conv.id, p_label: id, p_by_type: "ai", p_member: null, p_agent: agent.id, p_reason: next.reason, p_confirmed: true });
}

async function applyEffects(conv: any, agent: AgentRow, turn: TurnResult, o: { sent: boolean }) {
  const e = turn.effects;
  await applyTemperature(conv, agent, e);
  for (const l of e.labels) {
    const id = await labelId(conv.company_id, l.group, l.name);
    if (id) await db().rpc("apply_label", { p_conv: conv.id, p_label: id, p_by_type: "ai", p_member: null, p_agent: agent.id, p_reason: l.reason, p_confirmed: l.group === "temperature" });
  }
  const pax = Number(e.keyDetails.pax ?? 0);
  if (pax >= 10) {
    const id = await labelId(conv.company_id, "attention", "Large group 10+");
    if (id) await db().rpc("apply_label", { p_conv: conv.id, p_label: id, p_by_type: "ai", p_member: null, p_agent: agent.id, p_reason: `${pax} pax`, p_confirmed: false });
  }
  if (Object.keys(e.keyDetails).length) {
    await db().from("conversations").update({ key_details: { ...(conv.key_details ?? {}), ...e.keyDetails } }).eq("id", conv.id);
  }
  if (o.sent && e.mainPackage) await moveToPackage(conv, agent, e.mainPackage, { ...(conv.key_details ?? {}), ...e.keyDetails });
  if (o.sent && e.toolEvents.length) {
    await db().from("messages").insert(e.toolEvents.map((t) => ({
      company_id: conv.company_id, conversation_id: conv.id, direction: "out", sender_type: "ai", sender_agent_id: agent.id, type: "tool", body: t, status: "sent",
    })));
  }
  // A follow-up is a sales nudge: only a lead gets one, never a customer who has paid.
  for (const key of ["lead", "booking"].includes(conv.stage) ? e.followups : []) {
    const { data: step } = await db().from("followup_steps").select("id, delay_minutes").eq("company_id", conv.company_id).eq("key", key).maybeSingle();
    if (step) await db().from("followup_jobs").insert({ company_id: conv.company_id, conversation_id: conv.id, step_id: step.id, kind: "followup", step_key: key, due_at: new Date(Date.now() + step.delay_minutes * 60000).toISOString() });
  }
  if (e.handover && !o.sent) {
    // Assist mode: flag for staff, keep the draft for them.
    // An office-hours wait keeps its own reason, so the bot knows it may still answer when staff are late.
    if (!waitsForOffice(conv.needs_staff_reason)) await db().rpc("set_needs_staff", { p_conv: conv.id, p_reason: e.handover.reason });
    await db().from("conversations").update({ ai_summary: e.handover.summary }).eq("id", conv.id);
  }
}

/** Handover (7.2): Needs staff with reason, team round-robin, AI summary note. The polite Malay reply was already sent. */
export async function applyHandover(conv: any, agent: AgentRow, h: { reason: string; summary: string; team?: string | null; person_only?: boolean }) {
  // The bot may hand over a second question while the first still waits: staff see both.
  const earlier = conv.needs_staff && conv.needs_staff_reason && !conv.needs_staff_reason.includes(h.reason) ? ` | Earlier: ${conv.needs_staff_reason}` : "";
  await db().rpc("set_needs_staff", { p_conv: conv.id, p_reason: `${h.reason}${earlier}`.slice(0, 400) });
  await db().from("messages").insert({
    company_id: conv.company_id, conversation_id: conv.id, direction: "out", sender_type: "ai", sender_agent_id: agent.id,
    type: "note", is_internal_note: true, status: "sent", body: `AI summary: ${h.summary}`,
  });
  await db().from("conversations").update({ ai_summary: h.summary, holder_type: "none", holder_member_id: null }).eq("id", conv.id);
  // The assistant may name the staff team (the general one does, e.g. Overseas); otherwise its own team.
  const named = h.team ? (await db().from("teams").select("id").eq("company_id", conv.company_id).ilike("name", h.team.trim()).limit(1).maybeSingle()).data?.id : null;
  const team = named ?? agent.team_id ?? conv.team_id ?? (await db().from("teams").select("id").eq("company_id", conv.company_id).eq("is_general", true).limit(1).maybeSingle()).data?.id;
  if (named) await db().from("conversations").update({ team_id: named }).eq("id", conv.id);
  if (team) await db().rpc("assign_round_robin", { p_conv: conv.id, p_team: team });
  // Nobody is on duty and only one answer is missing: the bot keeps the chat and goes on with everything else.
  // The chat stays under Needs staff, and the first staff reply takes it over as usual.
  if (h.person_only === false && conv.company?.settings?.keep_answering === true) {
    await db().from("conversations").update({ holder_type: "ai", holder_since: new Date().toISOString() }).eq("id", conv.id).eq("holder_type", "none").eq("needs_staff", true);
  }
}

/** "Rewrite shorter" on an AI draft (Assist mode). */
export async function rewriteDraft(draftId: string, instruction: string): Promise<string> {
  const { data: d } = await db().from("ai_drafts").select("*, conversation:conversations(company_id, company:companies(settings))").eq("id", draftId).single();
  if (!d) throw new Error("draft_not_found");
  const model = await modelFor(d.conversation.company_id);
  if (!model) throw new Error("AI is not connected");
  const res = await model.call({
    purpose: "rewrite", model: modelName(d.conversation.company.settings, "chat"), maxTokens: 1000, effort: "low",
    system: [{ type: "text", text: "Rewrite the WhatsApp draft in the language it is written in (Malaysian Malay or English). Keep every fact, date, price and link exactly. In Malay use cik/puan and no Indonesian words. Output only the rewritten text." }],
    messages: [{ role: "user", content: `Make it ${instruction === "shorter" ? "shorter (about half)" : instruction}.\n\nDRAFT:\n${d.body}` }],
  });
  await logRun(d.conversation.company_id, d.conversation_id, d.agent_id, "draft", { model: res.model, usage: res.usage, costUsd: res.costUsd }, { decision: "draft" });
  const body = textOf(res.content) || d.body;
  await db().from("ai_drafts").update({ status: "superseded" }).eq("id", d.id);
  await db().from("ai_drafts").insert({ company_id: d.company_id, conversation_id: d.conversation_id, ai_run_id: d.ai_run_id, agent_id: d.agent_id, body, seat_data: d.seat_data });
  return body;
}

export { logRun };
