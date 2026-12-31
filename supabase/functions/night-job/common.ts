// What every part of the night job shares: the day it reads, the model it asks, and how a proposal is saved.
import { db } from "../_shared/db.ts";
import { jsonOf, type ChatModel } from "../_shared/ai/model.ts";
import { addClaudeSpend, modelName } from "../_shared/ai/orchestrator.ts";
import { sameMessage } from "../_shared/ai/prompt.ts";

export interface Ctx { companyId: string; reportId: string; reportDate: string; from: string; to: string; settings: Record<string, any>; model: ChatModel | null }

export interface DayMessage { direction: string; sender_type: string; body: string | null; status: string; error_code: string | null; created_at: string; type: string }
export interface DayChat { id: string; agent_id: string | null; team_id: string | null; stage: string; needs_staff_reason: string | null; messages: DayMessage[] }

/** One question to the night model, answered as JSON. A system part marked `cache` is read once and reused by the calls after it. */
export async function opus<T>(ctx: Ctx, system: string | { text: string; cache?: boolean }[], user: string, schema: Record<string, unknown>): Promise<T | null> {
  if (!ctx.model || ctx.model.mode === "mock") return null;
  const res = await ctx.model.call({ purpose: "night", model: modelName(ctx.settings, "night"), maxTokens: 16000, effort: "high", system: (typeof system === "string" ? [{ text: system } as { text: string; cache?: boolean }] : system).map((x) => ({ type: "text" as const, text: x.text, ...(x.cache ? { cache_control: { type: "ephemeral" as const } } : {}) })), messages: [{ role: "user", content: user }], jsonSchema: schema });
  await addClaudeSpend(ctx.companyId, res.costUsd);
  await db().from("ai_runs").insert({ company_id: ctx.companyId, purpose: "night_job", model: res.model, input_tokens: res.usage.input, output_tokens: res.usage.output, cache_read_tokens: res.usage.cacheRead, cost: res.costUsd, decision: "none" });
  return jsonOf<T>(res.content);
}

export async function suggest(ctx: Ctx, s: { kind: string; title: string; payload: Record<string, unknown>; evidence?: unknown[]; team_id?: string | null; auto_applied?: boolean; status?: string; applied_ref?: unknown }) {
  // The same finding night after night stays ONE open suggestion (moved to tonight's report), not a new row each night.
  const plain = !s.auto_applied && (!s.status || s.status === "pending");
  const { data: open } = plain ? await db().from("suggestions").select("id, payload").eq("company_id", ctx.companyId).eq("kind", s.kind).eq("title", s.title).eq("status", "pending").limit(1) : { data: null };
  if (open?.length) {
    const nights = Number((open[0].payload as any)?.nights ?? 1) + 1;
    await db().from("suggestions").update({ night_report_id: ctx.reportId, payload: { ...(s.payload as object), nights }, evidence: s.evidence ?? [] }).eq("id", open[0].id);
    return open[0].id as string;
  }
  const { data } = await db().from("suggestions").insert({ company_id: ctx.companyId, night_report_id: ctx.reportId, ...s, evidence: s.evidence ?? [] }).select("id").single();
  return data?.id as string;
}

const dayMessages = (ctx: Ctx, senderType: "ai" | "staff") => db().from("messages").select("conversation_id").eq("company_id", ctx.companyId).eq("sender_type", senderType)
  .gte("created_at", ctx.from).lt("created_at", ctx.to).neq("type", "event").neq("type", "tool").eq("is_internal_note", false).order("created_at").order("id");

/** Runs jobs a few at a time and starts none after the deadline. Returns how many ran. */
export async function pool<T>(jobs: T[], size: number, until: number, run: (job: T) => Promise<void>): Promise<number> {
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < jobs.length && Date.now() < until) { const job = jobs[next++]; await run(job); done++; }
  }));
  return done;
}

export async function chatsOfDay(ctx: Ctx, senderType: "ai" | "staff") {
  const { data: msgs } = await dayMessages(ctx, senderType).range(0, 999);
  let page = msgs ?? [];
  const all = [...page];
  // The database hands out 1,000 rows at a time; a busy day has more.
  for (let at = page.length; page.length === 1000; at += 1000) {
    page = (await dayMessages(ctx, senderType).range(at, at + 999)).data ?? [];
    all.push(...page);
  }
  const ids = [...new Set(all.map((m) => m.conversation_id as string))];
  const out: DayChat[] = [];
  await pool(ids, 8, Infinity, async (id) => {
    const { data: c } = await db().from("conversations").select("id, agent_id, team_id, stage, needs_staff_reason").eq("id", id).single();
    const { data: m } = await db().from("messages").select("direction, sender_type, body, status, error_code, created_at, type").eq("conversation_id", id)
      .eq("is_internal_note", false).gte("created_at", ctx.from).lt("created_at", ctx.to).order("created_at");
    if (c) out.push({ ...c, messages: m ?? [] });
  });
  return out;
}

export const strip = (b: string | null) => (b ?? "").replace(/^\*[^*\n]+\*\n/, "");

export const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
/** The same question in other words, or word for word (short questions are compared exactly). */
export function sameQuestion(a: string, b: string): boolean { return norm(a) === norm(b) || sameMessage(a, b); }
