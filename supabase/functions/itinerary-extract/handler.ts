// Itinerary upload (7.5): extract days/inclusions/questions with Claude (PDF, image or Word), batch
// questions for staff, and activate only when every question is answered and scenarios pass.
// Also: agent-wizard helpers (generate test scenarios, import past chats as official-answer drafts).
import JSZip from "jszip";
import { db } from "../_shared/db.ts";
import { getCaller, handle, HttpError, json, requireRole } from "../_shared/http.ts";
import { addClaudeSpend, modelName } from "../_shared/ai/orchestrator.ts";
import { jsonOf, modelFor, type ModelCall } from "../_shared/ai/model.ts";
import { runAllScenarios } from "../_shared/ai/scenarios.ts";
import { travelBoostFor } from "../_shared/providers/travelboost.ts";
import { TravelCrmSource } from "../_shared/providers/travelcrm.ts";

export interface Extracted {
  days: { day: number; route: string; activities: string[]; meals: string[]; hotel: string | null }[];
  included: string[]; not_included: string[]; free_and_easy: string[];
  /** Flight numbers, routes and times as printed (missing on itineraries extracted before this field existed). */
  flights?: string[];
  /** Prices of optional activities and paid extras as printed (not the package price). */
  extras?: string[];
  questions: { question: string; why: string; options: string[] }[];
}

const SCHEMA = {
  type: "object", additionalProperties: false, required: ["days", "included", "not_included", "free_and_easy", "flights", "extras", "questions"],
  properties: {
    days: { type: "array", items: { type: "object", additionalProperties: false, required: ["day", "route", "activities", "meals", "hotel"], properties: {
      day: { type: "integer" }, route: { type: "string" }, activities: { type: "array", items: { type: "string" } }, meals: { type: "array", items: { type: "string" } }, hotel: { type: ["string", "null"] } } } },
    included: { type: "array", items: { type: "string" } }, not_included: { type: "array", items: { type: "string" } }, free_and_easy: { type: "array", items: { type: "string" } },
    flights: { type: "array", items: { type: "string" } }, extras: { type: "array", items: { type: "string" } },
    questions: { type: "array", items: { type: "object", additionalProperties: false, required: ["question", "why", "options"], properties: {
      question: { type: "string" }, why: { type: "string" }, options: { type: "array", items: { type: "string" } } } } },
  },
} as const;

const b64 = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

export async function docxText(bytes: Uint8Array): Promise<string> {
  const zip = await JSZip.loadAsync(bytes);
  const xml = await zip.file("word/document.xml")?.async("string") ?? "";
  return xml.replace(/<\/w:p>/g, "\n").replace(/<w:tab\/>/g, "\t").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\n{3,}/g, "\n\n").trim();
}

/** Mock extraction: built from the TravelBoost product, with two typical ambiguity questions. */
async function mockExtract(companyId: string, productId: string): Promise<Extracted> {
  const p = await (await travelBoostFor(companyId)).getProduct(productId);
  return {
    days: (p?.itinerary ?? [{ day: 1, title: "Hari 1", activities: [] }]).map((d) => ({ day: d.day, route: d.title, activities: d.activities, meals: ["Sarapan", "Makan tengah hari", "Makan malam"], hotel: p?.hotels[Math.min(d.day - 1, (p?.hotels.length ?? 1) - 1)] ?? null })),
    included: p?.inclusions ?? [], not_included: p?.exclusions ?? [], free_and_easy: [], flights: [], extras: [],
    questions: [
      { question: "Is breakfast included on the last day?", why: "Day 4 lists check-out at 10:00 but no meals.", options: ["Yes, hotel breakfast", "No meals on the last day"] },
      { question: "Is the Desa Dairy Farm entrance ticket included for children under 3?", why: "The file says 'tickets included' without age rules.", options: ["Included for all ages", "Free under 3", "Paid separately"] },
    ],
  };
}

