import { apiCaller, json } from "@/lib/api";
import { hashShareToken, newShareToken, SHARE_DAYS } from "@/lib/share";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";

/** May this person see the chat at all? Asked with their own session, so the usual access rules decide. */
async function canSee(conversationId: string): Promise<{ id: string; company_id: string } | null> {
  const sb = await supabaseServer();
  const { data } = await sb.from("conversations").select("id, company_id").eq("id", conversationId).maybeSingle();
  return data ?? null;
}

/** The links that exist for a chat (never the links themselves: only their hash is stored). */
export async function GET(req: Request) {
  const caller = await apiCaller();
  if (!caller || caller.me.role === "accounts") return json({ error: "Not allowed" }, 403);
  const conv = await canSee(new URL(req.url).searchParams.get("conversation_id") ?? "");
  if (!conv) return json({ error: "Chat not found" }, 404);
  const { data } = await supabaseAdmin().from("conversation_shares")
    .select("id, created_at, expires_at, views, last_viewed_at, created_by:members(display_name)")
    .eq("conversation_id", conv.id).is("revoked_at", null).gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false });
  return json({ shares: data ?? [] });
}

/** Create a read-only link to a chat. The link is returned once, here; afterwards it can only be revoked. */
export async function POST(req: Request) {
  const caller = await apiCaller();
  if (!caller || caller.me.role === "accounts") return json({ error: "Not allowed" }, 403);
  const body = (await req.json().catch(() => ({}))) as { conversation_id?: string; days?: number };
  const conv = await canSee(body.conversation_id ?? "");
  if (!conv) return json({ error: "Chat not found" }, 404);
  const days = (SHARE_DAYS as readonly number[]).includes(Number(body.days)) ? Number(body.days) : 7;
  const token = newShareToken();
  const admin = supabaseAdmin();
  const expires = new Date(Date.now() + days * 86400_000).toISOString();
  const { data, error } = await admin.from("conversation_shares")
    .insert({ company_id: conv.company_id, conversation_id: conv.id, token_hash: hashShareToken(token), created_by: caller.me.member_id, expires_at: expires })
    .select("id").single();
  if (error) return json({ error: error.message }, 400);
  await admin.from("events").insert({ company_id: conv.company_id, actor_member_id: caller.me.member_id, action: "share_chat", entity: "conversations", entity_id: conv.id, after: { share_id: data.id, expires_at: expires } });
  return json({ id: data.id, url: `${new URL(req.url).origin}/share/${token}`, expires_at: expires });
}

/** Revoke a link: it stops working at once. */
export async function DELETE(req: Request) {
  const caller = await apiCaller();
  if (!caller || caller.me.role === "accounts") return json({ error: "Not allowed" }, 403);
  const body = (await req.json().catch(() => ({}))) as { id?: string };
  const admin = supabaseAdmin();
  const { data: share } = await admin.from("conversation_shares").select("id, conversation_id, company_id").eq("id", body.id ?? "").maybeSingle();
  if (!share || !(await canSee(share.conversation_id))) return json({ error: "Link not found" }, 404);
  await admin.from("conversation_shares").update({ revoked_at: new Date().toISOString() }).eq("id", share.id);
  await admin.from("events").insert({ company_id: share.company_id, actor_member_id: caller.me.member_id, action: "unshare_chat", entity: "conversations", entity_id: share.conversation_id, after: { share_id: share.id } });
  return json({ ok: true });
}
