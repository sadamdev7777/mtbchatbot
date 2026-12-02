// Test-chat feedback: the owner rates/comments each bot reply and the chat as a whole; Claude turns
// that into concrete lessons (official answers, knowledge or style changes) plus regression
// scenarios. Lessons are pending suggestions until the owner applies them; knowledge changes are
// activated only after every saved scenario passes.
import { db } from "../db.ts";
import { activeKnowledge } from "./agent.ts";
import { jsonOf, modelFor } from "./model.ts";
import { addClaudeSpend, modelName } from "./orchestrator.ts";
import { runAllScenarios } from "./scenarios.ts";

export interface FeedbackTurn { role: "customer" | "bot"; text: string; rating?: "up" | "down" | null; comment?: string | null }
export interface FeedbackInput {
  agent_id: string;
  transcript: FeedbackTurn[];
  overall?: { rating?: "up" | "down" | null; comment?: string | null };
}

interface Lesson {
  kind: "official_answer" | "knowledge" | "style";
  title: string;
  why: string;
  question: string | null;
  answer: string | null;
  scope: "company" | "agent" | null;
  section: string | null;
  new_content: string | null;
}
interface ScenarioIdea { name: string; customer_messages: string[]; rubric: string }

const SCHEMA = {
  type: "object", additionalProperties: false, required: ["lessons", "scenarios"],
  properties: {
    lessons: { type: "array", items: { type: "object", additionalProperties: false,
      required: ["kind", "title", "why", "question", "answer", "scope", "section", "new_content"],
      properties: {
        kind: { type: "string", enum: ["official_answer", "knowledge", "style"] },
        title: { type: "string" }, why: { type: "string" },
        question: { type: ["string", "null"] }, answer: { type: ["string", "null"] },
        scope: { type: ["string", "null"], enum: ["company", "agent", null] },
        section: { type: ["string", "null"] }, new_content: { type: ["string", "null"] },
      } } },
    scenarios: { type: "array", items: { type: "object", additionalProperties: false, required: ["name", "customer_messages", "rubric"],
      properties: { name: { type: "string" }, customer_messages: { type: "array", items: { type: "string" } }, rubric: { type: "string" } } } },
  },
} as const;

/** Turns that carry feedback, numbered as the owner saw them. */
export function feedbackLines(input: FeedbackInput): string[] {
  const out: string[] = [];
  input.transcript.forEach((t, i) => {
    if (t.role !== "bot") return;
    const c = (t.comment ?? "").trim();
    const tag = t.rating === "down" ? " (👎)" : t.rating === "up" ? " (👍)" : "";
    if (t.rating === "down" || c) out.push(`Reply #${i + 1}${tag}: ${c || "(no comment, marked wrong)"}`);
  });
  const oc = (input.overall?.comment ?? "").trim();
  if (oc || input.overall?.rating === "down") out.push(`Whole chat${input.overall?.rating === "down" ? " (👎)" : ""}: ${oc || "(marked bad)"}`);
  return out;
}

