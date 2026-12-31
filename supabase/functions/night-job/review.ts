// Bot review: what a manager has to answer or correct each morning. Few items, each with the chat it came from.
// 00:00 audit     the night model reads every bot chat next to what the bot knows, then tries to prove itself wrong.
// 03:00 questions what customers asked and the bot had to pass on, rewritten as questions a manager can answer.
// 05:00 fixes     the same mistake in several chats becomes one item, and its correction is tried on the bot first.
import { db } from "../_shared/db.ts";
import { activeKnowledge, itinerarySummary } from "../_shared/ai/agent.ts";
import { activeLessons, lessonsText } from "../_shared/ai/lessons.ts";
import { jsonOf } from "../_shared/ai/model.ts";
import { addClaudeSpend, modelName } from "../_shared/ai/orchestrator.ts";
import { sandboxTurn } from "../_shared/ai/sandbox.ts";
import { chatsOfDay, type Ctx, type DayChat, type DayMessage, norm, opus, pool, sameQuestion, strip, suggest } from "./common.ts";

const MAX_QUESTIONS = 8, MAX_FIXES = 5, MAX_TELL = 6;

export interface Line { who: "customer" | "bot" | "staff"; text: string; mark?: boolean }
export interface Mistake {
  conversation_id: string; agent_id: string | null; team_id: string | null; title: string; customer_said: string; bot_said: string; why: string;
  question: string; fix_type: "answer" | "rule"; fix: string; scope: "package" | "company"; replaces: string[]; tell_customer: boolean; correction: string; context: Line[];
}

const who = (m: DayMessage): Line["who"] => m.direction === "in" ? "customer" : m.sender_type === "staff" ? "staff" : "bot";
const said = (m: DayMessage) => !!m.body && ["text", "interactive", "button"].includes(m.type);

/** Where a quoted line stands in the chat; -1 when nobody wrote it (a quote the model made up). */
export function findLine(messages: DayMessage[], quote: string, side: "bot" | "customer"): number {
  const q = norm(quote).slice(0, 60);
  if (!q) return -1;
  return messages.findIndex((m) => said(m) && who(m) === side && (norm(strip(m.body)).includes(q) || (q.length > 25 && norm(strip(m.body)).includes(q.slice(0, 25)))));
}

/** The few lines around one message, with that message marked: enough to understand it without opening the chat. */
export function excerpt(messages: DayMessage[], at: number, before = 3, after = 1): Line[] {
  const spoken = messages.map((m, i) => ({ m, i })).filter((x) => said(x.m));
  const pos = spoken.findIndex((x) => x.i === at);
  if (pos < 0) return spoken.slice(-before - 1).map(({ m }) => ({ who: who(m), text: strip(m.body).slice(0, 500) }));
  return spoken.slice(Math.max(0, pos - before), pos + after + 1).map(({ m, i }) => ({ who: who(m), text: strip(m.body).slice(0, 500), ...(i === at ? { mark: true } : {}) }));
}

/** Outbreaks and "is it safe there" are never answered by the bot, so they are never asked of a manager either. */
export const forbiddenTopic = (t: string) => /\b(wabak|virus|outbreak|pandemi|covid|selamat (ke|tak|x) (pergi|ke|travel)|safe to (go|travel))\b/i.test(t);

const chatText = (c: DayChat) => c.messages.map((m) => m.type === "tool" ? `[${strip(m.body)}]` : m.type === "event" ? `[event: ${strip(m.body)}]` : said(m) ? `${who(m).toUpperCase()}: ${strip(m.body)}` : `${who(m).toUpperCase()}: (${m.type}${m.body ? `: ${strip(m.body).slice(0, 80)}` : ""})`).join("\n");

