import { apiCaller, json } from "@/lib/api";
import { passwordError } from "@/lib/password";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Edit a staff member's profile: name, WhatsApp number and the email they sign in with.
 * Owners edit anyone; admins edit everyone except owners and other admins. Anyone here may edit
 * their own name and number. Changing the email changes the sign-in email at once (no confirmation
 * mail is sent), so the person must be told. A new password can be set here too; it is never logged.
 */
export async function POST(req: Request) {
  const caller = await apiCaller(["owner", "admin"]);
  if (!caller) return json({ error: "Not allowed" }, 403);
  const body = (await req.json().catch(() => ({}))) as { member_id?: string; display_name?: string; email?: string; phone?: string; password?: string };
  const admin = supabaseAdmin();
  const { data: m } = await admin.from("members").select("id, user_id, email, display_name, phone, role, company_id").eq("id", body.member_id ?? "").maybeSingle();
  if (!m || m.company_id !== caller.me.company_id) return json({ error: "Staff member not found" }, 404);
  const self = m.id === caller.me.member_id;
  if (!self && caller.me.role === "admin" && ["owner", "admin"].includes(m.role)) return json({ error: "Only the owner can edit an owner or admin" }, 403);

  const name = (body.display_name ?? m.display_name).trim();
  const email = (body.email ?? m.email).trim().toLowerCase();
  const phone = body.phone === undefined ? m.phone : body.phone.replace(/\D/g, "") || null;
  if (name.length < 2) return json({ error: "Enter the person's name" }, 400);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: "Enter a valid email" }, 400);

  const password = body.password ?? "";
  if (password && password.length < 8) return json({ error: "The new password needs at least 8 characters", field: "password" }, 400);
  if (password && !m.user_id) return json({ error: "This person has not joined yet. Use Get link so they can set their own password." }, 400);

  const emailChanged = email !== (m.email ?? "").toLowerCase();
  if (emailChanged) {
    const { data: dup } = await admin.from("members").select("id").eq("company_id", m.company_id).eq("email", email).neq("id", m.id).maybeSingle();
    if (dup) return json({ error: "Someone else on the staff list already uses this email" }, 400);
  }
  // Password first: a refused one (weak, reused) stops here, before anything else is saved.
  if (password && m.user_id) {
    const { error: pwErr } = await admin.auth.admin.updateUserById(m.user_id, { password });
    if (pwErr) return json({ error: `${passwordError(pwErr.message)} Nothing was saved.`, field: "password" }, 400);
  }
  const kept = password ? "The password was changed, but the rest was not saved: " : "";
  if (emailChanged) {
    if (m.user_id) {
      // The login itself: without this the person would still sign in with the old address.
      const { error } = await admin.auth.admin.updateUserById(m.user_id, { email, email_confirm: true });
      if (error) return json({ error: kept + (/already/i.test(error.message) ? "This email already has an account" : error.message) }, 400);
    }
  }
  const { error } = await admin.from("members").update({ display_name: name, email, phone }).eq("id", m.id);
  if (error) {
    if (emailChanged && m.user_id) await admin.auth.admin.updateUserById(m.user_id, { email: m.email, email_confirm: true });
    return json({ error: kept + error.message }, 400);
  }
  await admin.from("events").insert({
    company_id: m.company_id, actor_member_id: caller.me.member_id, action: "edit_staff", entity: "members", entity_id: m.id,
    before: { display_name: m.display_name, email: m.email, phone: m.phone }, after: { display_name: name, email, phone, password_reset: !!password },
  });
  return json({ ok: true, email_changed: emailChanged, password_changed: !!password });
}
