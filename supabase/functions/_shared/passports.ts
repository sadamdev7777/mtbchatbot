// Passport and IC copies customers send after booking (rules in core/passport.ts).
import { type DocType, nameKey, type PassportCount, passportLine, type PassportRead, received, runsOutEarly } from "./core/passport.ts";
import { db } from "./db.ts";

interface Trip { code: string; departure_date: string | null; pax: number | null; abroad: boolean | null; status: string; passports_done_at: string | null }

/** The coming trip of this chat: a paid one first, then the nearest. */
async function tripOf(conversationId: string): Promise<Trip | null> {
  const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  const { data } = await db().from("crm_bookings").select("code, departure_date, pax, abroad, status, passports_done_at").eq("conversation_id", conversationId).not("abroad", "is", null)
    .gte("departure_date", today).in("status", ["paid_deposit", "full_payment", "lock_seat", "unpaid_deposit"]).order("departure_date");
  const list = (data ?? []) as Trip[];
  return list.find((t) => ["paid_deposit", "full_payment"].includes(t.status)) ?? list[0] ?? null;
}

export async function passportCount(conversationId: string, need: DocType, pax: number | null, done: boolean): Promise<PassportCount> {
  const { data } = await db().from("passports").select("doc_type, name_key, readable").eq("conversation_id", conversationId);
  return { need, pax, received: received(data ?? [], need), unclear: (data ?? []).filter((p) => !p.readable).length, done };
}

/** Counts the passports on one picture or file, and tells staff when one runs out too early. */
export async function savePassports(conv: { id: string; company_id: string }, messageId: string, list: PassportRead[]): Promise<void> {
  const rows = new Map<string, Record<string, unknown>>();
  list.forEach((p, i) => {
    const who = p.readable ? nameKey(p.name) : "", key = who && p.type === "ic" ? `ic:${who}` : who;
    // Without a name nobody can tell whose it is: it waits for a clearer picture and is not counted.
    rows.set(key || `unclear:${messageId}:${i}`, { company_id: conv.company_id, conversation_id: conv.id, message_id: messageId, doc_type: p.type, name_key: key || `unclear:${messageId}:${i}`, name: key ? p.name : null, expires_on: key ? p.expires_on : null, readable: !!key });
  });
  const { error } = await db().from("passports").upsert([...rows.values()], { onConflict: "conversation_id,name_key" });
  if (error) throw new Error(error.message);
  const trip = await tripOf(conv.id);
  const need: DocType = trip?.abroad === false ? "ic" : "passport";
  const c = await passportCount(conv.id, need, trip?.pax ?? null, !!trip?.passports_done_at);
  const unclear = [...rows.values()].filter((r) => !r.readable).length;
  const early = [...rows.values()].filter((r) => trip?.abroad && runsOutEarly(r.expires_on as string | null, trip?.departure_date ?? null)).length;
  await db().rpc("add_system_event", { p_conv: conv.id, p_meta: { kind: "passport" },
    p_body: `${list[0]?.type === "ic" ? "IC" : "Passport"} ${unclear === rows.size ? "picture not clear" : "received"} · ${c.received}${c.pax ? ` of ${c.pax}` : ""}${early ? " · runs out within 6 months of the trip" : ""}` });
  if (!early) return;
  const { data: v } = await db().from("conversations").select("holder_member_id, contact:contacts(name, owner_member_id)").eq("id", conv.id).single();
  const contact = v?.contact as unknown as { name: string | null; owner_member_id: string | null } | null;
  let to = [v?.holder_member_id ?? contact?.owner_member_id].filter(Boolean) as string[];
  if (!to.length) to = ((await db().from("members").select("id").eq("company_id", conv.company_id).eq("role", "owner").eq("status", "active")).data ?? []).map((m) => m.id);
  for (const id of to) await db().rpc("notify_member", { p_member: id, p_event: "passport_expiry", p_title: "A passport runs out too early", p_body: `${contact?.name ?? "Customer"} · less than 6 months after the trip${trip ? ` · ${trip.code}` : ""}`, p_link: `/inbox?c=${conv.id}` });
}

const READ_WAIT_MS = 25_000;
/**
 * For the reply after the deposit: how many passports are in. Pictures and files are read in the background, so wait for
 * the ones that just came; the count would otherwise be one behind. null: this chat has no coming trip.
 */
export async function passportContext(conversationId: string): Promise<string | null> {
  const trip = await tripOf(conversationId);
  if (!trip) return null;
  const since = new Date(Date.now() - 5 * 60_000).toISOString(), until = Date.now() + READ_WAIT_MS;
  let ids: string[] = [];
  for (;;) {
    const { data } = await db().from("messages").select("id, meta").eq("conversation_id", conversationId).eq("direction", "in").in("type", ["image", "document"]).not("media_path", "is", null).gte("created_at", since);
    ids = (data ?? []).map((m) => m.id);
    if ((data ?? []).every((m) => (m.meta as { doc_read?: boolean } | null)?.doc_read) || Date.now() > until) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  const { data: fresh } = ids.length ? await db().from("passports").select("readable").in("message_id", ids) : { data: [] };
  const just = fresh?.length ? { passports: fresh.length, unclear: fresh.filter((p) => !p.readable).length } : null;
  return passportLine(await passportCount(conversationId, trip.abroad ? "passport" : "ic", trip.pax, !!trip.passports_done_at), just);
}