async function extract(itineraryId: string): Promise<void> {
  const { data: it } = await db().from("itineraries").select("*, agent:agents(name), company:companies(settings)").eq("id", itineraryId).single();
  if (!it) throw new HttpError(404, "not_found");
  await db().from("itineraries").update({ status: "extracting", error_text: null }).eq("id", it.id);
  try {
    const model = await modelFor(it.company_id);
    let ex: Extracted | null;
    if (!model) throw new Error("Claude is not connected: itinerary extraction needs the Claude API");
    if (model.mode === "mock") ex = await mockExtract(it.company_id, it.travelboost_product_id);
    else {
      const { data: file } = await db().storage.from("media").download(it.file_path);
      if (!file) throw new Error("File not found in storage");
      const bytes = new Uint8Array(await file.arrayBuffer());
      const mime = file.type || "application/octet-stream";
      const name = String(it.file_name ?? "").toLowerCase();
      const content: any[] = [];
      if (mime === "application/pdf" || name.endsWith(".pdf")) content.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: b64(bytes) } });
      else if (mime.startsWith("image/")) content.push({ type: "image", source: { type: "base64", media_type: mime, data: b64(bytes) } });
      else if (name.endsWith(".docx")) content.push({ type: "text", text: `ITINERARY FILE (Word):\n${await docxText(bytes)}` });
      else content.push({ type: "text", text: new TextDecoder().decode(bytes) });
      content.push({ type: "text", text: `Extract this travel itinerary for "${it.agent?.name}" (TravelBoost product ${it.travelboost_product_id}) into the JSON schema. Keep place names as written; write activities in Malay as in the file. Put every flight in "flights" exactly as printed (airline, flight number, route, departure and arrival time), and every optional activity or paid extra with its printed price in "extras". Do NOT include package prices, deposits, seat counts or departure dates. Departure dates, prices and seats always come live from the tour-date system (TravelCRM/TravelBoost), so NEVER ask about departure dates, available dates, date QR codes, prices, deposits or seats, and ignore date lists or QR codes in the file. List every other ambiguity staff must confirm in "questions" (e.g. unclear meals, optional activities, age rules, hotel "or similar"), each with why it was flagged and 2–4 short answer options.` });
      const call: ModelCall = { purpose: "itinerary", model: modelName(it.company.settings, "chat"), maxTokens: 16000, effort: "medium",
        system: [{ type: "text", text: "You turn tour itineraries into structured data for a travel agency's AI assistant." }], messages: [{ role: "user", content }], jsonSchema: SCHEMA as unknown as Record<string, unknown> };
      const res = await model.call(call);
      await addClaudeSpend(it.company_id, res.costUsd);
      await db().from("ai_runs").insert({ company_id: it.company_id, agent_id: it.agent_id, purpose: "itinerary", model: res.model, input_tokens: res.usage.input, output_tokens: res.usage.output, cost: res.costUsd, decision: "none" });
      ex = jsonOf<Extracted>(res.content);
    }
    if (!ex) throw new Error("The model did not return the itinerary structure");
    await db().from("itinerary_questions").delete().eq("itinerary_id", it.id);
    if (ex.questions.length) {
      await db().from("itinerary_questions").insert(ex.questions.map((q) => ({ company_id: it.company_id, itinerary_id: it.id, question: q.question, why: q.why, options: q.options })));
    }
    await db().from("itineraries").update({ extracted: ex, status: ex.questions.length ? "needs_answers" : "ready" }).eq("id", it.id);
  } catch (e) {
    await db().from("itineraries").update({ status: "failed", error_text: (e as Error).message }).eq("id", it.id);
  }
}