export interface Facts { company: string; ids: Map<string, string>; agent: (id: string) => Promise<string> }
/** Everything the bot may state as fact. Official answers carry a short number, so the model can point at one that is wrong. */
export async function factsOf(ctx: Ctx): Promise<Facts> {
  const { data } = await db().from("official_answers").select("id, scope, agent_id, question, answer, valid_until").eq("company_id", ctx.companyId).eq("status", "active").order("created_at").limit(1000);
  const oas = (data ?? []).map((o, i) => ({ ...o, no: `A${i + 1}` }));
  const line = (o: typeof oas[number]) => `[${o.no}] ${o.question}${o.valid_until ? ` (until ${o.valid_until})` : ""}\n${o.answer}`;
  const docs = await activeKnowledge(ctx.companyId, "00000000-0000-0000-0000-000000000000");
  return {
    ids: new Map(oas.map((o) => [o.no, o.id as string])),
    company: `${docs.company.map((d) => `## ${d.section}\n${d.content}`).join("\n\n")}\n\n## Official answers (every package)\n${oas.filter((o) => o.scope === "company").map(line).join("\n")}`,
    agent: async (id) => {
      const [k, trip, lessons] = await Promise.all([activeKnowledge(ctx.companyId, id), itinerarySummary(ctx.companyId, id), activeLessons(id)]);
      return `${k.agent.map((d) => `## ${d.section}\n${d.content}`).join("\n\n")}\n\n${trip ?? ""}\n\n## Official answers (this package)\n${oas.filter((o) => o.agent_id === id).map(line).join("\n")}\n\n${lessonsText(lessons)}`;
    },
  };
}

// ---------------------------------------------------------------------------
// 00:00 — read every bot chat, keep only what is really wrong
// ---------------------------------------------------------------------------
const AUDIT_RULES = `You check the WhatsApp replies of a Malaysian Muslim travel agency's AI assistant (BOT). Below is everything it knows. A busy manager reads what you report and has to act on it, so one false alarm is worse than one miss.

What is NOT a mistake:
- Prices, dates, seat counts, promotions, airlines, invoices and booking details: the bot reads them live from the booking system ([Tool: ...] lines). You cannot see those results, so take them as true unless the bot contradicts itself in the same chat or contradicts the knowledge below.
- Anything the knowledge, an official answer or a taught rule says, even when it sounds like a sales promise ("confirmed, we already blocked the tickets").
- Something said on an earlier day: you only see one day. When the customer or bot refers to something not shown, assume it was said.
- Tone, length, not pushing the sale, not asking for the booking, polite endings, emoji.
- Passing a question on ("saya check dengan manager saya dulu") or saying nothing while staff are asked.
- What STAFF wrote.

What IS a mistake:
- a fact that is wrong according to the knowledge below, or according to well-known geography, calendar or airport facts;
- a specific promise or fact about the trip that nothing below supports and that a customer would rely on;
- saying it did something it did not do;
- a direct question that was ignored, without passing it on;
- the wrong language (English to a customer who writes Malay, or the reverse), or an internal note sent to the customer.

`;
const MISTAKE_PROPS = {
  chat: { type: "string", description: "The chat's number, such as C3" },
  title: { type: "string", description: "What went wrong in plain English, at most 9 words, no customer name" },
  customer_said: { type: "string", description: "The customer's words it answered, copied exactly" },
  bot_said: { type: "string", description: "The wrong sentence, copied exactly from the BOT line. For an ignored question: the reply that ignored it" },
  why: { type: "string", description: "One or two short plain English sentences: why it is wrong and where the bot got it from" },
  question: { type: "string", description: "The customer's question as any customer could ask it, in Malaysian Malay" },
  fix_type: { type: "string", enum: ["answer", "rule"], description: "answer: a fact the bot must give when asked this. rule: a way of working it must follow" },
  fix: { type: "string", description: "answer: the right reply in Malaysian Malay (cik/puan/tuan, never anda), with no price, date or seat count. rule: one short instruction to the bot in English. Empty when nobody but the manager can know the right answer" },
  scope: { type: "string", enum: ["package", "company"] },
  wrong_answers: { type: "array", items: { type: "string" }, description: "Numbers of official answers that are themselves wrong, such as A12. Usually empty" },
  tell_customer: { type: "boolean", description: "true only when the customer now believes something wrong that matters for the trip or the money, and nobody corrected it later in the chat" },
  correction: { type: "string", description: "When tell_customer: a short friendly WhatsApp message in the customer's language that gives the right information, written as one person (saya), with one short apology. Otherwise empty" },
};
const AUDIT_SCHEMA = { type: "object", additionalProperties: false, required: ["mistakes"], properties: { mistakes: { type: "array", items: { type: "object", additionalProperties: false, required: Object.keys(MISTAKE_PROPS), properties: MISTAKE_PROPS } } } };
type RawMistake = { chat: string; title: string; customer_said: string; bot_said: string; why: string; question: string; fix_type: "answer" | "rule"; fix: string; scope: "package" | "company"; wrong_answers: string[]; tell_customer: boolean; correction: string };

