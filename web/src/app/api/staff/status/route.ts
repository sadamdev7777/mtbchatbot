import { apiCaller, json } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Deactivate, reactivate, or remove a not-yet-joined staff member.
 * Deactivating blocks sign-in at once and, unless asked not to, puts the person's open chats back
 * in their team's queue so customers are not left waiting on someone who has left.
 */
export async function POST(req: Request) {
  const caller = await apiCaller(["owner", "admin"]);
  if (!caller) return json({ error: "Not allowed" }, 403);
  const body = (await req.json().catch(() => ({}))) as { member_id?: string; action?: string; release_chats?: boolean };
  const admin = supabaseAdmin();
  const { data: m } = await admin.from("members").select("id, user_id, role, status, company_id, display_name").eq("id", body.member_id ?? "").maybeSingle();
  if (!m || m.company_id !== caller.me.company_id) return json({ error: "Staff member not found" }, 404);
  if (m.id === caller.me.member_id) return json({ error: "You cannot change your own access" }, 400);
  if (caller.me.role === "admin" && ["owner", "admin"].includes(m.role)) return json({ error: "Only the owner can change an owner or admin" }, 403);
  const log = (action: string, after: Record<string, unknown>) => admin.from("events").insert({
    company_id: m.company_id, actor_member_id: caller.me.member_id, action, entity: "members", entity_id: m.id, after,
  });

  if (body.action === "deactivate") {
    if (m.status !== "active") return json({ error: "This person is not active" }, 400);
    if (m.role === "owner") {
      const { count } = await admin.from("members").select("id", { count: "exact", head: true }).eq("company_id", m.company_id).eq("role", "owner").eq("status", "active");
      if ((count ?? 0) <= 1) return json({ error: "The company needs at least one active owner" }, 400);
    }
    const { error } = await admin.from("members").update({ status: "disabled" }).eq("id", m.id);
    if (error) return json({ error: error.message }, 400);
    // Also refuse the login itself, so an open session stops working when it next refreshes.
    if (m.user_id) await admin.auth.admin.updateUserById(m.user_id, { ban_duration: "876000h" });
    let released = 0;
    if (body.release_chats !== false) {
      // Chats waiting on us go to "Needs staff" for the team; chats waiting on the customer are just freed.
      const base = () => admin.from("conversations");
      const { data: rows } = await base()
        .update({ holder_type: "none", holder_member_id: null, holder_since: null, needs_staff: true, needs_staff_reason: `${m.display_name} was deactivated`, needs_staff_since: new Date().toISOString() })
        .eq("company_id", m.company_id).eq("holder_member_id", m.id).eq("status", "open").select("id");
      await base().update({ holder_type: "none", holder_member_id: null, holder_since: null })
        .eq("company_id", m.company_id).eq("holder_member_id", m.id).eq("status", "waiting_customer");
      released = rows?.length ?? 0;
    }
    await log("deactivate", { status: "disabled", released_chats: released });
    return json({ ok: true, released });
  }

  if (body.action === "reactivate") {
    if (m.status !== "disabled") return json({ error: "This person is not deactivated" }, 400);
    if (m.user_id) await admin.auth.admin.updateUserById(m.user_id, { ban_duration: "none" });
    const { error } = await admin.from("members").update({ status: "active" }).eq("id", m.id);
    if (error) return json({ error: error.message }, 400);
    await log("reactivate", { status: "active" });
    return json({ ok: true });
  }

  if (body.action === "remove_invite") {
    // Only for someone who never joined: they have no chats or history to keep.
    if (m.status !== "invited") return json({ error: "Only people who have not joined yet can be removed. Deactivate instead." }, 400);
    const { error } = await admin.from("members").delete().eq("id", m.id);
    if (error) return json({ error: error.message }, 400);
    if (m.user_id) await admin.auth.admin.deleteUser(m.user_id);
    await log("remove_invite", { removed: m.display_name });
    return json({ ok: true });
  }
  return json({ error: "Unknown action" }, 400);
}
