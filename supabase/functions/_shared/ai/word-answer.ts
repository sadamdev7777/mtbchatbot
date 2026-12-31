// Bot review: a manager answers in a few words ("ya, seorang satu"); this puts them in the bot's voice.
import { db } from "../db.ts";
import { jsonOf, modelFor } from "./model.ts";
import { addClaudeSpend, modelName } from "./orchestrator.ts";

const RULES = `A manager of a Malaysian Muslim travel agency answered a question in a few words. Put exactly that answer in the voice of the agency's WhatsApp assistant.

- Keep every fact the manager gave and add none: no price, date, reason, promise or condition of your own. Not more certain than the manager was.
- Malaysian Malay, warm and short, as one person ("saya"), addressing the customer as cik / puan / tuan (never "anda", no Indonesian words, never "kunci seat": say "lock seat").
- answer: works for any customer who asks this question. 1 to 3 short sentences. Start with the answer itself.
- reply: a message to the one customer in this chat, in the language they write, using the title the chat already uses for them (tuan, encik, puan, cik). Answer what they asked, naturally, in 1 to 3 short sentences. No signature, nothing about an assistant, a manager, staff or a system. Do not name a day or time for a later reply.
- updates: when SAVED ANSWERS are listed, one entry for each. Rewrite it only as far as needed to agree with the manager's answer and keep everything else it says word for word. An answer that already agrees comes back unchanged. Leave answer empty only when nothing is left of it that the new answer does not say.
JSON only.`;

export interface Worded { answer: string; reply: string; updates: { id: string; question: string; before: string; answer: string }[] }

export async function wordAnswer(companyId: string, payload: Record<string, any>, short: string, wantReply: boolean): Promise<Worded> {
  const model = await modelFor(companyId);
  if (!model || model.mode === "mock") return { answer: short, reply: wantReply ? short : "", updates: [] };
  const { data: co } = await db().from("companies").select("settings").eq("id", companyId).single();
  const ids = ((payload.replaces ?? []) as string[]).slice(0, 12);
  const { data: old } = ids.length ? await db().from("official_answers").select("id, question, answer").eq("company_id", companyId).eq("status", "active").in("id", ids) : { data: [] };
  const saved = (old ?? []) as { id: string; question: string; answer: string }[];
  const chat = ((payload.context ?? []) as { who: string; text: string }[]).map((l) => `${l.who.toUpperCase()}: ${l.text}`).join("\n");
  const res = await model.call({
    purpose: "rewrite", model: modelName(co?.settings ?? {}, "chat"), maxTokens: 6000, effort: "low", system: [{ type: "text", text: RULES }],
    messages: [{ role: "user", content: `QUESTION: ${payload.question}\nPACKAGE: ${payload.package ?? "(general)"}\nMANAGER'S ANSWER: ${short}\n\nTHE CHAT IT CAME FROM:\n${chat || "(not available)"}\n\n${saved.length ? `SAVED ANSWERS:\n${saved.map((o, i) => `${i + 1}. ${o.question}\n${o.answer}`).join("\n\n")}\n\n` : ""}${wantReply ? "Write answer and reply." : "Write answer; leave reply empty."}` }],
    jsonSchema: { type: "object", additionalProperties: false, required: ["answer", "reply", "updates"], properties: { answer: { type: "string" }, reply: { type: "string" },
      updates: { type: "array", items: { type: "object", additionalProperties: false, required: ["no", "answer"], properties: { no: { type: "integer" }, answer: { type: "string" } } } } } },
  });
  await addClaudeSpend(companyId, res.costUsd);
  const r = jsonOf<{ answer: string; reply: string; updates: { no: number; answer: string }[] }>(res.content);
  // Never lose what the manager typed: without a usable result their own words are shown.
  return { answer: r?.answer?.trim() || short, reply: wantReply ? r?.reply?.trim() || short : "",
    // A saved answer the model did not mention stays as it is.
    updates: saved.map((o, i) => ({ id: o.id, question: o.question, before: o.answer, answer: r?.updates?.find((u) => u.no === i + 1)?.answer.trim() ?? o.answer })) };
}