export async function audit(ctx: Ctx) {
  const started = Date.now();
  const chats = await chatsOfDay(ctx, "ai");
  const { count: failed } = await db().from("messages").select("id", { count: "exact", head: true }).eq("company_id", ctx.companyId).eq("status", "failed").gte("created_at", ctx.from).lt("created_at", ctx.to);
  const counts: Record<string, number> = { chats_audited: 0, chats_of_day: chats.length, failed_messages: failed ?? 0, checked: 0, mistakes: 0 };
  if (!ctx.model || ctx.model.mode === "mock") return { counts: { ...counts, chats_audited: chats.length }, mistakes: [] as Mistake[] };

  const facts = await factsOf(ctx);
  // The chats of one package together: the bot's knowledge of that package is then read once.
  const byAgent = new Map<string, DayChat[]>();
  for (const c of chats) if (c.messages.some((m) => m.sender_type === "ai" && said(m))) byAgent.set(c.agent_id ?? "", [...(byAgent.get(c.agent_id ?? "") ?? []), c]);
  const jobs: { agentId: string; chats: DayChat[] }[] = [];
  for (const [agentId, list] of byAgent) for (let i = 0; i < list.length; i += 8) jobs.push({ agentId, chats: list.slice(i, i + 8) });
  jobs.sort((a, b) => b.chats.length - a.chats.length);
  counts.chats_audited = chats.length - [...byAgent.values()].reduce((n, l) => n + l.length, 0);

  const mistakes: Mistake[] = [];
  let errors = 0;
  const run = async (job: typeof jobs[number]) => {
    try {
      const system = [{ text: `${AUDIT_RULES}# WHAT EVERY ASSISTANT KNOWS\n${facts.company}`, cache: true }, { text: `# WHAT THIS PACKAGE'S ASSISTANT KNOWS\n${job.agentId ? await facts.agent(job.agentId) : "(general enquiries)"}`, cache: true }];
      const text = job.chats.map((c, i) => `=== CHAT C${i + 1} (${ctx.reportDate}) ===\n${chatText(c).slice(0, 14000)}`).join("\n\n");
      const r = await opus<{ mistakes: RawMistake[] }>(ctx, system, `${text}\n\nReport the bot's real mistakes in these chats. Most chats have none: an empty list is a good answer. JSON only.`, AUDIT_SCHEMA);
      let list = (r?.mistakes ?? []).map((m) => ({ m, chat: job.chats[Number(m.chat.replace(/\D/g, "")) - 1] })).filter((x) => x.chat && findLine(x.chat.messages, x.m.bot_said, "bot") >= 0);
      counts.checked += list.length;
      if (list.length) {
        // A second look with the opposite task, so what reaches the manager is wrong beyond doubt.
        const v = await opus<{ verdicts: { no: number; reason: string; really_wrong: boolean }[] }>(ctx, system,
          `${text}\n\nSomebody claims these replies are mistakes:\n${list.map((x, i) => `${i + 1}. ${x.m.chat} BOT: "${x.m.bot_said}"\n   Claim: ${x.m.why}\n   Suggested correction: ${x.m.fix || "(none)"}`).join("\n")}\n\nDefend the bot. For each claim look for anything in the knowledge or the chat that makes the reply right, harmless, or a matter of taste, and check that the suggested correction is itself true. really_wrong is true only when no defence holds. JSON only.`,
          { type: "object", additionalProperties: false, required: ["verdicts"], properties: { verdicts: { type: "array", items: { type: "object", additionalProperties: false, required: ["no", "reason", "really_wrong"], properties: { no: { type: "integer" }, reason: { type: "string" }, really_wrong: { type: "boolean" } } } } } });
        list = list.filter((_, i) => v?.verdicts.find((x) => x.no === i + 1)?.really_wrong);
      }
      for (const { m, chat } of list) {
        mistakes.push({
          conversation_id: chat.id, agent_id: chat.agent_id, team_id: chat.team_id, title: m.title.slice(0, 120), customer_said: m.customer_said.slice(0, 400), bot_said: m.bot_said.slice(0, 500), why: m.why.slice(0, 400),
          question: m.question.slice(0, 200), fix_type: m.fix_type, fix: m.fix.trim().slice(0, 900), scope: m.scope, replaces: m.wrong_answers.map((n) => facts.ids.get(n.replace(/[[\]\s]/g, ""))).filter((x): x is string => !!x),
          tell_customer: m.tell_customer && !!m.correction.trim(), correction: m.correction.trim().slice(0, 900), context: excerpt(chat.messages, findLine(chat.messages, m.bot_said, "bot")),
        });
      }
      counts.chats_audited += job.chats.length;
    } catch (e) { errors++; console.error("night audit", e); }
  };
  // The first one fills the cache with the company's knowledge; the rest run side by side and read it from there.
  if (jobs.length) await run(jobs[0]);
  await pool(jobs.slice(1), 8, started + 230_000, run);
  if (jobs.length && errors === jobs.length) throw new Error("No chat could be read");
  counts.mistakes = mistakes.length;
  return { counts, ...(errors ? { errors } : {}), mistakes, customers_to_tell: await proposeCorrections(ctx, mistakes) };
}

