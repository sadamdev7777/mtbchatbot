import { apiCaller, json } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Deactivate, reactivate or delete a staff member, or remove one who has not joined yet.
 * Deactivating blocks sign-in at once and, unless asked not to, puts the person's open chats back
 * in their team's queue so customers are not left waiting on someone who has left.
 */
export async function POST(req: Request) {
  const caller = await apiCaller(["owner", "admin"]);
  if (!caller) return json({ error: "Not allowed" }, 403);
  const body = (await req.json().catch(() => ({}))) as { member_id?: string; action?: string; release_chats?: boolean };
  const admin = supabaseAdmin();
  const { data: m } = await admin.from("members").select("id, user_id, email, role, status, company_id, display_name").eq("id", body.member_id ?? "").maybeSingle();
  if (!m || m.company_id !== caller.me.company_id) return json({ error: "Staff member not found" }, 404);
  if (m.id === caller.me.member_id) return json({ error: "You cannot change your own access" }, 400);
  if (caller.me.role === "admin" && ["owner", "admin"].includes(m.role)) return json({ error: "Only the owner can change an owner or admin" }, 403);
  const log = (action: string, after: Record<string, unknown>) => admin.from("events").insert({
    company_id: m.company_id, actor_member_id: caller.me.member_id, action, entity: "members", entity_id: m.id, after,
  });

  // Chats waiting on us go to "Needs staff" for the team; chats waiting on the customer are just freed.
  // Their leads go round the rest of each team first, so every chat has a new person before it is freed.
  async function releaseChats(): Promise<number> {
    await admin.rpc("share_leads", { p_member: m!.id });
    const { data: rows } = await admin.from("conversations")
      .update({ holder_type: "none", holder_member_id: null, holder_since: null, needs_staff: true, needs_staff_reason: `${m!.display_name} left`, needs_staff_since: new Date().toISOString() })
      .eq("company_id", m!.company_id).eq("holder_member_id", m!.id).eq("status", "open").select("id");
    await admin.from("conversations").update({ holder_type: "none", holder_member_id: null, holder_since: null })
      .eq("company_id", m!.company_id).eq("holder_member_id", m!.id).neq("status", "open");
    return rows?.length ?? 0;
  }
  const lastOwner = async () => {
    if (m.role !== "owner" || m.status !== "active") return false;
    const { count } = await admin.from("members").select("id", { count: "exact", head: true }).eq("company_id", m.company_id).eq("role", "owner").eq("status", "active");
    return (count ?? 0) <= 1;
  };

  if (body.action === "deactivate") {
    if (m.status !== "active") return json({ error: "This person is not active" }, 400);
    if (await lastOwner()) return json({ error: "The company needs at least one active owner" }, 400);
    const { error } = await admin.from("members").update({ status: "disabled" }).eq("id", m.id);
    if (error) return json({ error: error.message }, 400);
    // Also refuse the login itself, so an open session stops working when it next refreshes.
    if (m.user_id) await admin.auth.admin.updateUserById(m.user_id, { ban_duration: "876000h" });
    const released = body.release_chats !== false ? await releaseChats() : 0;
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
  if (body.action === "delete") {
    // Permanent. Chats and messages stay, but no longer carry this person's name; their login is erased.
    if (await lastOwner()) return json({ error: "The company needs at least one active owner" }, 400);
    const released = await releaseChats();
    // Written before the row goes, so the log keeps who was deleted.
    await log("delete_staff", { removed: m.display_name, email: m.email, role: m.role, released_chats: released });
    const { error } = await admin.from("members").delete().eq("id", m.id);
    if (error) return json({ error: error.message }, 400);
    if (m.user_id) await admin.auth.admin.deleteUser(m.user_id);
    return json({ ok: true, released });
  }
  return json({ error: "Unknown action" }, 400);
}
