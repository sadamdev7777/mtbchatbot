// Test bot sandbox (7.7): chat as a customer against the draft or live version of an agent.
// Nothing is sent to WhatsApp and nothing is written to TravelBoost (seat locks are faked).
import { withoutHandoverTalk } from "../core/silent.ts";
import { db } from "../db.ts";
import type { TravelBoostProvider } from "../providers/travelboost.ts";
import { travelBoostFor } from "../providers/travelboost.ts";
import type { ToolContext } from "./tools.ts";
import { TravelCrmSource } from "../providers/travelcrm.ts";
import { activeKnowledge, type AgentRow, runAgentTurn, type TurnResult } from "./agent.ts";
import { activeLessons, normalizeLesson } from "./lessons.ts";
import { modelFor } from "./model.ts";
import { modelName } from "./orchestrator.ts";
import { type KnowledgeDoc, mergeReplies, type TranscriptMessage } from "./prompt.ts";
import { attachImages } from "./images.ts";

export interface SandboxInput {
  agent_id: string;
  /** Previous turns plus the new customer message at the end. */
  /** media_path: a picture already in this company's media storage, to test what the agent makes of it. */
  messages: { role: "customer" | "bot"; text: string; media_path?: string; media_mime?: string; /** What the customer replied to, as describeQuote writes it. */ quoted?: string }[];
  knowledge?: "live" | "draft";
  stage?: string;
  /** Override knowledge (e.g. a proposed change from the night job). */
  knowledge_override?: { scope: "company" | "agent"; section: string; content: string }[];
  /** Try one lesson that is not saved yet (AI Team → Train → Try it); it is added to the live ones. */
  lesson_override?: unknown;
  /** Try official answers that are not saved yet, and leave out saved ones they would replace. */
  official_override?: { question: string; answer: string }[];
  official_exclude?: string[];
  /** Try a close-sale flow that is not saved yet (AI Team → Close sale → Try it). */
  close_flow_override?: unknown;
  /** Use this catalogue instead of live data (scenarios: the package's real dates with known seat counts). */
  catalogue?: TravelBoostProvider;
  /** Try another model (model trials); customers keep the one in the settings. */
  model_override?: string;
  short_rules?: boolean;
  /** Try a chat in which staff still owe the customer an answer to this question. */
  waiting_staff?: string;
  /** Pretend this many passports are in (after sales). */
  passports?: string;
  /** Pretend this customer has this booking (find_booking). */
  booking_stub?: ToolContext["bookingStub"];
}

export interface SandboxResult {
  replies: string[];
  handover: { reason: string; summary: string; person_only?: boolean } | null;
  what_bot_saw: {
    knowledge: "live" | "draft"; knowledge_versions: Record<string, number>; official_answers: string[]; stop_reason?: string | null; hidden?: string[]; not_customer?: unknown;
    tools: { name: string; input: unknown; summary: string; ms: number }[]; rows_shown: number; reply_ms: number;
    labels: { group: string; name: string; reason: string }[]; model: string; cost_usd: number;
  };
}

/** Read-only TravelBoost: searches are live, lock links are fake. */
function readOnly(tb: TravelBoostProvider, formLinks: boolean): TravelBoostProvider {
  return {
    mode: tb.mode,
    searchProducts: (q) => tb.searchProducts(q),
    getProduct: (id) => tb.getProduct(id),
    ...(tb.listPackages ? { listPackages: () => tb.listPackages!() } : {}),
    ...(tb.itineraryForDate ? { itineraryForDate: (id: string) => tb.itineraryForDate!(id) } : {}),
    ...(tb.toursOf ? { toursOf: (id: string) => tb.toursOf!(id) } : {}),
    findCustomer: (p) => tb.findCustomer(p),
    getBooking: (id) => tb.getBooking(id),
    getInvoice: (id) => tb.getInvoice(id),
    // TravelCRM's link is only a booking form (reading it changes nothing), so show the real one;
    // TravelBoost locks seats, so that one is faked.
    createLockLink: (i) => formLinks ? tb.createLockLink(i)
      : Promise.resolve({ url: `https://travelboost.test/lock/SANDBOX-${i.group_id}`, expires_at: new Date(Date.now() + 86400000).toISOString(), lock_id: "SANDBOX", kind: "hold" as const }),
    recordPayment: () => Promise.reject(new Error("sandbox: payments are disabled")),
    updatePassengers: () => Promise.reject(new Error("sandbox: updates are disabled")),
  };
}

