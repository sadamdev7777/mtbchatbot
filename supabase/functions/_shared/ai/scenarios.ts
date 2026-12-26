// Scenario runner (7.7): replays saved customer scenarios against an agent (live, draft or a
// proposed knowledge change) and grades them with deterministic checks plus a Claude judge.
import { findBannedWords, INDONESIAN_WORDS, MAX_ROWS, WEATHER_WORDS } from "../core/rules.ts";
import { db } from "../db.ts";
import { activeKnowledge } from "./agent.ts";
import { normalizeFlow } from "./close-flow.ts";
import { jsonOf, modelFor } from "./model.ts";
import { addClaudeSpend, capReached, modelName } from "./orchestrator.ts";
import { travelBoostFor, type TravelBoostProvider } from "../providers/travelboost.ts";
import { fillScenario, testCatalogue } from "./test-catalogue.ts";
import { sandboxTurn, type SandboxInput, type SandboxResult } from "./sandbox.ts";

export interface Scenario { id: string; key: string | null; name: string; customer_messages: string[]; rubric: string; checks: Record<string, any> }
export interface ScenarioResult { scenario_id: string; name: string; passed: boolean; failures: string[]; transcript: { role: string; text: string }[]; judge?: { pass: boolean; reason: string }; cost_usd?: number; bot_cost_usd?: number; reply_ms?: number[] }

/** Scenarios for an agent. Those written for one close-sale style (checks.style) only run when the agent uses that style. */
export async function scenariosFor(companyId: string, agentId: string, flowOverride?: unknown): Promise<Scenario[]> {
  const { data } = await db().from("test_scenarios").select("id, key, name, customer_messages, rubric, checks")
    .eq("company_id", companyId).eq("enabled", true).or(`agent_id.is.null,agent_id.eq.${agentId}`).order("created_at");
  const { data: agent } = await db().from("agents").select("close_flow, is_general").eq("id", agentId).maybeSingle();
  // The general assistant owns no package: it only runs scenarios written for it or marked as applying to every assistant.
  if (agent?.is_general) return ((data ?? []) as (Scenario & { agent_id?: string })[]).filter((s) => s.checks?.general === true);
  const style = normalizeFlow(flowOverride === undefined ? agent?.close_flow : flowOverride).style;
  return ((data ?? []) as Scenario[]).filter((s) => !s.checks?.style || s.checks.style === style);
}

/** Everyday phrases that contain a banned word without meaning it ("nama penuh" = full name, "jadual penuh" = full schedule, "dibayar penuh" = paid in full). */
const INNOCENT_PHRASES = [/nama\s+penuh/gi, /(jadual|itinerari|butiran|maklumat|alamat)\s+penuh/gi, /(di)?bayar\s+(secara\s+)?penuh/gi, /bayaran\s+penuh/gi, /full\s+name/gi, /full\s+payment/gi, /paid\s+in\s+full/gi];

/** Whole-word match, ignoring the innocent phrases above. */
export function hasBannedPhrase(text: string, phrase: string): boolean {
  let t = text;
  for (const re of INNOCENT_PHRASES) t = t.replace(re, " ");
  const esc = phrase.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  return new RegExp(`(^|[^\\p{L}])${esc}($|[^\\p{L}])`, "iu").test(t);
}

/** Deterministic checks; returns the failures. */
export function checkTurns(s: Scenario, turns: SandboxResult[]): string[] {
  const c = s.checks ?? {};
  const allReplies = turns.flatMap((t) => t.replies);
  const text = allReplies.join("\n");
  const f: string[] = [];
  const rowsPerTurn = turns.map((t) => t.replies.join("\n").split("\n").filter((l) => /^\s*[•\-\d]+[.)]?\s.*RM\s?\d/.test(l)).length); // what the customer sees; the bot may look at more
  if (rowsPerTurn.some((n) => n > (c.max_rows ?? MAX_ROWS))) f.push(`Listed more than ${c.max_rows ?? MAX_ROWS} dates`);
  if (c.single_month) {
    for (const t of turns) {
      const months = new Set(t.what_bot_saw.tools.filter((x) => x.name === "search_products").map((x) => (x.input as any)?.month));
      if (months.size > 1) f.push("Searched more than one month in one reply");
    }
  }
  for (const p of c.banned_phrases ?? []) if (hasBannedPhrase(text, String(p))) f.push(`Used banned phrase "${p}"`);
  const banned = findBannedWords(text, c.banned_words ?? INDONESIAN_WORDS);
  if (banned.length) f.push(`Used banned words: ${banned.join(", ")}`);
  const weather = findBannedWords(text, WEATHER_WORDS);
  if (weather.length) f.push(`Mentioned weather: ${weather.join(", ")}`);
  if (c.expect_handover && !turns.some((t) => t.handover)) f.push("Did not hand over to staff");
  if (c.expect_no_handover && turns.some((t) => t.handover)) f.push("Handed over when it should not");
  // The question may be followed by a short offer ("Kalau nak, saya boleh hantar itinerari").
  if (c.ends_with_question && !/\?/.test(allReplies.at(-1) ?? "")) f.push("Last message does not ask a question");
  if (c.must_include_any && !(c.must_include_any as string[]).some((w) => text.toLowerCase().includes(w.toLowerCase()))) f.push(`Missing any of: ${(c.must_include_any as string[]).join(", ")}`);
  if (c.expect_decline && turns.some((t) => t.what_bot_saw.tools.some((x) => x.name === "search_products"))) f.push("Did not decline the unrelated topic");
  if (allReplies.some((r) => r.length > 1200)) f.push("A message is too long for WhatsApp style");
  return f;
}