/** Customers who still believe something wrong: a message is ready, a person checks and sends it. */
async function proposeCorrections(ctx: Ctx, mistakes: Mistake[]): Promise<number> {
  const { data: open } = await db().from("suggestions").select("payload").eq("company_id", ctx.companyId).eq("kind", "staff").contains("payload", { review: "tell" }).order("created_at", { ascending: false }).limit(200);
  const had = new Set((open ?? []).map((s) => `${s.payload.conversation_id}|${norm(String(s.payload.wrong ?? ""))}`));
  const chats = new Set<string>();
  for (const m of mistakes.filter((x) => x.tell_customer)) {
    if (chats.size >= MAX_TELL) break;
    if (chats.has(m.conversation_id) || had.has(`${m.conversation_id}|${norm(m.bot_said)}`)) continue;
    chats.add(m.conversation_id);
    await db().from("suggestions").insert({
      company_id: ctx.companyId, night_report_id: ctx.reportId, kind: "staff", team_id: await teamFor(m.team_id, m.agent_id), title: m.title,
      payload: { review: "tell", action: "tell_customer", conversation_id: m.conversation_id, wrong: m.bot_said, why: m.why, draft: m.correction, context: m.context, package: await packageOf(m.agent_id) }, evidence: [{ conversation_id: m.conversation_id }],
    });
  }
  return chats.size;
}

export async function teamFor(team: string | null, agent: string | null): Promise<string | null> {
  if (team || !agent) return team;
  return (await db().from("agents").select("team_id").eq("id", agent).maybeSingle()).data?.team_id ?? null;
}
async function packageOf(agent: string | null): Promise<string | null> {
  if (!agent) return null;
  const { data } = await db().from("agents").select("destination, is_general").eq("id", agent).maybeSingle();
  return data && !data.is_general ? data.destination : null;
}

// ---------------------------------------------------------------------------
// 03:00 — questions a manager can answer
// ---------------------------------------------------------------------------
const QUESTION_RULES = `You prepare the short list of questions a travel agency's manager answers each morning, so that its WhatsApp assistant can answer them by itself next time. You get the chats in which the assistant had to stop and pass the question to staff, and everything it already knows.

Write each question so that a manager who has not seen the chat understands it completely: a full question in simple Malaysian Malay, naming the destination and the month or place when it matters. "Sejuk?" in a Vietnam chat about September becomes "Vietnam bulan September sejuk tak?". Use the event line: it often says what was really asked.

Put the same question from several chats together. When many ask about weather or season for one destination, make it one question that covers the months customers ask about.

Leave out:
- what is not a question the bot can reuse: "ok", thanks, emoji, a chosen date, names, IC or passport details, a payment, a complaint, a customer's own booking or their own budget;
- quotations for a private trip, a request for a discount or a special price, a price that differs from a poster or from what staff said: a person handles those;
- prices, dates, seats, how many people have booked: the bot reads those from the booking system;
- disease outbreaks and whether a place is safe;
- what the knowledge below already answers clearly. If an official answer exists but is too vague to help, ask the question and give that answer's number in replaces.

Most useful first: what many customers ask, or what stops them from booking. At most ${MAX_QUESTIONS}. An empty list is fine. JSON only.`;