async function draftKnowledge(companyId: string, agentId: string): Promise<{ company: KnowledgeDoc[]; agent: KnowledgeDoc[] }> {
  const live = await activeKnowledge(companyId, agentId);
  const { data } = await db().from("knowledge_docs").select("scope, section, version, content, status").eq("company_id", companyId)
    .eq("status", "draft").or(`scope.eq.company,agent_id.eq.${agentId}`).order("version", { ascending: false });
  const pick = (scope: string, base: KnowledgeDoc[]) => {
    const out = new Map(base.map((d) => [d.section, d]));
    for (const d of (data ?? []).filter((x) => x.scope === scope)) {
      const cur = out.get(d.section);
      if (!cur || d.version > cur.version) out.set(d.section, { section: d.section, version: d.version, content: d.content });
    }
    return [...out.values()];
  };
  return { company: pick("company", live.company), agent: pick("agent", live.agent) };
}

export async function sandboxTurn(companyId: string, input: SandboxInput): Promise<SandboxResult> {
  const { data: agent } = await db().from("agents").select("*").eq("id", input.agent_id).eq("company_id", companyId).single() as { data: AgentRow | null };
  if (!agent) throw new Error("agent_not_found");
  if (input.close_flow_override !== undefined) agent.close_flow = input.close_flow_override;
  const model = await modelFor(companyId);
  if (!model) throw new Error("Claude is not connected: the test bot needs the Claude API (or MOCK_PROVIDERS in development).");
  const { data: company } = await db().from("companies").select("settings").eq("id", companyId).single();
  const kind = input.knowledge ?? "live";
  let knowledge = kind === "draft" ? await draftKnowledge(companyId, agent.id) : await activeKnowledge(companyId, agent.id);
  for (const o of input.knowledge_override ?? []) {
    const list = o.scope === "company" ? knowledge.company : knowledge.agent;
    const next = list.filter((d) => d.section !== o.section).concat({ section: o.section, version: 0, content: o.content });
    knowledge = o.scope === "company" ? { ...knowledge, company: next } : { ...knowledge, agent: next };
  }
  const now = Date.now();
  const transcript: TranscriptMessage[] = input.messages.map((m, i) => ({
    direction: m.role === "customer" ? "in" : "out", sender_type: m.role === "customer" ? "customer" : "ai", body: m.text || null,
    type: m.role === "customer" && m.media_path ? "image" : "text", quoted: m.quoted ?? null, media_path: m.media_path ?? null, media_mime: m.media_mime ?? (m.media_path ? "image/jpeg" : null),
    created_at: new Date(now - (input.messages.length - i) * 1000).toISOString(),
  }));
  await attachImages(transcript, companyId);
  const started = Date.now();
  const live = await travelBoostFor(companyId);
  const turn: TurnResult = await runAgentTurn({
    model, modelName: input.model_override ?? modelName(company?.settings ?? {}, "chat", agent.model_chat), tb: readOnly(input.catalogue ?? live, live instanceof TravelCrmSource), agent,
    conversation: { id: "00000000-0000-0000-0000-000000000000", company_id: companyId, stage: input.stage ?? "lead", booking_ref: null, trip_date: null, ai_summary: null, key_details: {} },
    contact: { wa_id: "60100000000", name: "Pelanggan Ujian" }, transcript, waitingStaff: input.waiting_staff ?? null, passports: input.passports ?? null, bookingStub: input.booking_stub ?? { bookings: [] }, labels: [], staffName: "Staf MTB", knowledge, shortRules: input.short_rules ?? !!company?.settings?.short_rules,
    ...(input.official_override || input.official_exclude ? { officialTrial: { add: input.official_override, without: input.official_exclude } } : {}),
    ...(input.lesson_override ? { lessons: [...await activeLessons(agent.id), normalizeLesson(input.lesson_override)] } : {}),
  });
  return {
    // As the customer would get them: "staff will reply" lines are never sent.
    replies: ((r: string[]) => company?.settings?.one_message === true ? mergeReplies(r) : r)(turn.replies.map(withoutHandoverTalk).filter(Boolean)),
    handover: turn.effects.handover ?? null,
    what_bot_saw: {
      knowledge: kind, knowledge_versions: turn.knowledgeVersions, official_answers: turn.officialAnswersShown, tools: turn.effects.toolCalls, stop_reason: turn.stopReason,
      hidden: turn.replies.filter((r) => withoutHandoverTalk(r) !== r.trim()), not_customer: turn.effects.notCustomer ?? null,
      rows_shown: (turn.effects.seatData?.rows as unknown[] | undefined)?.length ?? 0, reply_ms: Date.now() - started,
      labels: turn.effects.labels, model: turn.model, cost_usd: turn.costUsd,
    },
  };
}
