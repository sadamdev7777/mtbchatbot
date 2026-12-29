import { json } from "@/lib/api";
import { mailReady, sendMail } from "@/lib/mailer";
import { supabaseAdmin } from "@/lib/supabase/server";

const MAX_PER_HOUR = 3;

/**
 * "Forgot password?" on the login page: emails a one-time link to an active staff member.
 * The answer is the same whether or not the email is on the staff list, so it cannot be used to
 * find out who works here. The link is built from the deployment's own address, never from request
 * headers: a forged Origin would otherwise put someone else's site in a real email.
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { email?: unknown };
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: "Enter a valid email" }, 400);

  const base = (process.env.URL ?? process.env.APP_URL)?.replace(/^http:(?=\/\/[^/]+\.netlify\.app)/, "https:");
  if (!base || !(await mailReady())) {
    return json({ error: "Reset by email is not set up yet. Ask your owner or admin to set a new password for you in Settings › Staff › Edit." }, 503);
  }

  const admin = supabaseAdmin();
  const { data: m } = await admin.from("members").select("id, company_id, user_id, email, display_name").eq("email", email).eq("status", "active").limit(1).maybeSingle();
  if (!m?.user_id) return json({ ok: true });

  const since = new Date(Date.now() - 60 * 60_000).toISOString();
  const { count } = await admin.from("events").select("id", { count: "exact", head: true })
    .eq("company_id", m.company_id).eq("entity_id", m.id).eq("action", "password_reset_requested").gte("created_at", since);
  if ((count ?? 0) >= MAX_PER_HOUR) return json({ ok: true });
  await admin.from("events").insert({ company_id: m.company_id, actor_type: "system", action: "password_reset_requested", entity: "members", entity_id: m.id });

  const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email: m.email });
  const hash = data?.properties?.hashed_token;
  if (error || !hash) {
    console.error("reset link failed", error?.message);
    return json({ error: "Could not send the email. Try again in a few minutes, or ask your admin." }, 502);
  }
  const link = `${base.replace(/\/$/, "")}/reset?token_hash=${encodeURIComponent(hash)}`;
  try {
    await sendMail(m.company_id, m.email, "Reset your MTB Inbox password",
      `Hi ${m.display_name},\n\nOpen this link to set a new password for MTB Inbox:\n${link}\n\nIt works once and expires soon. If you did not ask for this, ignore this email; your password stays the same.`);
  } catch (e) {
    console.error("reset mail failed", e);
    return json({ error: "Could not send the email. Try again in a few minutes, or ask your admin." }, 502);
  }
  return json({ ok: true });
}