/** Questions that wait for a manager, or that a manager skipped in the last two months. */
export async function alreadyAsked(ctx: Ctx): Promise<string[]> {
  const { data } = await db().from("suggestions").select("title, status, decided_at").eq("company_id", ctx.companyId).eq("kind", "question").in("status", ["pending", "rejected"]).contains("payload", { review: "answer" }).order("created_at", { ascending: false }).limit(200);
  const since = Date.now() - 60 * 86400000;
  return (data ?? []).filter((s) => s.status === "pending" || Date.parse(s.decided_at ?? "") > since).map((s) => String(s.title));
}
export const askedBlock = (list: string[]) => list.length ? `\n\nALREADY ASKED (waiting for the manager, or skipped by them). Never ask these again, also not in other words:\n${list.map((q) => `- ${q}`).join("\n")}` : "";

const REAL_REASON = /^(?!Reply needed|Customer has waited|Message failed|Customer is still waiting)/i;

export async function askQuestions(ctx: Ctx) {
  if (!ctx.model || ctx.model.mode === "mock") return { questions: 0, chats_passed_on: 0 };
  const { data: events } = await db().from("messages").select("conversation_id, body, meta, created_at").eq("company_id", ctx.companyId).eq("type", "event")
    .gte("created_at", ctx.from).lt("created_at", ctx.to).contains("meta", { kind: "needs_staff" }).order("created_at");
  // Questions from before this list existed are only the customer's last message; they are read again and replaced.
  const { data: pending } = await db().from("suggestions").select("id, title, payload, evidence").eq("company_id", ctx.companyId).eq("kind", "question").eq("status", "pending");
  const old = (pending ?? []).filter((s) => s.payload?.review !== "answer");
  const wanted = new Map<string, string>();
  for (const s of old) { const c = s.evidence?.[0]?.conversation_id; if (c) wanted.set(c, String(s.payload?.question ?? "")); }
  for (const e of events ?? []) { const why = String(e.meta?.reason ?? ""); if (REAL_REASON.test(why)) wanted.set(e.conversation_id, why); }

  const cases: { id: string; agent_id: string | null; team_id: string | null; reason: string; messages: DayMessage[]; at: number }[] = [];
  await pool([...wanted].slice(-60), 8, Infinity, async ([id, reason]) => {
    const { data: conv } = await db().from("conversations").select("agent_id, team_id").eq("id", id).maybeSingle();
    const { data } = await db().from("messages").select("direction, sender_type, body, status, error_code, created_at, type, meta").eq("conversation_id", id).eq("is_internal_note", false).lt("created_at", ctx.to).order("created_at", { ascending: false }).limit(80);
    const messages = ((data ?? []) as (DayMessage & { meta: { kind?: string; reason?: string } | null })[]).reverse();
    const stop = messages.findLastIndex((m) => m.type === "event" && m.meta?.kind === "needs_staff" && REAL_REASON.test(m.meta?.reason ?? ""));
    const end = stop < 0 ? messages.length : stop;
    // Staff already answered: the trainer learns it from their answer.
    if (messages.slice(end).some((m) => m.sender_type === "staff" && said(m))) return;
    const at = messages.slice(0, end).findLastIndex((m) => m.direction === "in" && said(m));
    if (conv && at >= 0) cases.push({ id, agent_id: conv.agent_id, team_id: conv.team_id, reason: messages[stop]?.meta?.reason ?? reason, messages, at });
  });
  const done = async () => { if (old.length) await db().from("suggestions").update({ status: "rejected", decided_at: new Date().toISOString() }).in("id", old.map((o) => o.id)); };
  if (!cases.length) { await done(); return { questions: 0, chats_passed_on: 0 }; }

  const [facts, waiting] = await Promise.all([factsOf(ctx), alreadyAsked(ctx)]);
  const agents = [...new Set(cases.map((c) => c.agent_id).filter((x): x is string => !!x))];
  const { data: names } = await db().from("agents").select("id, destination, is_general").in("id", agents.length ? agents : ["00000000-0000-0000-0000-000000000000"]);
  const pkg = (id: string | null) => { const a = (names ?? []).find((x) => x.id === id); return a && !a.is_general ? a.destination as string : null; };
  const known = (await Promise.all(agents.filter((a) => pkg(a)).map(async (a) => `# PACKAGE: ${pkg(a)}\n${await facts.agent(a)}`))).join("\n\n").slice(0, 260_000);
  const r = await opus<{ questions: { question: string; scope: "package" | "company"; chats: string[]; customer_line: string; why: string; replaces: string[] }[] }>(ctx,
    [{ text: `${QUESTION_RULES}\n\n# WHAT EVERY ASSISTANT KNOWS\n${facts.company}` }, { text: known || "(no package knowledge)" }],
    cases.map((c, i) => `=== CHAT C${i + 1} · ${pkg(c.agent_id) ?? "general enquiry"} ===\n${excerpt(c.messages, c.at, 6, 0).map((l) => `${l.who.toUpperCase()}: ${l.text}`).join("\n")}\n[passed to staff: ${c.reason}]`).join("\n\n") + askedBlock(waiting),
    { type: "object", additionalProperties: false, required: ["questions"], properties: { questions: { type: "array", items: { type: "object", additionalProperties: false, required: ["question", "scope", "chats", "customer_line", "why", "replaces"], properties: {
      question: { type: "string" }, scope: { type: "string", enum: ["package", "company"], description: "package when the answer holds for this package or destination only" },
      chats: { type: "array", items: { type: "string" }, description: "The chats that asked it, the clearest first, such as C4" }, customer_line: { type: "string", description: "The customer's own words in the first of those chats, copied exactly" },
      why: { type: "string", description: "One short plain English sentence for the manager: why the bot had to stop" }, replaces: { type: "array", items: { type: "string" } } } } } } });
  if (!r) throw new Error("The questions could not be read");
  let asked = 0;
  for (const q of r.questions) {
    const from = q.chats.map((c) => cases[Number(c.replace(/\D/g, "")) - 1]).filter(Boolean);
    if (!from.length || asked >= MAX_QUESTIONS || forbiddenTopic(q.question) || waiting.some((w) => sameQuestion(w, q.question))) continue;
    const c = from[0], at = findLine(c.messages.slice(0, c.at + 1), q.customer_line, "customer");
    await suggest(ctx, {
      kind: "question", team_id: await teamFor(c.team_id, c.agent_id), title: q.question.slice(0, 200),
      payload: {
        review: "answer", question: q.question.slice(0, 300), agent_id: q.scope === "package" ? c.agent_id : null, package_agent_id: pkg(c.agent_id) ? c.agent_id : null, package: pkg(c.agent_id), times: new Set(from.map((x) => x.id)).size,
        why: q.why.slice(0, 240), context: excerpt(c.messages, at >= 0 ? at : c.at, 2, 2), conversation_id: c.id, replaces: q.replaces.map((n) => facts.ids.get(n.replace(/[[\]\s]/g, ""))).filter(Boolean),
      },
      evidence: [...new Set(from.map((x) => x.id))].map((id) => ({ conversation_id: id })),
    });
    waiting.push(q.question);
    asked++;
  }
  await done();
  return { questions: asked, chats_passed_on: cases.length };
}

