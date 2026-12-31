// One agent turn: load context, build the prompt, run the tool loop. No side effects outside the
// returned Effects (the orchestrator decides whether to send, draft or discard).
import { stageMode } from "../core/rules.ts";
import { db } from "../db.ts";
import type { TravelBoostProvider } from "../providers/travelboost.ts";
import { type ChatModel, type ContentBlock, type MessageParam, textOf, type ToolUseBlock, type Usage } from "./model.ts";
import { normalizeFlow } from "./close-flow.ts";
import { activeLessons, type Lesson, lessonsText } from "./lessons.ts";
import { type EnquiryForm, parseEnquiryForm } from "./enquiry-form.ts";
import { buildPrompt, finishedParts, splitReplies, type KnowledgeDoc, type StageMode, type TranscriptMessage } from "./prompt.ts";
import { pointsBack, repeatsEarlier } from "../core/quiet.ts";
import { type Effects, executeTool, newEffects, TOOL_DEFS, type ToolContext } from "./tools.ts";

export interface AgentRow {
  id: string; company_id: string; name: string; persona: string; team_id: string | null; mode: string; status: string;
  travelboost_product_ids: string[]; destination_keywords: string[]; description: string | null; default_staff_member_id: string | null;
  model_chat: string | null; close_sale_instructions: string; aftersales_instructions: string; destination: string | null;
  /** Close-sale flow settings (see close-flow.ts); empty means the balanced preset. */
  close_flow?: unknown;
  /** The general assistant: takes enquiries no destination assistant was matched to. */
  is_general?: boolean;
}

export interface TurnInput {
  model: ChatModel;
  modelName: string;
  tb: TravelBoostProvider;
  agent: AgentRow;
  conversation: { id: string; company_id: string; stage: string; booking_ref: string | null; trip_date: string | null; ai_summary: string | null; key_details: Record<string, unknown> };
  contact: { wa_id: string; name: string | null };
  transcript: TranscriptMessage[];
  labels: string[];
  staffName: string;
  /** Lessons override for "Try it" on the Train tab (live lessons plus one that is not saved yet). */
  lessons?: Lesson[];
  /** Sandbox only: official answers that are not saved yet, and saved ones to leave out. */
  officialTrial?: { add?: { question: string; answer: string }[]; without?: string[] };
  /** Knowledge override for the test bot (draft versions). */
  knowledge?: { company: KnowledgeDoc[]; agent: KnowledgeDoc[] };
/** Called with each finished message while the model is still writing the rest (at most the first three). Must not throw. */
  onPart?: (body: string) => Promise<void>;
  /** A question staff were alerted about and have not answered. Not set for a draft: staff may want one about that very question. */
  waitingStaff?: string | null;
  passports?: string | null;
  /** Sandbox only: the booking to pretend this customer has. */
  bookingStub?: ToolContext["bookingStub"];
  /** Asked between two steps: what the customer wrote meanwhile (answered in this same reply), or "stop" when the reply is no longer wanted. */
  onRound?: () => Promise<string[] | "stop">;
    extraUserInstruction?: string;
  maxToolRounds?: number;
  shortRules?: boolean;
}

export interface TurnResult {
  replies: string[];
  effects: Effects;
  usage: Usage;
  costUsd: number;
  model: string;
  stopReason: string | null;
  knowledgeVersions: Record<string, number>;
  officialAnswersShown: string[];
  /** How many of `replies` were already handed to onPart. */
  streamed: number;
}

export function agentDestination(a: AgentRow): string {
  return a.destination || a.destination_keywords[0] || a.name;
}

export async function activeKnowledge(companyId: string, agentId: string): Promise<{ company: KnowledgeDoc[]; agent: KnowledgeDoc[] }> {
  const { data } = await db().from("knowledge_docs").select("scope, agent_id, section, version, content")
    .eq("company_id", companyId).eq("status", "active").or(`scope.eq.company,agent_id.eq.${agentId}`).order("section");
  const rows = (data ?? []) as (KnowledgeDoc & { scope: string })[];
  return { company: rows.filter((r) => r.scope === "company"), agent: rows.filter((r) => r.scope === "agent") };
}