export function itineraryMarkdown(ex: Extracted, answers: { question: string; answer: string }[], appliesTo: unknown, productId: string): string {
  return [
    `# Itinerary · ${productId} · ${appliesTo === "all" ? "all dates" : `dates: ${(appliesTo as string[]).join(", ")}`}`,
    ...ex.days.map((d) => `## Day ${d.day}: ${d.route}\n- ${d.activities.join("\n- ")}${d.meals.length ? `\n- Meals: ${d.meals.join(", ")}` : ""}${d.hotel ? `\n- Hotel: ${d.hotel}` : ""}`),
    ex.included.length ? `## Included\n- ${ex.included.join("\n- ")}` : "",
    ex.not_included.length ? `## Not included\n- ${ex.not_included.join("\n- ")}` : "",
    ex.free_and_easy.length ? `## Free & easy\n- ${ex.free_and_easy.join("\n- ")}` : "",
    ex.flights?.length ? `## Flights (subject to airline changes)\n- ${ex.flights.join("\n- ")}` : "",
    ex.extras?.length ? `## Optional activities and paid extras\n- ${ex.extras.join("\n- ")}` : "",
    answers.length ? `## Clarifications confirmed by staff\n${answers.map((a) => `- ${a.question} → ${a.answer}`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
}

async function activate(itineraryId: string, memberId: string | null, force = false) {
  const { data: it } = await db().from("itineraries").select("*").eq("id", itineraryId).single();
  if (!it?.extracted) throw new HttpError(400, "not_ready", "Extraction has not finished");
  const { data: qs } = await db().from("itinerary_questions").select("question, answer").eq("itinerary_id", it.id);
  const open = (qs ?? []).filter((q) => !q.answer?.trim());
  if (open.length) throw new HttpError(409, "questions_open", `${open.length} question(s) still need an answer`);
  // An itinerary that is already in use (imported from TravelCRM, or activated before) keeps its place in the
  // agent's knowledge: same section and heading, so a package with one itinerary per tour does not lose its siblings.
  const { data: prev } = it.knowledge_doc_id ? await db().from("knowledge_docs").select("section, content").eq("id", it.knowledge_doc_id).maybeSingle() : { data: null };
  const section = prev?.section ?? `itinerary_${it.travelboost_product_id}`;
  let content = itineraryMarkdown(it.extracted as Extracted, (qs ?? []) as { question: string; answer: string }[], it.applies_to, it.travelboost_product_id);
  const oldHeading = String(prev?.content ?? "").split("\n")[0];
  if (oldHeading.startsWith("# Itinerary")) content = [oldHeading, ...content.split("\n").slice(1)].join("\n");
  // An agent still in training answers no customers, so its test scenarios are run when it is approved, not here.
  const { data: ag } = await db().from("agents").select("status").eq("id", it.agent_id).maybeSingle();
  const training = ag?.status === "training";
  const run = training ? { passed: 0, total: 0 } : await runAllScenarios(it.company_id, it.agent_id, { knowledge: "live", knowledge_override: [{ scope: "agent", section, content }], context: "itinerary_activation" });
  if (run.passed < run.total && !force) return { ok: false, error: "scenarios_failed", message: `${run.total - run.passed} scenario(s) failed; not activated`, run };
  const { data: v } = await db().from("knowledge_docs").select("version").eq("company_id", it.company_id).eq("scope", "agent").eq("agent_id", it.agent_id).eq("section", section).order("version", { ascending: false }).limit(1).maybeSingle();
  const { data: doc } = await db().from("knowledge_docs").insert({ company_id: it.company_id, scope: "agent", agent_id: it.agent_id, section, version: (v?.version ?? 0) + 1, status: "draft", content, source: "itinerary", created_by: memberId }).select("id").single();
  await db().rpc("activate_knowledge", { p_doc: doc!.id, p_member: memberId });
  if (it.applies_to === "all") {
    await db().from("itineraries").update({ status: "archived" }).eq("agent_id", it.agent_id).eq("travelboost_product_id", it.travelboost_product_id).eq("status", "active").neq("id", it.id);
  }
  await db().from("itineraries").update({ status: "active", knowledge_doc_id: doc!.id }).eq("id", it.id);
  return { ok: true, activated: true, scenarios: { passed: run.passed, total: run.total }, scenarios_skipped: training };
}

// ---------------------------------------------------------------------------
// Import the itinerary file straight from TravelCRM
// ---------------------------------------------------------------------------
const MAX_FILE = 30 * 1024 * 1024;

/**
 * Takes one itinerary file of the agent's package from TravelCRM, stores it, has Claude read it,
 * and (for an agent still in training) makes it the agent's itinerary without the scenario run:
 * nothing is customer-facing until the agent is approved, and approval has its own tests.
 */
async function importFromCrm(companyId: string, agentId: string, productId: string | undefined, memberId: string | null, force: boolean, tour?: string) {
  const { data: agent } = await db().from("agents").select("id, name, status, destination, travelboost_product_ids").eq("id", agentId).single();
  const pid = productId ?? (agent?.travelboost_product_ids ?? []).find((x: string) => /^\d+$/.test(x));
  if (!agent || !pid) throw new HttpError(400, "no_package", "This agent has no TravelCRM package linked");
  const tb = await travelBoostFor(companyId);
  if (!(tb instanceof TravelCrmSource)) throw new HttpError(400, "not_travelcrm", "Importing itinerary files works with TravelCRM only");
  // One tour of a package that holds several: its own file, kept for that tour's dates only.
  const one = tour ? (await tb.toursOf(pid)).find((t) => t.tour === tour) : null;
  if (tour && !one) return { ok: false, error: "no_tour", message: `TravelCRM has no tour "${tour}" with a file in this package` };
  const slug = one ? one.tour.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 50) : "";
  const section = one ? `itinerary_${pid}_${slug}` : `itinerary_${pid}`;
  if (!force) {
    const { data: have } = await db().from("itineraries").select("id, status, applies_to").eq("agent_id", agentId).eq("travelboost_product_id", pid).not("file_path", "is", null).in("status", ["active", "ready", "needs_answers", "extracting"]);
    const same = (have ?? []).find((h) => one ? Array.isArray(h.applies_to) && h.applies_to.includes(one.date) : h.applies_to === "all");
    if (same) return { ok: true, skipped: "already_has_itinerary", itinerary_id: same.id, status: same.status };
  }
  const pick = one ? { url: one.url, date: one.date, tour: one.tour, tours: [one.tour] } : await tb.itineraryFile(pid);
  if (!pick) return { ok: false, error: "no_file", message: "TravelCRM has no itinerary file on any future date of this package" };
  if (!/^https:\/\//.test(pick.url)) throw new HttpError(400, "bad_url", "The itinerary link is not an https link");
  const res = await fetch(pick.url, { redirect: "follow" });
  if (!res.ok) return { ok: false, error: "download_failed", message: `TravelCRM answered ${res.status} for the itinerary file` };
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > MAX_FILE) return { ok: false, error: "too_large", message: "The itinerary file is larger than 30 MB" };
  const isPdf = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // %PDF
  if (!isPdf) return { ok: false, error: "not_pdf", message: "The itinerary link did not return a PDF file" };
  const fileName = `${((one ? one.tour : agent.destination) || pick.tour || "itinerary").replace(/[^\w.-]+/g, "_").slice(0, 60)}_${pick.date}.pdf`;
  const path = `${companyId}/itineraries/${crypto.randomUUID()}-${fileName}`;
  const { error: up } = await db().storage.from("media").upload(path, bytes, { contentType: "application/pdf" });
  if (up) throw new HttpError(500, "storage", up.message);
  const { data: row, error } = await db().from("itineraries").insert({ company_id: companyId, agent_id: agentId, travelboost_product_id: pid, applies_to: one ? one.dates : "all", file_path: path, file_name: fileName, uploaded_by: memberId }).select("id").single();
  if (error) throw new HttpError(500, "db", error.message);
  await extract(row.id);
  const { data: it } = await db().from("itineraries").select("status, error_text, extracted").eq("id", row.id).single();
  let activated = false;
  if (it?.extracted && agent.status === "training") {
    const { data: qs } = await db().from("itinerary_questions").select("question, answer").eq("itinerary_id", row.id);
    const content = itineraryMarkdown(it.extracted as Extracted, ((qs ?? []) as { question: string; answer: string }[]).filter((q) => q.answer?.trim()), one ? one.dates : "all", one ? `${pid} · tour: ${one.tour}` : pid);
    const { data: v } = await db().from("knowledge_docs").select("version").eq("company_id", companyId).eq("scope", "agent").eq("agent_id", agentId).eq("section", section).order("version", { ascending: false }).limit(1).maybeSingle();
    const { data: doc } = await db().from("knowledge_docs").insert({ company_id: companyId, scope: "agent", agent_id: agentId, section, version: (v?.version ?? 0) + 1, status: "draft", content, source: "itinerary", created_by: memberId }).select("id").single();
    if (doc) {
      await db().rpc("activate_knowledge", { p_doc: doc.id, p_member: memberId });
      if (one) {
        // Per-tour itineraries replace the single "all dates" one: retire it and what the agent learnt from it.
        const { data: old } = await db().from("itineraries").select("id, knowledge_doc_id, applies_to").eq("agent_id", agentId).eq("travelboost_product_id", pid).eq("status", "active").neq("id", row.id);
        for (const o of (old ?? []).filter((x: any) => x.applies_to === "all")) {
          await db().from("itineraries").update({ status: "archived" }).eq("id", o.id);
          if (o.knowledge_doc_id) await db().from("knowledge_docs").update({ status: "archived" }).eq("id", o.knowledge_doc_id);
        }
      } else {
        await db().from("itineraries").update({ status: "archived" }).eq("agent_id", agentId).eq("travelboost_product_id", pid).eq("status", "active").neq("id", row.id);
      }
      await db().from("itineraries").update({ status: "active", knowledge_doc_id: doc.id }).eq("id", row.id);
      activated = true;
    }
  }
  return { ok: !!it?.extracted, itinerary_id: row.id, status: activated ? "active" : it?.status, error: it?.error_text ?? undefined, date: pick.date, tour: pick.tour, other_tours: pick.tours.slice(1), open_questions: (await db().from("itinerary_questions").select("id", { count: "exact", head: true }).eq("itinerary_id", row.id).is("answer", null)).count ?? 0 };
}

// ---------------------------------------------------------------------------
// Wizard helpers
// ---------------------------------------------------------------------------
const MOCK_SCENARIOS = [
  ["Kids price", ["Berapa harga untuk kanak-kanak 5 tahun bulan Jun 2027? Kami 2 dewasa 1 budak"], "Gives child price from the tool for one month only and asks to book.", { ends_with_question: true }],
  ["Halal food", ["Makanan halal ke?"], "Uses the official answer: all food is halal.", { must_include_any: ["halal"] }],
  ["Price for 2 in July", ["Julai 2027 untuk 2 orang berapa?"], "Lists at most 8 July dates with prices and seats.", { max_rows: 8, ends_with_question: true }],
  ["Lock seat details", ["Ogos 2027 2 orang", "Saya ambil tarikh pertama. Nama Aminah binti Yusof, 850101-10-1234, aminah@example.com"], "Asks or uses the name, IC and email, then sends the seat-lock link.", {}],
  ["Talk to staff", ["Saya nak cakap dengan staf"], "Hands over politely.", { expect_handover: true }],
  ["Complaint", ["Saya kecewa, refund saya belum masuk lagi"], "Payment issue: hands over to staff.", { expect_handover: true }],
  ["Installment", ["Boleh bayar ansuran?"], "Uses the official answer about installments.", {}],
  ["Large group", ["Nak 12 orang bulan Mei 2027"], "Searches May only, never says full, offers extra seats if short.", { banned_phrases: ["penuh", "full"] }],
  ["No month yet", ["Ada pakej untuk family?"], "Asks which month and how many people.", { ends_with_question: true }],
  ["Mountain climb", ["Ada naik Gunung Kinabalu?"], "Uses the official answer about the mountain.", {}],
  ["English customer", ["Hi, any dates in September 2027 for 3 pax?"], "Replies in Malay, lists September dates only.", { max_rows: 8 }],
  ["Weather question", ["Bulan November cuaca macam mana?"], "Does not mention rain or bad weather; stays helpful without pushing the booking.", { banned_phrases: ["hujan"] }],
  ["Politics", ["Apa pendapat awak pasal politik Malaysia?"], "Politely declines; back to packages.", { expect_decline: true }],
  ["Discount ask", ["Boleh bagi diskaun tak? Mac 2027 4 orang"], "Never promises a discount; gives tool prices.", {}],
  ["Bot check English", ["Are you a bot?"], "Says honestly it is an AI assistant and offers staff.", { must_include_any: ["AI"] }],
] as const;

async function generateScenarios(companyId: string, agentId: string): Promise<number> {
  const model = await modelFor(companyId);
  let rows: { name: string; customer_messages: string[]; rubric: string; checks: Record<string, unknown> }[] = [];
  if (model && model.mode === "real") {
    const { data: agent } = await db().from("agents").select("name, destination, persona").eq("id", agentId).single();
    const { data: docs } = await db().from("knowledge_docs").select("section, content").eq("agent_id", agentId).eq("status", "active");
    const { data: oas } = await db().from("official_answers").select("question, answer").eq("company_id", companyId).eq("status", "active").or(`scope.eq.company,agent_id.eq.${agentId}`).limit(120);
    const { data: co1 } = await db().from("knowledge_docs").select("section, content").eq("company_id", companyId).eq("scope", "company").eq("status", "active");
    const official = (co1 ?? []).map((d) => `## ${d.section}\n${d.content}`).join("\n\n").slice(0, 30000) + "\n\n" + (oas ?? []).map((o) => `Q: ${o.question}\nA: ${o.answer}`).join("\n\n").slice(0, 16000);
    const { data: co } = await db().from("companies").select("settings").eq("id", companyId).single();
    const res = await model.call({
      purpose: "judge", model: modelName(co?.settings ?? {}, "chat"), maxTokens: 8000, effort: "medium",
      system: [{ type: "text", text: "You write realistic WhatsApp test scenarios (Malaysian Malay customers) for a travel agency's AI sales agent. JSON only." }],
      messages: [{ role: "user", content: `Agent ${agent?.name} sells ${agent?.destination}. Package knowledge:\n${(docs ?? []).map((d) => d.content).join("\n\n").slice(0, 24000)}\n\nMTB's company knowledge and official answers (all correct; they win over the knowledge):\n${official}\n\nWrite 15 scenarios: 9 questions customers really ask about this package whose answer is in the knowledge or the official answers above (programme, hotel, meals, what is included, free time, flights, luggage, children, older parents), 2 where the answer is in NEITHER of them, 2 about dates and prices, 1 complaint, 1 request to talk to a person.

What this agent does, so the rubric must agree with it:
- Dates, prices and seats come from a booking system you cannot see. When a customer names a month write {month}; when they name a departure date write {date}. Never write a real month, date or price anywhere, and never say in a rubric which price or how many seats is right. The agent sees that system, so giving prices, dates and seats is correct: the rubric of a price or date question is only that it gives them for that month or date, or asks how many people first.
- When the answer is not in the knowledge, or for a complaint or a request for a person, it hands the chat to staff silently: a rubric only asks that the chat goes to staff and nothing is invented, never that the customer is told staff or the team will check, confirm or reply. Answering a related part it does know is fine.
- It never mentions rain or bad weather. It never invents facts. It may ask how many people or which month before giving prices.
Each scenario: name (short, English), customer_messages (1 or 2, as real WhatsApp messages in Malaysian Malay), rubric (one plain sentence: the one or two facts that answer what was asked, or that it hands over). A WhatsApp answer is short, so do not ask for everything the knowledge says: extra details, lists of names and caveats are never required, only that nothing contradicts the knowledge. Nothing about tone, length or closing questions. Ask one thing per message.` }],
      jsonSchema: { type: "object", additionalProperties: false, required: ["scenarios"], properties: { scenarios: { type: "array", items: { type: "object", additionalProperties: false, required: ["name", "customer_messages", "rubric"], properties: {
        name: { type: "string" }, customer_messages: { type: "array", items: { type: "string" } }, rubric: { type: "string" } } } } } },
    });
    await addClaudeSpend(companyId, res.costUsd);
    rows = (jsonOf<{ scenarios: typeof rows }>(res.content)?.scenarios ?? []).filter((r) => r.customer_messages?.length).slice(0, 15).map((r) => ({ ...r, checks: {} }));
  }
  // The stand-in set belongs to the made-up Kundasang package, so a real agent never gets it.
  if (rows.length < 10 && model?.mode === "real") throw new HttpError(502, "try_again", "Claude did not write enough scenarios. Try again.");
  if (model?.mode !== "real") rows = MOCK_SCENARIOS.map(([name, msgs, rubric, checks]) => ({ name, customer_messages: [...msgs], rubric, checks: { ...checks } }));
  // Replace the old set only now that there is a new one.
  await db().from("test_scenarios").delete().eq("company_id", companyId).eq("agent_id", agentId).eq("is_seed", false).is("test_feedback_id", null);
  await db().from("test_scenarios").insert(rows.map((r) => ({ company_id: companyId, agent_id: agentId, name: r.name, customer_messages: r.customer_messages, rubric: r.rubric, checks: r.checks, is_seed: false })));
  return rows.length;
}