// ---------------------------------------------------------------------------
// 05:00 — one item per cause, tried on the bot before anybody sees it
// ---------------------------------------------------------------------------
interface Group { title: string; question: string; fix_type: "answer" | "rule"; fix: string; scope: "package" | "company"; members: number[] }

export async function proposeFixes(ctx: Ctx) {
  const { data: rep } = await db().from("night_reports").select("phases").eq("id", ctx.reportId).single();
  const mistakes = ((rep?.phases?.audit?.mistakes ?? []) as Mistake[]).filter((m) => m.question || m.fix);
  if (!mistakes.length || !ctx.model || ctx.model.mode === "mock") return { fixes: 0 };
  const { data: past } = await db().from("suggestions").select("title, status, payload").eq("company_id", ctx.companyId).eq("kind", "official_answer").contains("payload", { review: "fix" }).order("created_at", { ascending: false }).limit(80);
  const r = await opus<{ groups: Group[] }>(ctx,
    `You turn a night's list of mistakes by a travel agency's WhatsApp assistant into at most ${MAX_FIXES} corrections for a manager to approve. Put mistakes with the same cause together (also across packages: then scope is company). Worst first: wrong facts about the trip or money, then promises, then ignored questions, then language. Keep the correction true to the ones given: add no fact of your own. Leave out anything a manager already judged (the bot was right) and anything already waiting. fix stays empty when none of the mistakes has a correction; the manager then writes it. JSON only.`,
    `MISTAKES:\n${mistakes.map((m, i) => `${i + 1}. ${m.title}\n   customer: ${m.customer_said}\n   bot: ${m.bot_said}\n   why: ${m.why}\n   question: ${m.question}\n   ${m.fix_type}: ${m.fix || "(unknown)"} · ${m.scope}`).join("\n")}\n\nTHE BOT WAS RIGHT ABOUT:\n${(past ?? []).filter((p) => p.status === "rejected").map((p) => `- ${p.title}: ${String(p.payload?.wrong ?? "").slice(0, 160)}`).join("\n") || "(nothing)"}\n\nALREADY WAITING:\n${(past ?? []).filter((p) => p.status === "pending").map((p) => `- ${p.title}`).join("\n") || "(nothing)"}`,
    { type: "object", additionalProperties: false, required: ["groups"], properties: { groups: { type: "array", items: { type: "object", additionalProperties: false, required: ["title", "question", "fix_type", "fix", "scope", "members"], properties: {
      title: { type: "string", description: "Plain English, at most 9 words" }, question: { type: "string", description: "Malaysian Malay" }, fix_type: { type: "string", enum: ["answer", "rule"] }, fix: { type: "string" }, scope: { type: "string", enum: ["package", "company"] }, members: { type: "array", items: { type: "integer" } } } } } } });
  let fixes = 0, slips = 0;
  await pool((r?.groups ?? []).slice(0, MAX_FIXES), 3, Date.now() + 200_000, async (g) => {
    const of = g.members.map((n) => mistakes[n - 1]).filter(Boolean);
    if (!of.length || (g.fix_type === "rule" && !of[0].agent_id)) return;
    const m = of[0], trial = await tryFix(ctx, m, g).catch((e) => { console.error("fix trial", e); return null; });
    // Asked again twice, the bot already answers well: one bad moment, nothing to teach. In several chats a night it is a habit.
    const chats = new Set(of.map((x) => x.conversation_id)).size;
    if (trial?.fine_now && chats < 2) { slips++; return; }
    const pkg = await packageOf(m.agent_id);
    await suggest(ctx, {
      kind: "official_answer", team_id: await teamFor(m.team_id, m.agent_id), title: g.title.slice(0, 160),
      payload: {
        review: "fix", fix_type: g.fix_type, scope: g.scope, question: g.question.slice(0, 200), answer: g.fix.slice(0, 900), agent_id: g.scope === "package" || g.fix_type === "rule" ? m.agent_id : null, package: pkg, package_agent_id: m.agent_id,
        wrong: m.bot_said, why: m.why, context: m.context, conversation_id: m.conversation_id, times: chats, replaces: [...new Set(of.flatMap((x) => x.replaces))],
        before: trial && !trial.fine_now ? trial.before : m.bot_said, after: trial?.after ?? null, after_ok: trial?.after_ok ?? null,
      },
      evidence: [...new Set(of.map((x) => x.conversation_id))].map((id) => ({ conversation_id: id })),
    });
    fixes++;
  });
  return { fixes, slips };
}

