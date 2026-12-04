// Lessons: what the owner taught an agent, mostly taken from real chats ("when the customer says X,
// reply like Y") plus short rules. Shown to the model as guidance for style and content; the hard
// rules always win. Edited in AI Team → agent → Train, or with "Teach" on a message in the Inbox.
import { db } from "../db.ts";
import { jsonOf, modelFor } from "./model.ts";
import { modelName } from "./orchestrator.ts";

export const SITUATIONS = ["greeting", "price", "dates", "hesitating", "closing", "after_sales", "other"] as const;
export type Situation = typeof SITUATIONS[number];
export const MAX_LIVE = 40;

export interface Lesson { kind: "example" | "rule"; situation: Situation; customer_text: string | null; reply_text: string }

const clean = (s: unknown, max: number) => String(s ?? "").replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);

export function normalizeLesson(raw: any): Lesson {
  const kind = raw?.kind === "rule" ? "rule" : "example";
  const situation = (SITUATIONS as readonly string[]).includes(raw?.situation) ? raw.situation as Situation : "other";
  const reply_text = clean(raw?.reply_text, 900).replace(/^\*[^*\n]+\*\n/, ""); // drop a "*Pembantu AI · X*" signature copied from a chat
  const customer_text = kind === "example" ? clean(raw?.customer_text, 400) : null;
  if (!reply_text) throw new Error(kind === "rule" ? "Write the rule first." : "Write the reply first.");
  if (kind === "example" && !customer_text) throw new Error("Write what the customer says first.");
  return { kind, situation, customer_text, reply_text };
}

/** The block added to the agent's prompt. */
export function lessonsText(lessons: Lesson[]): string {
  if (!lessons.length) return "";
  const rules = lessons.filter((l) => l.kind === "rule");
  const examples = lessons.filter((l) => l.kind === "example");
  return [
    "# TAUGHT BY THE OWNER (from real chats)",
    "Follow these for wording, tone and what to include. Adapt them to the customer and to the live dates, prices and seats from the tools; never copy a date, price or seat count from an example. If one conflicts with a HARD RULE, the hard rule wins.",
    rules.length ? `Rules:\n${rules.map((r) => `- ${r.reply_text}`).join("\n")}` : "",
    examples.length ? `Examples (a similar question gets a similar answer):\n${examples.map((e) => `- Customer: "${e.customer_text}"\n  Reply: "${e.reply_text.replace(/\n/g, " / ")}"`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
}

export async function activeLessons(agentId: string): Promise<Lesson[]> {
  const { data } = await db().from("agent_lessons").select("kind, situation, customer_text, reply_text").eq("agent_id", agentId).eq("status", "live").order("created_at").limit(MAX_LIVE);
  return (data ?? []) as Lesson[];
}

/** A lesson must not teach the bot to break a hard rule. Small model, a few seconds; no verdict means it passes. */
export async function checkLesson(companyId: string, l: Lesson): Promise<{ ok: boolean; reason?: string }> {
  const model = await modelFor(companyId);
  if (!model || model.mode === "mock") return { ok: true };
  const { data: co } = await db().from("companies").select("settings").eq("id", companyId).single();
  const res = await model.call({
    purpose: "judge", model: modelName(co?.settings ?? {}, "judge"), maxTokens: 300, effort: "low",
    system: [{ type: "text", text: `You review one lesson an owner wants to teach a WhatsApp travel-sales bot. Reject it ONLY if following it would make the bot do one of these:
1. promise a discount, a refund or a free upgrade;
2. say a date is full ("penuh") or sold out;
3. pressure the customer with urgency ("cepat", "sebelum habis", "seat terhad", "last chance");
4. state a fixed price, date or seat count as always true (those come live from the CRM), or give a bank account number;
5. pretend to be a human or deny being an AI;
6. mention rain, monsoon or bad weather;
7. use Indonesian words (silakan, bisa, Bapak, Ibu) or "anda".
Mentioning the deposit amount, what is included, hotels, or how to pay in general is fine. When unsure, accept. Answer JSON only.` }],
    messages: [{ role: "user", content: l.kind === "rule" ? `RULE: ${l.reply_text}` : `CUSTOMER SAYS: ${l.customer_text}\nBOT SHOULD REPLY: ${l.reply_text}` }],
    jsonSchema: { type: "object", additionalProperties: false, required: ["ok", "reason"], properties: { ok: { type: "boolean" }, reason: { type: "string", description: "One short sentence for the owner, in English. Empty when ok." } } },
  });
  const j = jsonOf<{ ok: boolean; reason: string }>(res.content);
  return j && j.ok === false ? { ok: false, reason: j.reason || "It conflicts with a fixed rule." } : { ok: true };
}

export async function saveLesson(companyId: string, memberId: string | null, agentId: string, raw: any, source: { kind: "manual" | "inbox"; message_id?: string | null }) {
  const { data: agent } = await db().from("agents").select("id").eq("id", agentId).eq("company_id", companyId).maybeSingle();
  if (!agent) throw new Error("agent_not_found");
  const lesson = normalizeLesson(raw);
  const { count } = await db().from("agent_lessons").select("id", { count: "exact", head: true }).eq("agent_id", agentId).eq("status", "live");
  if ((count ?? 0) >= MAX_LIVE) throw new Error(`This agent already has ${MAX_LIVE} live lessons. Switch one off first.`);
  const verdict = await checkLesson(companyId, lesson);
  if (!verdict.ok) return { saved: false as const, reason: verdict.reason! };
  const { data, error } = await db().from("agent_lessons").insert({
    company_id: companyId, agent_id: agentId, ...lesson, status: "live", source: source.kind, source_message_id: source.message_id ?? null, created_by: memberId,
  }).select("id").single();
  if (error) throw new Error(error.message);
  return { saved: true as const, id: data.id as string };
}
