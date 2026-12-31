// Night job phases (section 8). Each phase reads the day that just ended (Malaysia time) and writes
// into night_reports.phases + suggestions. Opus does the reading in real mode; the mock uses heuristics.
import { localParts, zonedTime } from "../_shared/core/time.ts";
import { db } from "../_shared/db.ts";
import { sendViaGateway } from "../_shared/functions.ts";
import { modelFor } from "../_shared/ai/model.ts";
import { runAllScenarios } from "../_shared/ai/scenarios.ts";
import { chatsOfDay, type Ctx, type DayChat, opus, pool, sameQuestion, strip, suggest } from "./common.ts";
import { alreadyAsked, askedBlock, askQuestions, audit, factsOf, proposeFixes, tellTeams } from "./review.ts";

export { pool, sameQuestion, type Ctx };

export const PHASES = ["audit", "staff_style", "deposit_compare", "proposals", "staff_audit", "test_changes", "report"] as const;
export type Phase = (typeof PHASES)[number];

/** The Malaysia-time day that just ended (night job runs 00:00–06:00 MYT). */
export function reportWindow(now: Date, tz = "Asia/Kuala_Lumpur") {
  const p = localParts(new Date(now.getTime() - 7 * 3600_000), tz); // 00:00–06:59 belongs to yesterday's report
  const start = zonedTime(p.year, p.month, p.day, 0, tz);
  return { date: `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`, from: start.toISOString(), to: new Date(start.getTime() + 86400000).toISOString() };
}

const permission = (ctx: Ctx, key: string, dflt: string) => (ctx.settings?.night_job_permissions?.[key] ?? dflt) as string;

export function phaseForHour(hourMyt: number): Phase | null {
  return hourMyt >= 0 && hourMyt <= 6 ? PHASES[hourMyt] : null;
}

// ---------------------------------------------------------------------------
// 01:00 — staff chats → MTB language style (apply directly by default)
// ---------------------------------------------------------------------------
async function staffStyle(ctx: Ctx) {
  const chats = await chatsOfDay(ctx, "staff");
  const staffLines = chats.flatMap((c) => c.messages.filter((m) => m.sender_type === "staff").map((m) => strip(m.body))).filter((b) => b.length > 8).slice(0, 400);
  const { data: cur } = await db().from("knowledge_docs").select("id, content, version").eq("company_id", ctx.companyId).eq("scope", "company").eq("section", "language_style").eq("status", "active").maybeSingle();
  let additions: { rule: string; evidence: string[] }[] = [];
  const r = await opus<{ additions: { rule: string; evidence: string[] }[] }>(ctx,
    "You maintain a travel agency's WhatsApp language style guide (Malaysian Malay). From real staff messages, find NEW patterns worth teaching the AI (greetings, phrasing, how they confirm or follow up). Wording only: never copy an amount, price, deposit, date or other fact into a rule, those come from the booking system. Never contradict or repeat the existing rules, and leave out what only staff do (invoices, forms, calls). One short sentence per rule, most useful first. Max 3 additions, each with 1–3 short quotes as evidence. JSON only.",
    `CURRENT STYLE GUIDE:\n${cur?.content ?? ""}\n\nSTAFF MESSAGES (yesterday):\n${staffLines.join("\n")}`,
    { type: "object", additionalProperties: false, required: ["additions"], properties: { additions: { type: "array", items: { type: "object", additionalProperties: false, required: ["rule", "evidence"], properties: { rule: { type: "string" }, evidence: { type: "array", items: { type: "string" } } } } } } });
  if (r) additions = r.additions.slice(0, 3);
  else {
    // mock: staff end confirmations with "ya" → teach it if seen at least twice
    const yaa = staffLines.filter((l) => /\b(yaa?|ye)\s*[.!]?\s*$/i.test(l));
    if (yaa.length >= 2 && !/akhiri pengesahan/i.test(cur?.content ?? "")) additions = [{ rule: "Akhiri pengesahan ringkas dengan \"ya\" seperti staf (contoh: \"Baik cik, saya semak dulu ya.\").", evidence: yaa.slice(0, 3) }];
  }
  // A deposit copied from one staff chat once became the rule for every package: amounts never belong in the style guide.
  // Every reply carries the whole guide, so once it is long only one new rule a night goes in.
  additions = additions.filter((a) => !/\bRM\s?\d/i.test(a.rule)).slice(0, (cur?.content ?? "").length > 4000 ? 1 : 3);
  if (!additions.length) return { staff_messages: staffLines.length, additions: 0 };
  const content = `${cur?.content ?? "# Gaya bahasa MTB"}\n${additions.map((a) => `- ${a.rule}`).join("\n")}`;
  const mode = permission(ctx, "style", "apply");
  // next version = highest existing + 1 (after a rollback the active version is not the newest)
  const { data: last } = await db().from("knowledge_docs").select("version").eq("company_id", ctx.companyId).eq("scope", "company").eq("section", "language_style").order("version", { ascending: false }).limit(1).maybeSingle();
  const version = (last?.version ?? 0) + 1;
  const { data: doc, error: insErr } = await db().from("knowledge_docs").insert({ company_id: ctx.companyId, scope: "company", section: "language_style", version, status: "draft", content, source: "night_job" }).select("id").single();
  if (insErr) throw new Error(insErr.message);
  if (mode === "apply") {
    await db().rpc("activate_knowledge", { p_doc: doc!.id, p_member: null });
    await suggest(ctx, { kind: "style", title: `Language style updated (v${version})`, payload: { additions, doc_id: doc!.id }, evidence: additions.flatMap((a) => a.evidence), auto_applied: true, status: "approved", applied_ref: { knowledge_doc_id: doc!.id, section: "language_style", scope: "company" } });
  } else {
    await suggest(ctx, { kind: "style", title: "Update the MTB language style", payload: { additions, doc_id: doc!.id }, evidence: additions.flatMap((a) => a.evidence) });
  }
  return { staff_messages: staffLines.length, additions: additions.length, applied: mode === "apply" };
}