export async function learnFromFeedback(companyId: string, memberId: string | null, input: FeedbackInput) {
  const { data: agent } = await db().from("agents").select("id, name").eq("id", input.agent_id).eq("company_id", companyId).single();
  if (!agent) throw new Error("agent_not_found");
  const { data: fb } = await db().from("test_feedback").insert({
    company_id: companyId, agent_id: agent.id, transcript: input.transcript,
    overall_rating: input.overall?.rating ?? null, overall_comment: input.overall?.comment ?? null, created_by: memberId,
  }).select("id").single();
  const feedbackId = fb!.id as string;

  const lines = feedbackLines(input);
  if (!lines.length) {
    await db().from("test_feedback").update({ status: "processed", result: { lessons: 0, note: "Only thumbs up: nothing to change" } }).eq("id", feedbackId);
    return { feedback_id: feedbackId, suggestions: [], scenarios: 0, note: "Nothing to change: every reply was marked good." };
  }

  const model = await modelFor(companyId);
  if (!model || model.mode === "mock") {
    await db().from("test_feedback").update({ status: "processed", result: { lessons: 0, note: "AI model not connected" } }).eq("id", feedbackId);
    return { feedback_id: feedbackId, suggestions: [], scenarios: 0, note: "Feedback saved. Connect Claude to turn it into lessons." };
  }

  const knowledge = await activeKnowledge(companyId, agent.id);
  const { data: oas } = await db().from("official_answers").select("question, answer").eq("company_id", companyId).eq("status", "active").limit(60);
  const { data: co } = await db().from("companies").select("settings").eq("id", companyId).single();
  const docs = [...knowledge.company.map((d) => ({ ...d, scope: "company" })), ...knowledge.agent.map((d) => ({ ...d, scope: "agent" }))];

  const res = await model.call({
    purpose: "night", model: modelName(co?.settings ?? {}, "night"), maxTokens: 12000, effort: "high",
    system: [{ type: "text", text:
      `You help a Malaysian travel agency (MTB) teach its WhatsApp AI agent "${agent.name}". The owner tested the agent and gave feedback on its replies. ` +
      `Turn the feedback into the smallest set of concrete lessons that would make the agent answer the way the owner wants next time:\n` +
      `- official_answer: a fixed answer to a specific customer question (question + answer in Malaysian Malay).\n` +
      `- knowledge: a fact about packages, policies or the company. Give the FULL new content of one existing section (keep everything else in it unchanged), or a new section name.\n` +
      `- style: how to write (tone, length, wording). Use section "language_style", scope "company", full new content.\n` +
      `Use only what the owner said; never invent prices, dates, seats, bank accounts or policies. Dates, prices and seats always come from the booking system, so never put them in knowledge. ` +
      `If the owner's comment is unclear, make no lesson for it. For each problem also write a regression test scenario (1–3 customer messages in Malay + a rubric in English saying what a good reply does). JSON only.` }],
    messages: [{ role: "user", content:
      `CURRENT KNOWLEDGE (section · scope):\n${docs.map((d) => `### ${d.section} · ${d.scope}\n${d.content}`).join("\n\n").slice(0, 24000)}\n\n` +
      `OFFICIAL ANSWERS:\n${(oas ?? []).map((o) => `- ${o.question} → ${o.answer}`).join("\n") || "(none)"}\n\n` +
      `TEST CHAT:\n${input.transcript.map((t, i) => `#${i + 1} ${t.role === "customer" ? "CUSTOMER" : "BOT"}: ${t.text}`).join("\n")}\n\n` +
      `OWNER FEEDBACK:\n${lines.join("\n")}` }],
    jsonSchema: SCHEMA as unknown as Record<string, unknown>,
  });
  await addClaudeSpend(companyId, res.costUsd);
  const out = jsonOf<{ lessons: Lesson[]; scenarios: ScenarioIdea[] }>(res.content) ?? { lessons: [], scenarios: [] };

  const evidence = [{ test_feedback_id: feedbackId, feedback: lines }];
  const suggestions: { id: string; kind: string; title: string; why: string; detail: string }[] = [];
  for (const l of out.lessons.slice(0, 8)) {
    if (l.kind === "official_answer") {
      if (!l.question || !l.answer) continue;
      const { data } = await db().from("suggestions").insert({ company_id: companyId, kind: "official_answer", title: l.title,
        payload: { question: l.question, answer: l.answer, agent_id: agent.id, why: l.why, source: "test_feedback" }, evidence }).select("id").single();
      suggestions.push({ id: data!.id, kind: l.kind, title: l.title, why: l.why, detail: `${l.question}\n→ ${l.answer}` });
      continue;
    }
    if (!l.section || !l.new_content) continue;
    const scope = l.kind === "style" ? "company" : (l.scope ?? "agent");
    const agentId = scope === "agent" ? agent.id : null;
    let q = db().from("knowledge_docs").select("version").eq("company_id", companyId).eq("scope", scope).eq("section", l.section).order("version", { ascending: false }).limit(1);
    q = agentId ? q.eq("agent_id", agentId) : q.is("agent_id", null);
    const { data: last } = await q.maybeSingle();
    const { data: doc, error } = await db().from("knowledge_docs").insert({ company_id: companyId, scope, agent_id: agentId, section: l.section,
      version: (last?.version ?? 0) + 1, status: "draft", content: l.new_content, source: "owner", created_by: memberId }).select("id").single();
    if (error || !doc) continue;
    const { data } = await db().from("suggestions").insert({ company_id: companyId, kind: l.kind, title: l.title,
      payload: { doc_id: doc.id, section: l.section, scope, why: l.why, source: "test_feedback" }, evidence }).select("id").single();
    suggestions.push({ id: data!.id, kind: l.kind, title: l.title, why: l.why, detail: `Section "${l.section}" (${scope})` });
  }

  let scenarios = 0;
  for (const s of out.scenarios.slice(0, 6)) {
    if (!s.customer_messages?.length) continue;
    await db().from("test_scenarios").insert({ company_id: companyId, agent_id: agent.id, name: `Owner feedback: ${s.name}`.slice(0, 120),
      customer_messages: s.customer_messages.slice(0, 3), rubric: s.rubric, checks: {}, enabled: false, test_feedback_id: feedbackId });
    scenarios++;
  }

  await db().from("test_feedback").update({ status: "processed", result: { suggestion_ids: suggestions.map((s) => s.id), scenarios } }).eq("id", feedbackId);
  return { feedback_id: feedbackId, suggestions, scenarios };
}