export async function itinerarySummary(companyId: string, agentId: string): Promise<string | null> {
  const { data } = await db().from("itineraries").select("travelboost_product_id, applies_to, extracted").eq("company_id", companyId)
    .eq("agent_id", agentId).eq("status", "active").order("created_at", { ascending: false }).limit(3);
  if (!data?.length) return null;
  return data.map((it) => {
    const ex = it.extracted ?? {};
    const days = (ex.days ?? []) as { day: number; route?: string; activities?: string[]; meals?: string[]; hotel?: string }[];
    return `Product ${it.travelboost_product_id} (${it.applies_to === "all" ? "all dates" : `dates ${JSON.stringify(it.applies_to)}`}):\n` +
      days.map((d) => `Day ${d.day}: ${d.route ?? ""} — ${(d.activities ?? []).join(", ")}${d.meals?.length ? ` · meals: ${d.meals.join(", ")}` : ""}${d.hotel ? ` · hotel: ${d.hotel}` : ""}`).join("\n") +
      (ex.included?.length ? `\nIncluded: ${ex.included.join(", ")}` : "") + (ex.not_included?.length ? `\nNot included: ${ex.not_included.join(", ")}` : "") +
      (ex.free_and_easy?.length ? `\nFree & easy: ${ex.free_and_easy.join(", ")}` : "");
  }).join("\n\n");
}

/** Who a chat can be passed to: other live assistants (not the general one) and the staff teams. */
export async function handoffTargets(companyId: string, agentId: string): Promise<{ others: { id: string; name: string; destination: string }[]; teams: string[] }> {
  const [{ data: agents }, { data: teams }] = await Promise.all([
    db().from("agents").select("id, name, destination, destination_keywords, is_general").eq("company_id", companyId).eq("status", "live").neq("id", agentId),
    db().from("teams").select("name").eq("company_id", companyId).order("name"),
  ]);
  return {
    others: (agents ?? []).filter((a: any) => !a.is_general).map((a: any) => ({ id: a.id, name: a.name, destination: a.destination || (a.destination_keywords ?? []).join(", ") || a.name })),
    teams: (teams ?? []).map((t: any) => t.name),
  };
}

/** Tools that only take notes or do something on the side. Text written next to them is the answer itself, not "one moment, I will check". */
const NOTE_TOOLS = new Set(["note_customer_signals", "set_label", "set_travellers", "set_trip_date", "set_main_package", "schedule_followup", "send_itinerary_pdf", "handover_to_staff"]);

/** The parts of a step that already belong to the reply. `tools` are the tools called in the same step. */
export function partsToKeep(said: string, tools: string[]): string[] {
  return tools.every((t) => NOTE_TOOLS.has(t)) ? splitReplies(said, 99) : finishedParts(said);
}

/** Puts the parts written before a tool call and the closing text together, without repeats and without "I answered above". */
export function joinParts(earlier: string[], finalText: string): string {
  if (!earlier.length) return finalText;
  const last = splitReplies(finalText, 99).filter((p) => !pointsBack(p));
  return [...earlier.filter((p, n) => !repeatsEarlier(p, [...last, ...earlier.slice(0, n)])), ...last].filter((x) => x.trim()).join("\n---\n");
}