// ---------------------------------------------------------------------------
// 02:00 — chats that reached a deposit vs those that didn't
// ---------------------------------------------------------------------------
async function depositCompare(ctx: Ctx) {
  const since = new Date(Date.parse(ctx.to) - 30 * 86400000).toISOString();
  const { data: convs } = await db().from("conversations").select("id, stage, agent_id, holder_type, last_staff_reply_at, created_at").eq("company_id", ctx.companyId).gte("created_at", since);
  const won = (convs ?? []).filter((c) => ["deposit", "full_payment", "trip_done"].includes(c.stage));
  const lost = (convs ?? []).filter((c) => ["lead", "lost"].includes(c.stage));
  const staffTouch = (list: typeof won) => list.length ? Math.round((list.filter((c) => c.last_staff_reply_at).length / list.length) * 100) : 0;
  const insights: string[] = [];
  // With a handful of chats any "difference" is noise: say so in one line instead of asking the model.
  const MIN_EACH = 5;
  if (won.length < MIN_EACH || lost.length < MIN_EACH) {
    if (won.length || lost.length) insights.push(`Not enough chats to compare yet: ${won.length} reached a deposit and ${lost.length} did not in the last 30 days. This needs at least ${MIN_EACH} of each.`);
    return { won: won.length, not_won: lost.length, insights };
  }
  const r = await opus<{ insights: string[] }>(ctx, "Compare what happened in chats that reached a deposit vs those that didn't. Give at most 3 differences in what staff or the bot did. Write for a busy business owner: plain English, one sentence each, 20 words or fewer, no statistics jargon, no advice about data collection. JSON only.",
    JSON.stringify({ won: won.length, lost: lost.length, staff_touch_pct_won: staffTouch(won), staff_touch_pct_lost: staffTouch(lost) }),
    { type: "object", additionalProperties: false, required: ["insights"], properties: { insights: { type: "array", items: { type: "string" } } } });
  if (r) insights.push(...r.insights);
  else if (won.length || lost.length) insights.push(`${staffTouch(won)}% of chats that reached a deposit had a staff reply, vs ${staffTouch(lost)}% of those that didn't.`);
  return { won: won.length, not_won: lost.length, insights };
}

