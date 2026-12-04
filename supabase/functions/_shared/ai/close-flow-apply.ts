// Saving a close-sale flow: the new flow is tested against the agent's scenarios first and goes
// live only when they pass. Every attempt is kept in close_flow_versions (history and undo).
import { db } from "../db.ts";
import { type CloseFlow, normalizeFlow } from "./close-flow.ts";
import { runAllScenarios } from "./scenarios.ts";

/** A test normally takes 2 to 6 minutes. */
export const STALE_MS = 15 * 60_000;

/** Creates the version row (status "testing") and returns its id; applyCloseFlow does the rest in the background. */
export async function startCloseFlow(companyId: string, memberId: string | null, agentId: string, raw: unknown): Promise<{ version_id: string; flow: CloseFlow }> {
  const { data: agent } = await db().from("agents").select("id").eq("id", agentId).eq("company_id", companyId).maybeSingle();
  if (!agent) throw new Error("agent_not_found");
  const flow = normalizeFlow(raw);
  // A test that was cut off (e.g. by a deploy) must not block saving forever.
  await db().from("close_flow_versions").update({ status: "failed", result: { error: "The test did not finish. Save again." } })
    .eq("agent_id", agentId).eq("status", "testing").lt("created_at", new Date(Date.now() - STALE_MS).toISOString());
  const { data: running } = await db().from("close_flow_versions").select("id").eq("agent_id", agentId).eq("status", "testing").limit(1);
  if (running?.length) throw new Error("A test is already running for this agent. Wait for it to finish.");
  const { data, error } = await db().from("close_flow_versions").insert({ company_id: companyId, agent_id: agentId, flow, status: "testing", created_by: memberId }).select("id").single();
  if (error) throw new Error(error.message);
  return { version_id: data.id, flow };
}

export async function applyCloseFlow(companyId: string, versionId: string): Promise<void> {
  const { data: v } = await db().from("close_flow_versions").select("id, agent_id, flow").eq("id", versionId).eq("company_id", companyId).single();
  if (!v) return;
  try {
    const first = await runAllScenarios(companyId, v.agent_id, { knowledge: "live", context: "close_flow", close_flow_override: v.flow });
    let failed = first.results.filter((r) => !r.passed);
    // The judge is a small model and sometimes misreads a rubric: a scenario only counts as failed when it fails twice.
    if (failed.length) {
      const again = await runAllScenarios(companyId, v.agent_id, { knowledge: "live", context: "close_flow", close_flow_override: v.flow, scenarioIds: failed.map((r) => r.scenario_id) });
      failed = again.results.filter((r) => !r.passed);
    }
    const result = { total: first.total, failed: failed.map((r) => ({ name: r.name, failures: r.failures })) };
    if (failed.length) {
      await db().from("close_flow_versions").update({ status: "failed", result }).eq("id", v.id);
      return;
    }
    await db().from("agents").update({ close_flow: v.flow }).eq("id", v.agent_id).eq("company_id", companyId);
    await db().from("close_flow_versions").update({ status: "live", result }).eq("id", v.id);
  } catch (e) {
    await db().from("close_flow_versions").update({ status: "failed", result: { error: String((e as Error).message ?? e).slice(0, 300) } }).eq("id", v.id);
  }
}

/** Goes back to a flow that was live before (it already passed its tests then). */
export async function revertCloseFlow(companyId: string, memberId: string | null, versionId: string): Promise<{ version_id: string }> {
  const { data: v } = await db().from("close_flow_versions").select("agent_id, flow, status").eq("id", versionId).eq("company_id", companyId).maybeSingle();
  if (!v || v.status !== "live") throw new Error("version_not_found");
  const flow = normalizeFlow(v.flow);
  await db().from("agents").update({ close_flow: flow }).eq("id", v.agent_id).eq("company_id", companyId);
  const { data } = await db().from("close_flow_versions").insert({ company_id: companyId, agent_id: v.agent_id, flow, status: "live", result: { restored_from: versionId }, created_by: memberId }).select("id").single();
  return { version_id: data!.id };
}
