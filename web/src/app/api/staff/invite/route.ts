import { apiCaller, json } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/server";

const ROLES = ["owner", "admin", "team_lead", "staff", "accounts"];

/**
 * Add a staff member. Staff join only when an owner or admin adds them: this creates the account
 * and returns a one-time setup link to pass on (WhatsApp, in person). No email is sent, so it works
 * without an email server. Owner may add any role; admin may add everything except owner/admin.
 * With `member_id` it issues a fresh link for someone who has not joined yet.
 */
export async function POST(req: Request) {
  const caller = await apiCaller(["owner", "admin"]);
  if (!caller) return json({ error: "Not allowed" }, 403);
  const body = (await req.json().catch(() => ({}))) as { email?: string; display_name?: string; role?: string; team_ids?: string[]; phone?: string; member_id?: string };
  const admin = supabaseAdmin();
  const origin = req.headers.get("origin") ?? process.env.APP_URL ?? "http://127.0.0.1:3000";
  // The link opens our own page, which only uses the token when the person presses a button:
  // link previews (WhatsApp fetches the URL to build one) cannot use it up.
  const setupLink = (hash: string, type: string) => `${origin}/invite/accept?token_hash=${encodeURIComponent(hash)}&type=${type}`;

  if (body.member_id) {
    const { data: m } = await admin.from("members").select("id, email, role, status, company_id").eq("id", body.member_id).maybeSingle();
    if (!m || m.company_id !== caller.me.company_id) return json({ error: "Staff member not found" }, 404);
    if (m.status !== "invited") return json({ error: "This person has already joined" }, 400);
    if (caller.me.role === "admin" && ["owner", "admin"].includes(m.role)) return json({ error: "Only the owner can do this" }, 403);
    const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email: m.email });
    if (error || !data.properties?.hashed_token) return json({ error: error?.message ?? "Could not create a link" }, 400);
    return json({ ok: true, member_id: m.id, link: setupLink(data.properties.hashed_token, "recovery") });
  }

  const email = body.email?.trim().toLowerCase();
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: "Enter a valid email" }, 400);
  if (!body.role || !ROLES.includes(body.role)) return json({ error: "Pick a role" }, 400);
  if (caller.me.role === "admin" && (body.role === "owner" || body.role === "admin")) return json({ error: "Only the owner can add owners or admins" }, 403);
  const phone = (body.phone ?? "").replace(/\D/g, "") || null;
  const { data: dup } = await admin.from("members").select("id").eq("company_id", caller.me.company_id).eq("email", email).maybeSingle();
  if (dup) return json({ error: "Someone with this email is already on the staff list" }, 400);

  const { data, error } = await admin.auth.admin.generateLink({ type: "invite", email });
  if (error || !data.user || !data.properties?.hashed_token) return json({ error: error?.message ?? "Could not add this person" }, 400);
  const { data: member, error: mErr } = await admin.from("members").insert({
    company_id: caller.me.company_id,
    user_id: data.user.id,
    email,
    role: body.role,
    display_name: body.display_name?.trim() || email.split("@")[0],
    status: "invited",
    phone,
  }).select("id").single();
  if (mErr) {
    await admin.auth.admin.deleteUser(data.user.id);
    return json({ error: mErr.message }, 400);
  }
  if (body.team_ids?.length) {
    await admin.from("team_members").insert(body.team_ids.map((t) => ({ company_id: caller.me.company_id, team_id: t, member_id: member.id })));
  }
  await admin.from("events").insert({ company_id: caller.me.company_id, actor_member_id: caller.me.member_id, action: "invite", entity: "members", entity_id: member.id, after: { email, role: body.role } });
  return json({ ok: true, member_id: member.id, link: setupLink(data.properties.hashed_token, "invite") });
}