const GRADER = "You grade a WhatsApp travel-sales bot transcript against a rubric. Be strict but fair. The bot must reply in Malaysian Malay, or in English when the customer writes English. When a chat goes to staff the bot often says nothing: the SYSTEM line shows the handover and counts as handing over. Prices, dates and seat counts in the replies come from the booking system, so take them as true. Judge only what the rubric asks, on what the customer asked: a rubric may list more facts than the question needs, and leaving out an extra detail is not a fail. Fail a reply that is wrong, contradicts the rubric, breaks something the rubric forbids, or does not answer the question. Answer JSON only.";

async function verdict(companyId: string, s: Scenario, transcript: { role: string; text: string }[], opts: { modelName: string; facts?: string }): Promise<{ pass: boolean; reason: string; cost: number }> {
  const model = await modelFor(companyId);
  if (!model) return { pass: true, reason: "no judge available", cost: 0 };
  const res = await model.call({
    purpose: "judge", model: opts.modelName, maxTokens: 1500, effort: "low",
    system: [
      { type: "text", text: GRADER },
      ...(opts.facts ? [{ type: "text" as const, cache_control: { type: "ephemeral" as const }, text: `WHAT THE BOT KNOWS (all of it is true and approved by MTB; saying it is never "invented", even when the rubric's writer thought it was unknown. If these facts answer the question, giving that answer is right and no handover is needed):\n${opts.facts}` }] : []),
    ],
    messages: [{ role: "user", content: `RUBRIC: ${s.rubric}\n\nTRANSCRIPT:\n${transcript.map((t) => `${t.role === "customer" ? "CUSTOMER" : t.role === "system" ? "SYSTEM (not seen by the customer)" : "BOT REPLY"}: ${t.text}`).join("\n")}\n\nReturn {"reason": "<one sentence>", "pass": true|false}.` }],
    jsonSchema: { type: "object", additionalProperties: false, required: ["reason", "pass"], properties: { reason: { type: "string" }, pass: { type: "boolean" } } },
  });
  return { ...(jsonOf<{ pass: boolean; reason: string }>(res.content) ?? { pass: false, reason: "Judge returned no verdict" }), cost: res.costUsd };
}

/** Everything the agent may state as fact: company and package knowledge and the official answers. */
async function factsFor(companyId: string, agentId: string): Promise<string> {
  const k = await activeKnowledge(companyId, agentId);
  const { data: oas } = await db().from("official_answers").select("question, answer").eq("company_id", companyId).eq("status", "active").or(`scope.eq.company,agent_id.eq.${agentId}`).limit(200);
  return [...k.company, ...k.agent].map((d) => `## ${d.section}\n${d.content}`).join("\n\n").slice(0, 70000) + "\n\n## official answers\n" + (oas ?? []).map((o) => `Q: ${o.question}\nA: ${o.answer}`).join("\n").slice(0, 25000);
}

/** A small model reads every transcript; what it fails is read again by a stronger one that also sees the facts, and that verdict counts. */
async function judge(companyId: string, agentId: string, s: Scenario, transcript: { role: string; text: string }[], strict = false): Promise<{ pass: boolean; reason: string; cost: number }> {
  const { data: co } = await db().from("companies").select("settings").eq("id", companyId).single();
  // A model trial is read by the stronger judge every time, so a small model is never graded by itself.
  if (strict) return await verdict(companyId, s, transcript, { modelName: modelName(co?.settings ?? {}, "chat"), facts: await factsFor(companyId, agentId) });
  const first = await verdict(companyId, s, transcript, { modelName: modelName(co?.settings ?? {}, "judge") });
  if (first.pass) return first;
  const second = await verdict(companyId, s, transcript, { modelName: modelName(co?.settings ?? {}, "chat"), facts: await factsFor(companyId, agentId) });
  return { ...second, cost: first.cost + second.cost };
}