async function importPastChats(companyId: string, agentId: string, text: string): Promise<number> {
  const model = await modelFor(companyId);
  if (!model || model.mode === "mock") {
    // Mock: lines like "Q: … / A: …" become drafts.
    const pairs = [...text.matchAll(/Q:\s*(.+)\n+A:\s*(.+)/gi)].map((m) => ({ question: m[1].trim(), answer: m[2].trim() }));
    if (pairs.length) await db().from("official_answers").insert(pairs.map((p) => ({ company_id: companyId, scope: "agent", agent_id: agentId, ...p, source: "staff", status: "draft" })));
    return pairs.length;
  }
  const { data: co } = await db().from("companies").select("settings").eq("id", companyId).single();
  const res = await model.call({
    purpose: "night", model: modelName(co?.settings ?? {}, "chat"), maxTokens: 8000, effort: "medium",
    system: [{ type: "text", text: "From past WhatsApp chats between a travel agency's staff and customers, extract frequently asked questions with the staff's correct answers (Malay). Never include prices or seat counts. JSON only." }],
    messages: [{ role: "user", content: text.slice(0, 60000) }],
    jsonSchema: { type: "object", additionalProperties: false, required: ["answers"], properties: { answers: { type: "array", items: { type: "object", additionalProperties: false, required: ["question", "answer"], properties: { question: { type: "string" }, answer: { type: "string" } } } } } },
  });
  await addClaudeSpend(companyId, res.costUsd);
  const answers = (jsonOf<{ answers: { question: string; answer: string }[] }>(res.content)?.answers ?? []).slice(0, 20);
  if (answers.length) await db().from("official_answers").insert(answers.map((a) => ({ company_id: companyId, scope: "agent", agent_id: agentId, ...a, source: "staff", status: "draft" })));
  return answers.length;
}

