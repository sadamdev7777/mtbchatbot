// AI orchestrator: debounce, router, agent run, re-check, send (or draft).
import { db, userDb } from "../_shared/db.ts";
import { background, getCaller, handle, HttpError, json } from "../_shared/http.ts";
import { handleInbound, processConversation, rewriteDraft, sweep } from "../_shared/ai/orchestrator.ts";
import { invokeFunction } from "../_shared/functions.ts";
import { sandboxTurn } from "../_shared/ai/sandbox.ts";
import { PER_REQUEST, preparedScenarios, runAllScenarios } from "../_shared/ai/scenarios.ts";
import { applyFeedback, learnFromFeedback } from "../_shared/ai/feedback.ts";
import { wordAnswer } from "../_shared/ai/word-answer.ts";
import { saveLesson } from "../_shared/ai/lessons.ts";
import { applyCloseFlow, revertCloseFlow, startCloseFlow } from "../_shared/ai/close-flow-apply.ts";

export const handler = handle(async (req) => {
  const caller = await getCaller(req);
  const body = await req.json().catch(() => ({}));
  switch (body.action) {
    case "inbound": {
      if (caller.kind !== "service") throw new HttpError(403, "forbidden");
      const work = handleInbound(body.conversation_id, body.message_id);
      if (body.wait) return json({ ok: true, decision: await work });
      background(work);
      return json({ ok: true, queued: true });
    }
    case "process": {
      if (caller.kind !== "service") throw new HttpError(403, "forbidden");
      return json({ ok: true, ...(await processConversation(body.conversation_id)) });
    }
    case "draft_now": {
      // A staff member pressed "AI draft": the agent writes a suggested reply for them to check. Nothing is sent.
      if (caller.kind !== "user" || caller.me.role === "accounts") throw new HttpError(403, "forbidden");
      const { data: visible } = await userDb(caller.jwt).rpc("can_see_conversation_id", { conv: body.conversation_id });
      if (!visible) throw new HttpError(404, "not_found");
      const r = await processConversation(body.conversation_id, { forceDraft: true });
      return json({ ok: true, ...r });
    }
    case "sweep": {
      if (caller.kind !== "service") throw new HttpError(403, "forbidden");
      return json({ ok: true, swept: await sweep() });
    }
    case "rewrite_draft": {
      if (caller.kind !== "user") throw new HttpError(403, "forbidden");
      const { data: d } = await db().from("ai_drafts").select("conversation_id, company_id").eq("id", body.draft_id).maybeSingle();
      if (!d || d.company_id !== caller.me.company_id) throw new HttpError(404, "not_found");
      return json({ ok: true, body: await rewriteDraft(body.draft_id, body.instruction ?? "shorter") });
    }
    case "sandbox": {
      if (caller.kind === "user" && !["owner", "admin", "team_lead"].includes(caller.me.role)) throw new HttpError(403, "forbidden");
      const companyId = caller.kind === "user" ? caller.me.company_id : body.company_id;
      return json({ ok: true, ...(await sandboxTurn(companyId, body)) });
    }
    case "run_scenarios": {
      if (caller.kind === "user" && !["owner", "admin", "team_lead"].includes(caller.me.role)) throw new HttpError(403, "forbidden");
      const companyId = caller.kind === "user" ? caller.me.company_id : body.company_id;
      const { data: ag } = await db().from("agents").select("id").eq("id", body.agent_id).eq("company_id", companyId).maybeSingle();
      if (!ag) throw new HttpError(404, "not_found");
      if (body.background) {
        // About 30 scenarios take longer than a request may last: answer now, and the page follows test_runs by batch.
        const batchId = caller.kind === "service" && body.batch_id ? String(body.batch_id) : crypto.randomUUID();
        const { scenarios } = await preparedScenarios(companyId, body.agent_id, { scenarioIds: body.scenario_ids })
          .catch((e) => { throw new HttpError(400, "bad_request", e.message === "no_dates_on_sale" ? "This package has no dates on sale, so there is nothing to test with." : e.message); });
        // Trying another model is for MTB's own trials only, and never counts as a go-live test.
        const trial = caller.kind === "service" && body.model ? String(body.model) : undefined;
        const ids = scenarios.map((s) => s.id), context = trial ? "manual" : body.context ?? "manual";
        background((async () => {
          if (ids.length) await runAllScenarios(companyId, body.agent_id, { knowledge: trial && body.knowledge === "draft" ? "draft" : "live", ...(trial && body.short_rules ? { short_rules: true } : {}), context, scenarioIds: ids.slice(0, PER_REQUEST), batchId, retry: true, model_override: trial });
          // The rest continues in a new request, under the same batch.
          if (ids.length > PER_REQUEST) await invokeFunction("ai-orchestrator", { action: "run_scenarios", background: true, company_id: companyId, agent_id: body.agent_id, context, batch_id: batchId, scenario_ids: ids.slice(PER_REQUEST), ...(trial ? { model: trial, short_rules: body.short_rules, knowledge: body.knowledge } : {}) });
        })());
        return json({ ok: true, batch_id: batchId, total: scenarios.length });
      }
      return json({ ok: true, ...(await runAllScenarios(companyId, body.agent_id, { knowledge: body.knowledge ?? "live", context: body.context ?? "manual", scenarioIds: body.scenario_ids })) });
    }
    case "test_feedback": {
      // Owner/admin feedback on a test chat → lessons (pending) + regression scenarios (off until applied).
      if (caller.kind !== "user" || !["owner", "admin"].includes(caller.me.role)) throw new HttpError(403, "forbidden");
      if (!body.agent_id || !Array.isArray(body.transcript) || !body.transcript.length) throw new HttpError(400, "bad_request", "agent_id and transcript are required");
      return json({ ok: true, ...(await learnFromFeedback(caller.me.company_id, caller.me.member_id, body)) });
    }
    case "apply_feedback": {
      if (caller.kind !== "user" || !["owner", "admin"].includes(caller.me.role)) throw new HttpError(403, "forbidden");
      const { data: fb } = await db().from("test_feedback").select("id").eq("id", body.feedback_id).eq("company_id", caller.me.company_id).maybeSingle();
      if (!fb) throw new HttpError(404, "not_found");
      background(applyFeedback(caller.me.company_id, caller.me.member_id, fb.id, body.suggestion_ids ?? []).catch(() => {}));
      return json({ ok: true, queued: true });
    }
    case "save_lesson": {
      // Teach an agent a reply or a rule (Train tab, or "Teach" on a message in the Inbox). Checked against the fixed rules first.
      if (caller.kind !== "user" || !["owner", "admin", "team_lead"].includes(caller.me.role)) throw new HttpError(403, "forbidden");
      if (!body.agent_id || !body.lesson) throw new HttpError(400, "bad_request", "agent_id and lesson are required");
      const r = await saveLesson(caller.me.company_id, caller.me.member_id, body.agent_id, body.lesson, { kind: body.message_id ? "inbox" : "manual", message_id: body.message_id ?? null })
        .catch((e) => { throw new HttpError(e.message === "agent_not_found" ? 404 : 400, "bad_request", e.message); });
      return json({ ok: true, ...r });
    }
    case "word_answer": {
      // Bot review: a manager typed a few words; they come back as the bot's answer and, when wanted, a reply to the customer. Nothing is saved or sent here.
      if (caller.kind !== "user" || caller.me.role === "accounts") throw new HttpError(403, "forbidden");
      // Read as the person asking, so nobody works on a question they may not see.
      const { data: s } = await userDb(caller.jwt).from("suggestions").select("payload").eq("id", body.suggestion_id).maybeSingle();
      if (!s) throw new HttpError(404, "not_found");
      const short = String(body.short ?? "").trim().slice(0, 1500);
      if (!short) throw new HttpError(400, "bad_request", "Type the answer first.");
      return json({ ok: true, ...(await wordAnswer(caller.me.company_id, s.payload, short, !!body.reply)) });
    }
    case "save_close_flow": {
      // Owner/admin changes how an agent closes a sale: tested first, live only when the scenarios pass.
      if (caller.kind !== "user" || !["owner", "admin"].includes(caller.me.role)) throw new HttpError(403, "forbidden");
      if (!body.agent_id || !body.flow) throw new HttpError(400, "bad_request", "agent_id and flow are required");
      const started = await startCloseFlow(caller.me.company_id, caller.me.member_id, body.agent_id, body.flow)
        .catch((e) => { throw e.message === "agent_not_found" ? new HttpError(404, "not_found", e.message) : new HttpError(409, "conflict", e.message); });
      background(applyCloseFlow(caller.me.company_id, started.version_id).catch(() => {}));
      return json({ ok: true, queued: true, ...started });
    }
    case "revert_close_flow": {
      if (caller.kind !== "user" || !["owner", "admin"].includes(caller.me.role)) throw new HttpError(403, "forbidden");
      const r = await revertCloseFlow(caller.me.company_id, caller.me.member_id, body.version_id).catch((e) => { throw new HttpError(404, "not_found", e.message); });
      return json({ ok: true, ...r });
    }
    case "activate_knowledge": {
      // Saved scenarios run before any knowledge version is activated.
      if (caller.kind === "user" && !["owner", "admin"].includes(caller.me.role)) throw new HttpError(403, "forbidden");
      const { data: doc } = await db().from("knowledge_docs").select("*").eq("id", body.doc_id).single();
      if (!doc || (caller.kind === "user" && doc.company_id !== caller.me.company_id)) throw new HttpError(404, "not_found");
      const agents = doc.scope === "agent" ? [doc.agent_id] : ((await db().from("agents").select("id").eq("company_id", doc.company_id).eq("status", "live")).data ?? []).map((a) => a.id);
      const override = [{ scope: doc.scope, section: doc.section, content: doc.content }];
      const runs = [];
      for (const a of agents) runs.push({ agent_id: a, ...(await runAllScenarios(doc.company_id, a, { knowledge: "live", knowledge_override: override, context: "knowledge_activation" })) });
      const failed = runs.flatMap((r) => r.results.filter((x) => !x.passed).map((x) => ({ agent_id: r.agent_id, scenario: x.name, failures: x.failures })));
      if (failed.length && !body.force) return json({ ok: false, error: "scenarios_failed", message: `${failed.length} scenario(s) failed; not activated`, failed });
      await db().rpc("activate_knowledge", { p_doc: doc.id, p_member: caller.kind === "user" ? caller.me.member_id : null });
      return json({ ok: true, activated: true, runs: runs.map((r) => ({ agent_id: r.agent_id, passed: r.passed, total: r.total })) });
    }
    default:
      throw new HttpError(400, "bad_request", "unknown action");
  }
});