// ---------------------------------------------------------------------------
// 03:00 — questions only a person can answer, and what the bot can learn from the answers staff gave
// ---------------------------------------------------------------------------
async function proposals(ctx: Ctx) {
  // Side by side, and one failing does not lose the other: read one after the other they once ran past the server's time limit.
  const [asked, learned] = await Promise.allSettled([askQuestions(ctx), staffLearning(ctx)]);
  for (const r of [asked, learned]) if (r.status === "rejected") console.error("night proposals", r.reason);
  if (asked.status === "rejected" && learned.status === "rejected") throw new Error(String(asked.reason?.message ?? asked.reason));
  return { ...(asked.status === "fulfilled" ? asked.value : { questions_error: String(asked.reason?.message ?? asked.reason) }), ...(learned.status === "fulfilled" ? learned.value : { learning_error: String(learned.reason?.message ?? learned.reason) }) };
}

// ---------------------------------------------------------------------------
// 03:00 (with proposals) — the trainer reads every chat a person answered and proposes what the bot should learn
// ---------------------------------------------------------------------------
/** The AI staff member who does this reading. Her name shows on the morning report and the AI Team page. */
export const TRAINER = "Cikgu Zara";
const TRAINER_SYSTEM = `You are ${TRAINER}, the AI trainer at a Malaysian Muslim travel agency. Every night you read the WhatsApp chats that human staff answered, and you pick out what the company's chatbot should learn from them.

From ONE chat, return the answers worth teaching: places where STAFF gave the customer real information or handled a situation in a way the bot can reuse with other customers.

Take: facts about a package or the company (baggage, hotels, meals, visa, payment steps, what is included, how something works), and good ways to handle a common situation.
Leave out: greetings, thanks, "ok", small talk; anything about one customer only (their booking, their names, their documents, their payment); prices, dates, seat counts and availability (the bot reads those live from the booking system); anything the staff member was unsure of or promised to check; personal data of any kind.

For each one:
- question: the customer's question as a general question any customer could ask, in Malaysian Malay.
- answer: what the bot should reply, in Malaysian Malay in the agency's voice (address the customer as cik / puan / tuan, never "anda"; no Indonesian words; say "lock seat", never "kunci seat"). Keep exactly the facts the staff member gave. Add none of your own, and do not make it sound more certain than they did.
- scope: "package" when the fact is about this chat's package only (its airline, baggage, hotel, itinerary); "company" when it holds for every package.
- temporary: true when the answer will stop being true (a promotion, a current offer, "this month", seats filling up).
- valid_until: the last date it holds as YYYY-MM-DD when the chat says so, otherwise "".
- customer_said / staff_said: the exact words from the chat it comes from, shortened.
- why: one short English sentence on why this is worth teaching.

Return an empty list when the chat has nothing worth teaching. Most chats have none or one. JSON only.`;
const LESSON_SCHEMA = {
  type: "object", additionalProperties: false, required: ["lessons"],
  properties: { lessons: { type: "array", items: { type: "object", additionalProperties: false,
    required: ["question", "answer", "scope", "temporary", "valid_until", "customer_said", "staff_said", "why"],
    properties: { question: { type: "string" }, answer: { type: "string" }, scope: { type: "string", enum: ["package", "company"] }, temporary: { type: "boolean" },
      valid_until: { type: "string" }, customer_said: { type: "string" }, staff_said: { type: "string" }, why: { type: "string" } } } } },
};
type Lesson = { question: string; answer: string; scope: "package" | "company"; temporary: boolean; valid_until: string; customer_said: string; staff_said: string; why: string };