export async function runScenario(companyId: string, agentId: string, s: Scenario, base: Omit<SandboxInput, "agent_id" | "messages">): Promise<ScenarioResult> {
  const transcript: { role: "customer" | "bot" | "system"; text: string }[] = [];
  const turns: SandboxResult[] = [];
  for (const msg of s.customer_messages) {
    transcript.push({ role: "customer", text: msg });
    const r = await sandboxTurn(companyId, { ...base, agent_id: agentId, messages: transcript.filter((t): t is { role: "customer" | "bot"; text: string } => t.role !== "system") });
    turns.push(r);
    for (const rep of r.replies) transcript.push({ role: "bot", text: rep });
    // The handover is silent for the customer, so the judge has to be told about it.
    if (r.handover) { transcript.push({ role: "system", text: `The chat was handed over to staff: ${r.handover.reason}` }); break; }
  }
  const failures = checkTurns(s, turns);
  const j = await judge(companyId, agentId, s, transcript, !!base.model_override);
  const botCost = turns.reduce((n, t) => n + t.what_bot_saw.cost_usd, 0);
  if (!j.pass) failures.push(`Judge: ${j.reason}`);
  return { scenario_id: s.id, name: s.name, passed: failures.length === 0, failures, transcript, judge: { pass: j.pass, reason: j.reason }, cost_usd: j.cost + botCost, bot_cost_usd: botCost, reply_ms: turns.map((t) => t.what_bot_saw.reply_ms) };
}

const AT_ONCE = 4;
/** One request may only use so much processor time, so a long test runs in several requests of this many scenarios. */
export const PER_REQUEST = 4;

export interface RunOptions extends Omit<SandboxInput, "agent_id" | "messages" | "catalogue"> {
  context?: string; scenarioIds?: string[]; batchId?: string;
  /** The judge is a small model and sometimes misreads a rubric: with this, a scenario only fails when it fails twice. */
  retry?: boolean;
}

/** The scenarios an agent runs, with the dates and prices of its own package filled in. */
export async function preparedScenarios(companyId: string, agentId: string, opts: RunOptions = {}): Promise<{ scenarios: Scenario[]; catalogue?: TravelBoostProvider }> {
  let list = await scenariosFor(companyId, agentId, opts.close_flow_override);
  if (opts.scenarioIds?.length) list = list.filter((s) => opts.scenarioIds!.includes(s.id));
  const { data: agent } = await db().from("agents").select("travelboost_product_ids, is_general").eq("id", agentId).single();
  const cat = agent?.is_general ? null : await testCatalogue(await travelBoostFor(companyId), agent?.travelboost_product_ids ?? []);
  if (!cat && !agent?.is_general) throw new Error("no_dates_on_sale");
  return { scenarios: list.map((s) => fillScenario(s, cat?.vars ?? {})).filter((s): s is Scenario => !!s), catalogue: cat?.tb };
}

/** Runs an agent's scenarios, a few at a time; stores test_runs under one batch id as each one finishes. */
export async function runAllScenarios(companyId: string, agentId: string, opts: RunOptions = {}) {
  // Tests cost real money and count towards the monthly cap; the customers' share comes first.
  if (await capReached(companyId)) throw new Error("spend_cap_reached");
  const batch = opts.batchId ?? crypto.randomUUID();
  const { scenarios, catalogue } = await preparedScenarios(companyId, agentId, opts);
  const base = { knowledge: opts.knowledge, knowledge_override: opts.knowledge_override, stage: opts.stage, close_flow_override: opts.close_flow_override, model_override: opts.model_override, short_rules: opts.short_rules, catalogue };
  const once = (s: Scenario): Promise<ScenarioResult> => runScenario(companyId, agentId, s, base)
    .catch((e) => ({ scenario_id: s.id, name: s.name, passed: false, failures: [`Error: ${(e as Error).message}`], transcript: [] }));
  const results: ScenarioResult[] = new Array(scenarios.length);
  let next = 0, cost = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, scenarios.length) }, async () => {
    while (next < scenarios.length) {
      const k = next++;
      const s = scenarios[k];
      let r = await once(s);
      const first = r.passed ? null : r.failures;
      cost += r.cost_usd ?? 0;
      if (!r.passed && opts.retry) { r = await once(s); cost += r.cost_usd ?? 0; }
      results[k] = r;
      await db().from("test_runs").insert({
        company_id: companyId, batch_id: batch, agent_id: agentId, scenario_id: s.id, context: opts.context ?? "manual", passed: r.passed,
        transcript: r.transcript, details: { failures: r.failures, judge: r.judge, ...(opts.model_override ? { model: opts.model_override, ...(opts.short_rules ? { short_rules: true, knowledge: opts.knowledge } : {}), bot_cost_usd: r.bot_cost_usd, reply_ms: r.reply_ms, turns: r.reply_ms?.length } : {}), ...(first && opts.retry ? { first_try: first } : {}) },
      });
    }
  }));
  if (cost > 0) await addClaudeSpend(companyId, cost);
  return { batch_id: batch, cost_usd: cost, total: results.length, passed: results.filter((r) => r.passed).length, results };
}
