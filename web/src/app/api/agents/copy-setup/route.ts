import { apiCaller, json } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Copy how one agent works onto a new agent: the close-sale flow (pace, opening steps, closing
 * lines), the extra instructions and the live lessons. Package knowledge and the itinerary are NOT
 * copied: they belong to the package. Only onto an agent still in training, so a live agent's
 * tested flow is never replaced this way.
 */
export async function POST(req: Request) {
  const caller = await apiCaller(["owner", "admin"]);
  if (!caller) return json({ error: "Not allowed" }, 403);
  const body = (await req.json().catch(() => ({}))) as { from?: string; to?: string };
  const admin = supabaseAdmin();
  const { data: rows } = await admin.from("agents").select("id, company_id, name, status, is_general, close_flow, close_sale_instructions, aftersales_instructions, schedule")
    .in("id", [body.from ?? "", body.to ?? ""]);
  const from = rows?.find((r) => r.id === body.from), to = rows?.find((r) => r.id === body.to);
  if (!from || !to || from.company_id !== caller.me.company_id || to.company_id !== caller.me.company_id || from.id === to.id) return json({ error: "Agent not found" }, 404);
  if (from.is_general) return json({ error: "The general assistant cannot be copied" }, 400);
  if (to.status !== "training") return json({ error: "Only an agent still in training can take a copied setup" }, 400);

  // The source agent's name inside its own wording becomes the new agent's name.
  const rename = (v: unknown) => JSON.parse(JSON.stringify(v ?? null).replaceAll(from.name, to.name));
  const { error } = await admin.from("agents").update({
    close_flow: rename(from.close_flow) ?? {}, close_sale_instructions: rename(from.close_sale_instructions), aftersales_instructions: rename(from.aftersales_instructions), schedule: from.schedule,
  }).eq("id", to.id);
  if (error) return json({ error: error.message }, 400);

  const { data: lessons } = await admin.from("agent_lessons").select("kind, situation, customer_text, reply_text, status, source").eq("agent_id", from.id).eq("status", "live");
  const { count: existing } = await admin.from("agent_lessons").select("id", { count: "exact", head: true }).eq("agent_id", to.id);
  let copied = 0;
  if (lessons?.length && !existing) {
    const { error: lErr } = await admin.from("agent_lessons").insert(lessons.map((l) => ({ ...rename(l), company_id: to.company_id, agent_id: to.id, created_by: caller.me.member_id })));
    if (!lErr) copied = lessons.length;
  }
  await admin.from("events").insert({ company_id: to.company_id, actor_member_id: caller.me.member_id, action: "copy_agent_setup", entity: "agents", entity_id: to.id, after: { from: from.name, lessons: copied } });
  return json({ ok: true, lessons: copied, from: from.name });
}