const MAX_LEARNED = 8, MAX_CONFLICTS = 3;
/** Of everything staff said in a day, the few answers worth a manager's time, and the places where staff and the bot disagree. */
async function curate(ctx: Ctx, list: (Lesson & { pkg: string })[]): Promise<{ keep: number[]; conflicts: { no: number; question: string; why: string; scope: "package" | "company"; replaces: string[] }[] }> {
  if (!list.length) return { keep: [], conflicts: [] };
  const [facts, asked] = await Promise.all([factsOf(ctx), alreadyAsked(ctx)]);
  const r = await opus<{ keep: number[]; conflicts: { no: number; question: string; why: string; scope: "package" | "company"; replaces: string[] }[] }>(ctx,
    `You choose what a travel agency's manager looks at each morning. Below is what the company's WhatsApp assistant already knows, then a numbered list of answers its staff gave customers yesterday.

keep: at most ${MAX_LEARNED} numbers, most useful first: answers many future customers need and that the assistant does not have yet. Leave out what it already knows in other words, two answers to the same thing (keep the better one), what depends on one date or one customer, office hours of a single day, and anything vague.

conflicts: at most ${MAX_CONFLICTS} places where staff told a customer something different from what the assistant knows, or where two staff members said different things, on something that matters (money, payment deadlines, insurance, what is included, whether a trip is confirmed). Never put such an answer in keep. For each: no (the clearest staff answer), question (the full question in Malaysian Malay that the manager must settle), why (one or two short English sentences: who said what), scope, and replaces (the numbers, such as A12, of official answers that are part of the disagreement).
JSON only.

# WHAT THE ASSISTANT KNOWS
${facts.company}`,
    list.map((l, i) => `${i + 1}. [${l.pkg || "general"}${l.scope === "company" ? ", said to hold for every package" : ""}] ${l.question}\n   ${l.answer}`).join("\n") + askedBlock(asked),
    { type: "object", additionalProperties: false, required: ["keep", "conflicts"], properties: { keep: { type: "array", items: { type: "integer" } }, conflicts: { type: "array", items: { type: "object", additionalProperties: false, required: ["no", "question", "why", "scope", "replaces"], properties: {
      no: { type: "integer" }, question: { type: "string" }, why: { type: "string" }, scope: { type: "string", enum: ["package", "company"] }, replaces: { type: "array", items: { type: "string" } } } } } } });
  // Without a verdict nothing found is lost: the first ones are shown as they are.
  if (!r) return { keep: list.slice(0, MAX_LEARNED).map((_, i) => i + 1), conflicts: [] };
  const conflicts = r.conflicts.map((c) => ({ ...c, replaces: c.replaces.map((n) => facts.ids.get(n.replace(/[[\]\s]/g, ""))).filter((x): x is string => !!x) }));
  return { keep: [...new Set(r.keep)].filter((n) => !conflicts.some((c) => c.no === n)).slice(0, MAX_LEARNED), conflicts };
}