export async function runAgentTurn(i: TurnInput): Promise<TurnResult> {
  const mode: StageMode = stageMode(i.conversation.stage) as StageMode;
  const knowledge = i.knowledge ?? await activeKnowledge(i.conversation.company_id, i.agent.id);
  const lastCustomer = [...i.transcript].reverse().filter((m) => m.direction === "in").slice(0, 3).map((m) => m.body ?? "").join(" ");
  const { data: oa } = await db().rpc("top_official_answers", { p_company: i.conversation.company_id, p_agent: i.agent.id, p_question: lastCustomer || "-", p_limit: 5 });
  const official = [...(i.officialTrial?.add ?? []).map((o) => ({ id: "trial", ...o })), ...((oa ?? []) as { id: string; question: string; answer: string }[]).filter((o) => !i.officialTrial?.without?.includes(o.id))];
  const handoff = await handoffTargets(i.conversation.company_id, i.agent.id);
  const prompt = buildPrompt({
    agent: {
      id: i.agent.id, name: i.agent.name, persona: i.agent.persona, destination: agentDestination(i.agent), product_ids: i.agent.travelboost_product_ids,
      close_sale_instructions: i.agent.close_sale_instructions, aftersales_instructions: i.agent.aftersales_instructions, close_flow: normalizeFlow(i.agent.close_flow),
    },
    mode,
    companyDocs: knowledge.company,
    agentDocs: knowledge.agent,
    itinerarySummary: await itinerarySummary(i.conversation.company_id, i.agent.id),
    lessons: lessonsText(i.lessons ?? await activeLessons(i.agent.id)),
    general: !!i.agent.is_general,
    others: handoff.others,
    teams: handoff.teams,
    officialAnswers: official,
    context: {
      now: new Date().toLocaleString("en-MY", { timeZone: "Asia/Kuala_Lumpur", dateStyle: "full", timeStyle: "short" }),
      customerName: i.contact.name, customerPhone: i.contact.wa_id, stage: i.conversation.stage, labels: i.labels,
      booking: i.conversation.booking_ref, previousSummary: i.conversation.ai_summary, staffName: i.staffName,
      tripDate: i.conversation.trip_date, keyDetails: i.conversation.key_details ?? {},
      waitingStaff: i.waitingStaff ?? null, passports: i.passports ?? null,
    },
    transcript: i.transcript,
    extraUserInstruction: i.extraUserInstruction,
    shortRules: i.shortRules,
    enquiry: latestEnquiry(i.transcript) ?? ((i.conversation.key_details as { enquiry?: EnquiryForm } | null)?.enquiry ?? null),
  });

  const effects = newEffects();
  // Keep the landing-page form with the chat, so it is still known when the message scrolls out of the transcript.
  const form = latestEnquiry(i.transcript);
  if (form) effects.keyDetails = { ...effects.keyDetails, enquiry: form };
  const usage: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let cost = 0, model = i.modelName, stopReason: string | null = null, finalText = "";
  const messages: MessageParam[] = [...prompt.messages];
  const ctx = {
    companyId: i.conversation.company_id, conversation: i.conversation, contact: i.contact, tb: i.tb, bookingStub: i.bookingStub, effects,
    agent: { id: i.agent.id, name: i.agent.name, travelboost_product_ids: i.agent.travelboost_product_ids, destination: agentDestination(i.agent) },
  };

  let streamed = 0;
  // A reply written in the same step as a tool call (for example together with note_customer_signals). If the model then
  // ends its turn with nothing more to say, that text is the reply; without this the customer would get no answer at all.
  let withTools = { text: "", emitted: 0 };
  // Without streaming nothing has gone out yet: what was written before a tool call still belongs to the reply. Only parts
  // closed with "---" used to count, so an answer written next to a note was lost and the customer read "saya dah jawab di atas".
  const earlier: string[] = [];
  for (let round = 0; round < (i.maxToolRounds ?? 6); round++) {
    // Streaming: a message is finished once its "---" separator has arrived, so it can go out while the next one is written.
    let buf = "", emitted = 0, chain: Promise<void> = Promise.resolve();
    const onText = i.onPart ? (delta: string) => {
      buf += delta;
      const done = finishedParts(buf);
      while (emitted < Math.min(done.length, 3)) {
        const part = done[emitted++];
        chain = chain.then(() => i.onPart!(part)).catch(() => {});
      }
    } : undefined;
    const res = await i.model.call({ purpose: "agent", model: i.modelName, system: prompt.system, messages, tools: TOOL_DEFS, maxTokens: 8000, effort: "low", cacheConversation: true, ...(onText ? { onText } : {}) });
    await chain;
    for (const k of Object.keys(usage) as (keyof Usage)[]) usage[k] += res.usage[k];
    cost += res.costUsd;
    model = res.model;
    stopReason = res.stopReason;
    if (res.stopReason === "refusal") {
      effects.handover = { reason: "The AI model declined to answer this message", summary: "Model refusal; staff should read the chat." };
      finalText = "Baik cik, saya minta staf kami sambung dalam chat ini. Staf akan balas secepat mungkin.";
      break;
    }
    const uses = res.content.filter((b): b is ToolUseBlock => b.type === "tool_use");
    if (!uses.length || res.stopReason !== "tool_use") {
      finalText = textOf(res.content);
      // Only count what matches the final split, so nothing is sent twice or skipped.
      const all = splitReplies(finalText);
      streamed = Math.min(emitted, all.length);
      break;
    }
    const said = textOf(res.content);
    if (said.trim()) withTools = { text: said, emitted };
    if (!i.onPart) earlier.push(...partsToKeep(said, uses.map((u) => u.name)));
    messages.push({ role: "assistant", content: res.content } as unknown as MessageParam);
    const results = [];
    for (const u of uses) {
      let out: unknown;
      try {
        out = await executeTool(u.name, u.input, ctx);
      } catch (e) {
        out = { error: (e as Error).message };
      }
      results.push({ type: "tool_result" as const, tool_use_id: u.id, content: JSON.stringify(out) });
    }
    const news = i.onRound ? await i.onRound().catch(() => [] as string[]) : [];
    if (news === "stop") { stopReason = "interrupted"; break; }
    messages.push({ role: "user", content: news.length ? [...results, { type: "text" as const, text: news.join("\n") }] : results });
    if (news.length) {
      const { data: more } = await db().rpc("top_official_answers", { p_company: i.conversation.company_id, p_agent: i.agent.id, p_question: news.join(" "), p_limit: 3 });
      const fresh = ((more ?? []) as typeof official).filter((o) => !official.some((x) => x.id === o.id));
      messages.push({ role: "system", content: `The customer wrote the message above while you were working. Answer it together with what they asked before, in one reply.${fresh.length ? `\nOFFICIAL ANSWERS that may apply:\n${fresh.map((o) => `- Q: ${o.question}\n  A: ${o.answer}`).join("\n")}` : ""}` } as MessageParam);
    }
  }

  if (!finalText.trim() && withTools.text.trim() && stopReason !== "refusal") {
    finalText = withTools.text;
    streamed = Math.min(withTools.emitted, splitReplies(finalText).length);
  }
  if (stopReason !== "refusal") finalText = joinParts(earlier, finalText);
  const versions: Record<string, number> = {};
  for (const d of [...knowledge.company, ...knowledge.agent]) versions[d.section] = d.version;
  if (effects.officialAnswerId) await db().rpc("bump_official_answer", { p_id: effects.officialAnswerId });
  return {
    replies: splitReplies(finalText), effects, usage, costUsd: cost, model, stopReason, knowledgeVersions: versions,
    officialAnswersShown: official.map((o) => o.question),
    streamed,
  };
}

export type { ContentBlock };

/** The most recent landing-page enquiry form among the customer's messages. */
export function latestEnquiry(t: { direction: string; body: string | null }[]): EnquiryForm | null {
  for (let n = t.length - 1; n >= 0; n--) {
    if (t[n].direction !== "in") continue;
    const f = parseEnquiryForm(t[n].body);
    if (f) return f;
  }
  return null;
}