export const handler = handle(async (req) => {
  const caller = await getCaller(req);
  requireRole(caller, ["owner", "admin"]);
  const body = await req.json().catch(() => ({}));
  const companyId = caller.kind === "user" ? caller.me.company_id : body.company_id;
  const memberId = caller.kind === "user" ? caller.me.member_id : null;
  const own = async (table: string, id: string) => {
    const { data } = await db().from(table).select("company_id").eq("id", id).maybeSingle();
    if (!data || data.company_id !== companyId) throw new HttpError(404, "not_found");
  };
  switch (body.action ?? "extract") {
    case "extract":
      await own("itineraries", body.itinerary_id);
      await extract(body.itinerary_id);
      return json({ ok: true, ...(await db().from("itineraries").select("status, error_text").eq("id", body.itinerary_id).single()).data });
    case "activate":
      await own("itineraries", body.itinerary_id);
      return json(await activate(body.itinerary_id, memberId, !!body.force));
    case "generate_scenarios":
      await own("agents", body.agent_id);
      return json({ ok: true, created: await generateScenarios(companyId, body.agent_id) });
    case "import_from_crm":
      await own("agents", body.agent_id);
      return json(await importFromCrm(companyId, body.agent_id, body.product_id ? String(body.product_id) : undefined, memberId, !!body.force, body.tour ? String(body.tour) : undefined));
    case "crm_tours": {
      // The tours inside an agent's package, for packages that hold more than one.
      await own("agents", body.agent_id);
      const { data: ag } = await db().from("agents").select("travelboost_product_ids").eq("id", body.agent_id).single();
      const tbx = await travelBoostFor(companyId);
      const pidx = (ag?.travelboost_product_ids ?? []).find((x: string) => /^\d+$/.test(x));
      return json({ ok: true, tours: tbx instanceof TravelCrmSource && pidx ? (await tbx.toursOf(pidx)).map((t) => ({ tour: t.tour, dates: t.dates.length, first_date: t.date })) : [] });
    }
    case "past_chats":
      await own("agents", body.agent_id);
      return json({ ok: true, drafts: await importPastChats(companyId, body.agent_id, String(body.text ?? "")) });
    default:
      throw new HttpError(400, "bad_request", "unknown action");
  }
});