async function staffLearning(ctx: Ctx) {
  const chats = (await chatsOfDay(ctx, "staff")).slice(0, 60);
  if (!chats.length) return { trainer: TRAINER, staff_chats_read: 0, answers_proposed: 0 };
  if (!ctx.model || ctx.model.mode === "mock") return { trainer: TRAINER, staff_chats_read: chats.length, answers_proposed: 0, learning_skipped: "no_model" };
  const { data: convs } = await db().from("conversations").select("id, team_id, agent:agents(id, destination, is_general, team_id)").in("id", chats.map((c) => c.id));
  // What the bot already has, or what is already waiting for a decision: not proposed again.
  const { data: have } = await db().from("official_answers").select("question").eq("company_id", ctx.companyId).eq("status", "active").limit(500);
  const { data: waiting } = await db().from("suggestions").select("title").eq("company_id", ctx.companyId).eq("kind", "official_answer").eq("status", "pending").limit(500);
  const known = [...(have ?? []).map((h) => h.question as string), ...(waiting ?? []).map((w) => w.title as string)];
  const found: { l: Lesson; chat: DayChat; agentId: string | null; teamId: string | null; pkg: string }[] = [];
  const read = await pool(chats, 6, Date.now() + 180_000, async (chat) => {
    const lines = chat.messages.filter((m) => m.body && (m.type === "text" || m.type === "interactive"))
      .map((m) => `${m.direction === "in" ? "CUSTOMER" : m.sender_type === "staff" ? "STAFF" : "BOT"}: ${strip(m.body).slice(0, 700)}`);
    if (!lines.some((l) => l.startsWith("STAFF")) || !lines.some((l) => l.startsWith("CUSTOMER"))) return;
    const conv = (convs ?? []).find((c) => c.id === chat.id) as unknown as { team_id: string | null; agent: { id: string; destination: string | null; is_general: boolean | null; team_id: string | null } | null } | undefined;
    const pkg = conv?.agent && !conv.agent.is_general ? conv.agent.destination ?? "" : "";
    const r = await opus<{ lessons: Lesson[] }>(ctx, TRAINER_SYSTEM, `PACKAGE OF THIS CHAT: ${pkg || "(general enquiry, no single package)"}\nDATE: ${ctx.reportDate}\n\n${lines.join("\n").slice(0, 14000)}`, LESSON_SCHEMA);
    for (const raw of r?.lessons ?? []) {
      const l = { ...raw, question: (raw.question ?? "").trim().slice(0, 200), answer: (raw.answer ?? "").trim().slice(0, 900) };
      // An account number never belongs in an answer: a wrong copy would send a customer's money elsewhere.
      if (!l.question || !l.answer || /\d{4}[- ]?\d{4}[- ]?\d{4}/.test(l.answer) || known.some((k) => sameQuestion(k, l.question))) continue;
      known.push(l.question);
      found.push({ l, chat, agentId: pkg ? conv!.agent!.id : null, teamId: conv?.team_id ?? conv?.agent?.team_id ?? null, pkg });
    }
  });
  const { keep, conflicts } = await curate(ctx, found.map((f) => ({ ...f.l, pkg: f.pkg })));
  let proposed = 0, disagreed = 0;
  const perTeam = new Map<string, number>();
  for (const no of keep) {
    const f = found[no - 1];
    if (!f) continue;
    const { l, chat, teamId, pkg } = f;
    await suggest(ctx, {
      kind: "official_answer", team_id: teamId, title: l.question,
      payload: {
        question: l.question, answer: l.answer, agent_id: l.scope === "package" ? f.agentId : null, from: "staff_chat", trainer: TRAINER, package: pkg || null,
        temporary: !!l.temporary, valid_until: /^\d{4}-\d{2}-\d{2}$/.test(l.valid_until ?? "") ? l.valid_until : null, why: (l.why ?? "").slice(0, 200),
      },
      evidence: [{ conversation_id: chat.id, customer: (l.customer_said ?? "").slice(0, 240), staff_answer: (l.staff_said ?? "").slice(0, 400) }],
    });
    proposed++;
    if (teamId) perTeam.set(teamId, (perTeam.get(teamId) ?? 0) + 1);
  }
  // Staff and the bot tell customers different things: only a manager can say which one is right.
  for (const c of conflicts) {
    const f = found[c.no - 1];
    if (!f || disagreed >= MAX_CONFLICTS) continue;
    await suggest(ctx, {
      kind: "question", team_id: f.teamId, title: c.question.slice(0, 200),
      payload: {
        review: "answer", question: c.question.slice(0, 300), agent_id: c.scope === "package" ? f.agentId : null, package_agent_id: f.agentId, package: f.pkg || null, times: 1, why: c.why.slice(0, 400), conversation_id: f.chat.id, replaces: c.replaces,
        context: [{ who: "customer", text: f.l.customer_said.slice(0, 500) }, { who: "staff", text: f.l.staff_said.slice(0, 500), mark: true }],
      },
      evidence: [{ conversation_id: f.chat.id }],
    });
    disagreed++;
  }
  // Each team's leads hear that there is something of theirs to review. Owners and admins see everything in the morning report.
  for (const [teamId, n] of perTeam) {
    const { data: team } = await db().from("teams").select("name, lead_member_id").eq("id", teamId).maybeSingle();
    const { data: tm } = await db().from("team_members").select("member:members!inner(id, role, status)").eq("team_id", teamId);
    const leads = new Set<string>(((tm ?? []) as unknown as { member: { id: string; role: string; status: string } }[]).filter((x) => x.member.role === "team_lead" && x.member.status === "active").map((x) => x.member.id));
    if (team?.lead_member_id) leads.add(team.lead_member_id);
    for (const id of leads) {
      await db().rpc("notify_member", { p_member: id, p_event: "morning_report", p_title: `${TRAINER}: ${n} ${n === 1 ? "answer" : "answers"} to review for ${team?.name ?? "your team"}`, p_body: "Picked up from yesterday's staff chats. The bot learns them only after you approve.", p_link: "/morning-report/bot" });
    }
  }
  return { trainer: TRAINER, staff_chats_read: read, staff_chats: chats.length, answers_found: found.length, answers_proposed: proposed, disagreements: disagreed };
}