/** Applies the lessons the owner approved (runs in the background; progress goes to test_feedback.result.apply).
 *  Official answers are added at once. Knowledge/style changes are tested together against every saved
 *  scenario and activated only if all pass. The feedback's own scenarios are then switched on, keeping
 *  only those the agent now passes, so they guard against the mistake coming back. */
export async function applyFeedback(companyId: string, memberId: string | null, feedbackId: string, suggestionIds: string[]) {
  const { data: fb } = await db().from("test_feedback").select("id, agent_id, result").eq("id", feedbackId).eq("company_id", companyId).single();
  if (!fb) throw new Error("not_found");
  const setApply = (apply: Record<string, unknown>) => db().from("test_feedback").update({ result: { ...(fb.result ?? {}), apply } }).eq("id", feedbackId);
  await setApply({ status: "running" });
  try {
    const { data: sugs } = await db().from("suggestions").select("*").eq("company_id", companyId).eq("status", "pending").in("id", suggestionIds);
    const results: { id: string; title: string; applied: boolean; message: string }[] = [];
    const now = () => new Date().toISOString();

    for (const s of (sugs ?? []).filter((x) => x.kind === "official_answer")) {
      const p = s.payload;
      const { data: oa } = await db().from("official_answers").insert({ company_id: companyId, scope: "agent", agent_id: p.agent_id, question: p.question, answer: p.answer, source: "owner" }).select("id").single();
      await db().from("suggestions").update({ status: "approved", decided_by: memberId, decided_at: now(), applied_ref: { official_answer_id: oa!.id } }).eq("id", s.id);
      results.push({ id: s.id, title: s.title, applied: true, message: "Official answer added" });
    }

    const kSugs = (sugs ?? []).filter((x) => x.kind !== "official_answer");
    if (kSugs.length) {
      const { data: docs } = await db().from("knowledge_docs").select("id, scope, section, content").in("id", kSugs.map((x) => x.payload.doc_id));
      const override = (docs ?? []).map((d) => ({ scope: d.scope, section: d.section, content: d.content }));
      const r = await runAllScenarios(companyId, fb.agent_id, { knowledge: "live", knowledge_override: override, context: "knowledge_activation" });
      const failed = r.results.filter((x) => !x.passed);
      for (const s of kSugs) {
        if (failed.length) { results.push({ id: s.id, title: s.title, applied: false, message: `Not applied: ${failed.map((f) => f.name).join(", ")} failed with this change` }); continue; }
        await db().rpc("activate_knowledge", { p_doc: s.payload.doc_id, p_member: memberId });
        await db().from("suggestions").update({ status: "approved", decided_by: memberId, decided_at: now(), applied_ref: { knowledge_doc_id: s.payload.doc_id } }).eq("id", s.id);
        results.push({ id: s.id, title: s.title, applied: true, message: "Knowledge updated" });
      }
    }

    // Regression scenarios from this feedback: keep the ones the agent now passes.
    const { data: mine } = await db().from("test_scenarios").update({ enabled: true }).eq("test_feedback_id", feedbackId).eq("company_id", companyId).select("id");
    let kept = 0;
    if (mine?.length) {
      const r = await runAllScenarios(companyId, fb.agent_id, { knowledge: "live", context: "manual", scenarioIds: mine.map((m) => m.id) });
      const bad = r.results.filter((x) => !x.passed).map((x) => x.scenario_id);
      if (bad.length) await db().from("test_scenarios").update({ enabled: false }).in("id", bad);
      kept = mine.length - bad.length;
    }
    await setApply({ status: "done", results, scenarios_kept: kept });
    return { results, scenarios_kept: kept };
  } catch (e) {
    await setApply({ status: "failed", error: (e as Error).message });
    throw e;
  }
}