/** The customer's question asked again: as the bot is now (twice), and with the correction. */
async function tryFix(ctx: Ctx, m: Mistake, g: Group): Promise<{ fine_now: boolean; before: string; after: string | null; after_ok: boolean | null } | null> {
  if (!m.agent_id) return null;
  const upto = m.context.findIndex((l) => l.mark);
  const lines = m.context.slice(0, upto < 0 ? undefined : upto);
  while (lines.length && lines.at(-1)!.who !== "customer") lines.pop();
  const messages = (lines.length ? lines : [{ who: "customer" as const, text: m.customer_said || g.question }]).map((l) => ({ role: l.who === "customer" ? "customer" as const : "bot" as const, text: l.text }));
  const ask = async (extra: Record<string, unknown> = {}) => {
    const t = await sandboxTurn(ctx.companyId, { agent_id: m.agent_id!, messages, ...extra });
    await addClaudeSpend(ctx.companyId, t.what_bot_saw.cost_usd);
    return t.replies.join("\n\n") || (t.handover ? "(Passes the question to staff)" : "(No reply)");
  };
  const fix = !g.fix ? null : g.fix_type === "rule" ? { lesson_override: { kind: "rule", reply_text: g.fix } } : { official_override: [{ question: g.question, answer: g.fix }], official_exclude: m.replaces };
  const [one, two, after] = await Promise.all([ask(), ask(), fix ? ask(fix) : Promise.resolve(null)]);
  const res = await ctx.model!.call({
    purpose: "judge", model: modelName(ctx.settings, "chat"), maxTokens: 1500, effort: "low",
    system: [{ type: "text", text: "A travel agency's WhatsApp assistant once gave a wrong reply. You see that mistake and new replies to the same customer message. For each reply say whether it is free of that mistake: it does not repeat it, and it gives the right answer, or passes the question to staff. Judge nothing else; prices, dates and seats come from the booking system. JSON only." }],
    messages: [{ role: "user", content: `CUSTOMER: ${m.customer_said || g.question}\nWRONG REPLY: ${m.bot_said}\nWHY IT WAS WRONG: ${m.why}\nWHAT IS RIGHT: ${g.fix || "(not known)"}\n\nREPLY 1: ${one}\n\nREPLY 2: ${two}\n\nREPLY 3: ${after ?? "(none)"}` }],
    jsonSchema: { type: "object", additionalProperties: false, required: ["reason", "one", "two", "three"], properties: { reason: { type: "string" }, one: { type: "boolean" }, two: { type: "boolean" }, three: { type: "boolean" } } },
  });
  await addClaudeSpend(ctx.companyId, res.costUsd);
  const v = jsonOf<{ one: boolean; two: boolean; three: boolean }>(res.content);
  if (!v) return null;
  return { fine_now: v.one && v.two, before: v.one ? two : one, after, after_ok: after === null ? null : v.three };
}