// ---------------------------------------------------------------------------
// 04:00 — staff and leads audit
// ---------------------------------------------------------------------------
async function staffAudit(ctx: Ctx) {
  const now = Date.parse(ctx.to) + 4 * 3600_000;
  // Only counted: every chat has its own staff member now, so a proposal to hand it to somebody else at random would undo that.
  const { count: untouched } = await db().from("conversations").select("id", { count: "exact", head: true })
    .eq("company_id", ctx.companyId).eq("needs_staff", true).lt("needs_staff_since", new Date(now - 12 * 3600_000).toISOString());
  const { data: teams } = await db().from("teams").select("id, name, lead_member_id, team_members(member:members(id, status, on_leave_until))").eq("company_id", ctx.companyId);
  const today = new Date(now).toISOString().slice(0, 10);
  let thin = 0;
  for (const t of teams ?? []) {
    const active = (t.team_members as any[]).map((x) => x.member).filter((m) => m?.status === "active" && (!m.on_leave_until || m.on_leave_until < today));
    if (active.length < 2) thin++;
  }
  // Coaching notes go to team leads
  const coach = permission(ctx, "coaching", "team_lead");
  const { data: slow } = await db().from("conversations").select("holder_member_id, team_id").eq("company_id", ctx.companyId).eq("holder_type", "staff").eq("needs_staff", true);
  const byMember = new Map<string, number>();
  for (const s of slow ?? []) if (s.holder_member_id) byMember.set(s.holder_member_id, (byMember.get(s.holder_member_id) ?? 0) + 1);
  let coached = 0;
  for (const [member, n] of byMember) {
    if (n < 3 || coach === "off") continue;
    const { data: m } = await db().from("members").select("display_name, team_members(team:teams(lead_member_id))").eq("id", member).single();
    const lead = (m?.team_members as any[])?.[0]?.team?.lead_member_id;
    if (lead) {
      await db().rpc("notify_member", { p_member: lead, p_event: "morning_report", p_title: `Coaching note: ${m?.display_name}`, p_body: `${n} chats held by ${m?.display_name} still need staff attention.`, p_link: "/morning-report/bot" });
      coached++;
    }
  }
  // labels unused for 60 days
  const { data: stale } = await db().from("labels").select("id, name, last_used_at, created_at").eq("company_id", ctx.companyId).eq("group", "custom");
  for (const l of stale ?? []) {
    if (now - Date.parse(l.last_used_at ?? l.created_at) > 60 * 86400000) await suggest(ctx, { kind: "label", title: `Remove label "${l.name}" (unused for 60 days)`, payload: { label_id: l.id } });
  }
  return { untouched_needs_staff: untouched ?? 0, thin_teams: thin, coaching_notes: coached };
}

// ---------------------------------------------------------------------------
// 05:00 — run all test scenarios against the proposed changes; drop changes that fail
// ---------------------------------------------------------------------------
async function testChanges(ctx: Ctx) {
  const { data: pending } = await db().from("suggestions").select("id, kind, payload, auto_applied, applied_ref").eq("night_report_id", ctx.reportId).in("kind", ["style", "knowledge"]);
  // A style change reaches every agent, so it is tried on the general assistant and on the longest-serving package agent.
  const { data: live } = await db().from("agents").select("id, is_general").eq("company_id", ctx.companyId).eq("status", "live").order("approved_at", { nullsFirst: false });
  const agents = [...(live ?? []).filter((a) => a.is_general).slice(0, 1), ...(live ?? []).filter((a) => !a.is_general).slice(0, 1)];
  let dropped = 0, kept = 0;
  for (const s of pending ?? []) {
    const { data: doc } = await db().from("knowledge_docs").select("scope, section, content").eq("id", s.payload.doc_id).maybeSingle();
    if (!doc) continue;
    let failed = 0;
    for (const a of agents) {
      const run = await runAllScenarios(ctx.companyId, a.id, { knowledge: "live", knowledge_override: [{ scope: doc.scope, section: doc.section, content: doc.content }], context: "night_job" });
      let bad = run.results.filter((r) => !r.passed).map((r) => r.scenario_id);
      if (!bad.length) continue;
      // Drop the change only for what it breaks: a scenario that fails twice with it but passes without it.
      const again = await runAllScenarios(ctx.companyId, a.id, { knowledge: "live", knowledge_override: [{ scope: doc.scope, section: doc.section, content: doc.content }], context: "night_job", scenarioIds: bad });
      bad = again.results.filter((r) => !r.passed).map((r) => r.scenario_id);
      if (!bad.length) continue;
      const without = await runAllScenarios(ctx.companyId, a.id, { knowledge: "live", context: "night_job_baseline", scenarioIds: bad });
      failed += without.passed;
    }
    if (failed) {
      dropped++;
      if (s.auto_applied) await db().rpc("rollback_knowledge", { p_company: ctx.companyId, p_scope: doc.scope, p_agent: null, p_section: doc.section, p_member: null });
      await db().from("suggestions").update({ status: "rejected", payload: { ...s.payload, dropped_reason: `${failed} scenario(s) failed` } }).eq("id", s.id);
    } else kept++;
  }
  return { tested: (pending ?? []).length, kept, dropped, ...(await proposeFixes(ctx)) };
}