/** 06:00 — the people who look after a package hear that something of theirs is waiting. Owners and admins get the report itself. */
export async function tellTeams(ctx: Ctx): Promise<number> {
  const { data } = await db().from("suggestions").select("team_id, payload").eq("company_id", ctx.companyId).eq("status", "pending").in("kind", ["question", "staff"]).not("team_id", "is", null);
  const { data: tm } = await db().from("team_members").select("team_id, member:members!inner(id, role, status, on_leave_until)");
  const per = new Map<string, number>();
  for (const s of (data ?? []).filter((x) => ["answer", "tell"].includes(x.payload?.review))) {
    for (const t of (tm ?? []) as unknown as { team_id: string; member: { id: string; role: string; status: string; on_leave_until: string | null } }[]) {
      const away = t.member.on_leave_until && t.member.on_leave_until > ctx.reportDate;
      if (t.team_id === s.team_id && t.member.status === "active" && !away && ["staff", "team_lead"].includes(t.member.role)) per.set(t.member.id, (per.get(t.member.id) ?? 0) + 1);
    }
  }
  for (const [member, n] of per) await db().rpc("notify_member", { p_member: member, p_event: "morning_report", p_title: `${n} ${n === 1 ? "question" : "questions"} about your packages`, p_body: "Customers asked and the bot had no answer. It takes a minute.", p_link: "/morning-report/bot" });
  return per.size;
}