// ---------------------------------------------------------------------------
// 06:00 — morning report: screen + WhatsApp template to the owner
// ---------------------------------------------------------------------------
async function report(ctx: Ctx) {
  const { data: r } = await db().from("night_reports").select("phases").eq("id", ctx.reportId).single();
  const ph = r?.phases ?? {};
  const { count: chats } = await db().from("conversations").select("id", { count: "exact", head: true }).eq("company_id", ctx.companyId).gte("last_message_at", ctx.from).lt("last_message_at", ctx.to);
  const { data: sales } = await db().rpc("morning_sales", { p_company: ctx.companyId, p_day: ctx.reportDate });
  const temp = (t: string) => ((sales?.people ?? []) as { temp: string }[]).filter((p) => p.temp === t).length;
  const deposits = Number(sales?.paid?.customers ?? 0), forms = Number(sales?.forms?.customers ?? 0);
  const { count: pending } = await db().from("suggestions").select("id", { count: "exact", head: true }).eq("company_id", ctx.companyId).eq("status", "pending");
  const summary = {
    chats: chats ?? 0, deposits, forms, hot: temp("HOT"), warm: temp("WARM"), cold: temp("COLD"), pending_suggestions: pending ?? 0,
    chats_audited: ph.audit?.counts?.chats_audited ?? 0, mistakes: ph.audit?.counts?.mistakes ?? 0, failed_messages: ph.audit?.counts?.failed_messages ?? 0,
    questions: ph.proposals?.questions ?? 0, untouched_needs_staff: ph.staff_audit?.untouched_needs_staff ?? 0,
    insights: ph.deposit_compare?.insights ?? [],
  };
  const body = [
    `Morning report · ${ctx.reportDate}`,
    `${summary.chats_audited} bot chats audited (all, not a sample).`,
    `${summary.mistakes} real mistake(s) by the bot · ${summary.questions} question(s) it could not answer · ${summary.untouched_needs_staff} needs-staff lead(s) untouched for 12+ hours.`,
    `${summary.pending_suggestions} suggestion(s) waiting for approval.`,
    ...summary.insights,
  ].join("\n");
  await db().from("night_reports").update({ summary, body, status: "ready" }).eq("id", ctx.reportId);

  const { data: admins } = await db().from("members").select("id").eq("company_id", ctx.companyId).in("role", ["owner", "admin"]).eq("status", "active");
  for (const a of admins ?? []) await db().rpc("notify_member", { p_member: a.id, p_event: "morning_report", p_title: "Morning report is ready", p_body: `Yesterday: ${forms} filled in the form, ${deposits} paid. Now: ${summary.hot} hot, ${summary.warm} warm, ${summary.cold} cold`, p_link: "/morning-report" });

  await tellTeams(ctx);

  // WhatsApp to the owner via the approved template
  const number = String(ctx.settings?.owner_report_number ?? "").replace(/\D/g, "");
  let whatsapp = "no owner number";
  if (number) {
    const { data: ch } = await db().from("channels").select("id").eq("company_id", ctx.companyId).order("created_at").limit(1).single();
    // Reuse the owner's own contact and chat when they exist: never rename the contact or close a live chat.
    let { data: ct } = await db().from("contacts").select("id").eq("company_id", ctx.companyId).eq("wa_id", number).maybeSingle();
    if (!ct) ({ data: ct } = await db().from("contacts").insert({ company_id: ctx.companyId, wa_id: number, name: "Owner (morning report)" }).select("id").single());
    let { data: cv } = await db().from("conversations").select("id").eq("channel_id", ch!.id).eq("contact_id", ct!.id).maybeSingle();
    if (!cv) ({ data: cv } = await db().from("conversations").insert({ company_id: ctx.companyId, channel_id: ch!.id, contact_id: ct!.id, status: "closed" }).select("id").single());
    const d = new Date(ctx.reportDate + "T00:00:00Z").toLocaleDateString("ms-MY", { day: "numeric", month: "short" });
    const res = await sendViaGateway({ conversation_id: cv!.id, kind: "template", sender_type: "system", purpose: "system",
      template: { name: "laporan_pagi_v1", params: [d, String(summary.chats), String(summary.deposits), String(summary.pending_suggestions)] } });
    whatsapp = res.data.ok ? "sent" : `not sent: ${res.data.message ?? res.data.error}`;
    if (res.data.ok) await db().from("night_reports").update({ status: "sent", sent_at: new Date().toISOString() }).eq("id", ctx.reportId);
  }
  return { ...summary, whatsapp };
}

export async function runPhase(ctx: Ctx, phase: Phase) {
  const fn = { audit, staff_style: staffStyle, deposit_compare: depositCompare, proposals, staff_audit: staffAudit, test_changes: testChanges, report }[phase];
  const started = Date.now();
  let result: Record<string, unknown>;
  try {
    result = { ok: true, ...(await fn(ctx)) };
  } catch (e) {
    console.error("night phase", phase, e);
    result = { ok: false, error: (e as Error).message };
  }
  const { data: r } = await db().from("night_reports").select("phases").eq("id", ctx.reportId).single();
  await db().from("night_reports").update({ phases: { ...(r?.phases ?? {}), [phase]: { ...result, ran_at: new Date().toISOString(), ms: Date.now() - started } } }).eq("id", ctx.reportId);
  return result;
}

export async function contextFor(companyId: string, now: Date): Promise<Ctx> {
  const { data: co } = await db().from("companies").select("settings, timezone").eq("id", companyId).single();
  const w = reportWindow(now, co?.timezone);
  const { data: rep } = await db().from("night_reports").upsert({ company_id: companyId, report_date: w.date }, { onConflict: "company_id,report_date" }).select("id").single();
  return { companyId, reportId: rep!.id, reportDate: w.date, from: w.from, to: w.to, settings: co?.settings ?? {}, model: await modelFor(companyId) };
}
