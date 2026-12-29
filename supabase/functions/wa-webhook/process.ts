import { transcribeVoice } from "../_shared/transcribe.ts";
import { asksDataDeletion, isOptOut } from "../_shared/core/rules.ts";
import { hoursToday } from "../_shared/core/silent.ts";
import { isWithinOfficeHours, type OfficeHours } from "../_shared/core/time.ts";
import { db } from "../_shared/db.ts";
import { sendViaGateway } from "../_shared/functions.ts";
import { sendItinerary } from "../_shared/jobs/followups.ts";
import { metaFor } from "../_shared/providers/meta.ts";
import { invokeFunction } from "../_shared/functions.ts";
import { background } from "../_shared/http.ts";

const STATUS_ORDER: Record<string, number> = { queued: 0, sent: 1, delivered: 2, read: 3 };

export interface InboundResult { inserted: number; duplicates: number; statuses: number }

/** Process one verified Meta webhook payload. Idempotent: wa_message_id is unique. */
export async function processPayload(payload: any): Promise<InboundResult> {
  const result: InboundResult = { inserted: 0, duplicates: 0, statuses: 0 };
  for (const entry of payload?.entry ?? []) {
    for (const change of entry?.changes ?? []) {
      if (change?.field !== "messages") continue;
      const value = change.value ?? {};
      const phoneNumberId = value.metadata?.phone_number_id;
      const { data: channel } = await db().from("channels").select("*").eq("phone_number_id", phoneNumberId).maybeSingle();
      if (!channel) {
        console.warn("webhook for unknown phone_number_id", phoneNumberId);
        continue;
      }
      const names = new Map<string, string>((value.contacts ?? []).map((c: any) => [c.wa_id, c.profile?.name]));
      for (const m of value.messages ?? []) {
        const ok = await handleInbound(channel, m, names.get(m.from) ?? null);
        if (ok) result.inserted++;
        else result.duplicates++;
      }
      for (const s of value.statuses ?? []) {
        await handleStatus(s);
        result.statuses++;
      }
    }
  }
  return result;
}

function mapInbound(m: any): { type: string; body: string | null; mediaId: string | null; mime: string | null; filename: string | null; meta: Record<string, unknown> } {
  const meta: Record<string, unknown> = {};
  switch (m.type) {
    case "text":
      return { type: "text", body: m.text?.body ?? "", mediaId: null, mime: null, filename: null, meta };
    case "image": case "video": case "audio": case "document": case "sticker": {
      const media = m[m.type] ?? {};
      return { type: m.type, body: media.caption ?? null, mediaId: media.id ?? null, mime: media.mime_type ?? null, filename: media.filename ?? null, meta };
    }
    case "interactive": {
      const r = m.interactive?.button_reply ?? m.interactive?.list_reply ?? {};
      meta.button_id = r.id;
      return { type: "interactive", body: r.title ?? null, mediaId: null, mime: null, filename: null, meta };
    }
    case "button":
      meta.button_payload = m.button?.payload;
      return { type: "button", body: m.button?.text ?? null, mediaId: null, mime: null, filename: null, meta };
    case "reaction":
      meta.reacted_to = m.reaction?.message_id;
      return { type: "reaction", body: m.reaction?.emoji ?? "", mediaId: null, mime: null, filename: null, meta };
    case "location":
      meta.location = m.location;
      return { type: "location", body: m.location?.name ?? `📍 ${m.location?.latitude},${m.location?.longitude}`, mediaId: null, mime: null, filename: null, meta };
    default: {
      // WhatsApp does not pass the content on. Keep what Meta does tell us (kind and error) so it can be looked up later.
      const kind = String(m.unsupported?.type ?? (m.type === "unsupported" ? "" : m.type ?? ""));
      if (kind) meta.unsupported_type = kind;
      if (m.errors?.length) meta.errors = m.errors.map((e: any) => ({ code: e.code, title: e.title, details: e.error_data?.details }));
      return { type: "unsupported", body: unsupportedText(kind), mediaId: null, mime: null, filename: null, meta };
    }
  }
}

/** What staff read in the chat instead of "[unsupported]". */
export function unsupportedText(kind: string): string {
  switch (kind) {
    case "edit": return "[Customer edited an earlier message. WhatsApp does not send us the new text.]";
    case "album": return "[Customer sent several photos together. Each photo shows separately.]";
    case "poll_creation": case "poll_update": return "[Poll. WhatsApp does not send polls to us.]";
    case "gif": case "image": case "media_placeholder": return "[Picture or GIF that WhatsApp could not pass on. Ask the customer to send it again.]";
    case "contacts": return "[Contact card]";
    case "order": case "product": return "[Product or order message that WhatsApp could not pass on]";
    case "pin": case "keep_in_chat": return "[Customer pinned or kept a message]";
    case "group_invite": return "[Group invitation]";
    default: return "[A message WhatsApp could not pass on. It may be an edited or deleted message.]";
  }
}

async function handleInbound(channel: any, m: any, profileName: string | null): Promise<boolean> {
  const companyId = channel.company_id;
  // fast idempotency check (the unique index is the real guarantee)
  const { data: existing } = await db().from("messages").select("id").eq("wa_message_id", m.id).maybeSingle();
  if (existing) return false;

  // "system" is WhatsApp talking, not the customer (for example: the customer changed their number). It starts no chat and gets no reply.
  if (m.type === "system") {
    const { data: who } = await db().from("contacts").select("id").eq("company_id", companyId).eq("wa_id", m.from).maybeSingle();
    const { data: chat } = who ? await db().from("conversations").select("id").eq("channel_id", channel.id).eq("contact_id", who.id).maybeSingle() : { data: null };
    if (chat) await db().rpc("add_system_event", { p_conv: chat.id, p_body: `WhatsApp: ${String(m.system?.body ?? "account change").slice(0, 200)}`, p_meta: { kind: "wa_system" } });
    return true;
  }

  // contact
  let { data: contact } = await db().from("contacts").select("*").eq("company_id", companyId).eq("wa_id", m.from).maybeSingle();
  if (!contact) {
    const ins = await db().from("contacts").insert({
      company_id: companyId, wa_id: m.from, name: profileName, opt_in: true, opt_in_at: new Date().toISOString(),
      opt_in_source: "whatsapp_inbound", source: m.referral ? "FB ad" : null,
    }).select("*").single();
    contact = ins.data ?? (await db().from("contacts").select("*").eq("company_id", companyId).eq("wa_id", m.from).single()).data;
  } else if (!contact.name && profileName) {
    await db().from("contacts").update({ name: profileName }).eq("id", contact.id);
  }

  // conversation (one per channel + contact)
  let { data: conv } = await db().from("conversations").select("*").eq("channel_id", channel.id).eq("contact_id", contact.id).maybeSingle();
  if (!conv) {
    const ins = await db().from("conversations").insert({
      company_id: companyId, channel_id: channel.id, contact_id: contact.id, referral: m.referral ?? null,
    }).select("*").single();
    conv = ins.data ?? (await db().from("conversations").select("*").eq("channel_id", channel.id).eq("contact_id", contact.id).single()).data;
  } else if (m.referral && !conv.referral) {
    await db().from("conversations").update({ referral: m.referral }).eq("id", conv.id);
  }

  const mapped = mapInbound(m);
  if (m.referral) mapped.meta.referral = m.referral;
  if (m.context?.id) mapped.meta.context_id = m.context.id;
  // Meta timestamps have 1-second resolution; ordering uses our receive time (Meta's is kept in meta).
  if (m.timestamp) mapped.meta.wa_timestamp = new Date(Number(m.timestamp) * 1000).toISOString();
  const { data: msg, error } = await db().from("messages").insert({
    company_id: companyId, conversation_id: conv.id, direction: "in", sender_type: "customer",
    type: mapped.type, body: mapped.body, wa_message_id: m.id, status: "received",
    reply_to_wa_id: m.context?.id ?? null, media_mime: mapped.mime, media_filename: mapped.filename, meta: mapped.meta,
  }).select("id").single();
  if (error) {
    if (error.code === "23505") return false; // duplicate delivery
    throw new Error(error.message);
  }

  // Source label from Click-to-WhatsApp ads
  if (m.referral) {
    const { data: label } = await db().from("labels").select("id").eq("company_id", companyId).eq("group", "source").eq("name", "FB ad").maybeSingle();
    if (label) await db().rpc("apply_label", { p_conv: conv.id, p_label: label.id, p_by_type: "system", p_member: null, p_agent: null, p_reason: m.referral.headline ?? "Click-to-WhatsApp ad", p_confirmed: true });
  }

  // Media → Storage
  if (mapped.mediaId) {
    try {
      const meta = await metaFor(companyId, channel);
      const file = await meta.downloadMedia(mapped.mediaId);
      if (file) {
        const ext = (file.mime.split("/")[1] ?? "bin").split(";")[0].replace("jpeg", "jpg");
        const path = `${companyId}/inbound/${msg.id}.${ext}`;
        await db().storage.from("media").upload(path, file.bytes, { contentType: file.mime, upsert: true });
        await db().from("messages").update({ media_path: path, media_mime: file.mime }).eq("id", msg.id);
        if (mapped.type === "audio") {
          const said = await transcribeVoice(companyId, new Uint8Array(await new Blob([file.bytes as BlobPart]).arrayBuffer()), file.mime);
          if (said) {
            mapped.body = said;
            await db().from("messages").update({ body: said, meta: { ...mapped.meta, transcribed: true } }).eq("id", msg.id);
            await db().from("conversations").update({ last_message_preview: `🎤 ${said}`.slice(0, 140) }).eq("id", conv.id);
          }
        }
      }
    } catch (e) {
      console.error("media download failed", e);
    }
  }

  // It may be a receipt → payment verification (payments.ts decides whether a payment can be expected here)
  if (mapped.mediaId && !conv.not_customer && ["image", "document"].includes(mapped.type)) {
    background(invokeFunction("bank-email-poller", { action: "receipt", message_id: msg.id }));
  }

  // Rule 13: opt-out
  if (isOptOut(mapped.body)) {
    await db().from("contacts").update({ opted_out_at: new Date().toISOString() }).eq("id", contact.id);
    await db().rpc("add_system_event", { p_conv: conv.id, p_body: "Customer opted out of broadcasts and marketing templates", p_meta: { kind: "opt_out" } });
    await sendViaGateway({
      conversation_id: conv.id, kind: "text", sender_type: "system", purpose: "system",
      body: "Baik, kami tidak akan hantar mesej promosi lagi. Cik masih boleh chat dengan kami bila-bila masa.",
    });
    return true;
  }

  // PDPA: deletion request → staff (owner/admin erase from the contact profile)
  if (asksDataDeletion(mapped.body)) {
    await db().rpc("set_needs_staff", { p_conv: conv.id, p_reason: "Customer asks to delete their data. Owner/admin: Contacts > profile > Delete customer data" });
    await sendViaGateway({
      conversation_id: conv.id, kind: "text", sender_type: "system", purpose: "system",
      body: "Baik, permintaan untuk padam data cik telah diterima. Staf kami akan sahkan dengan cik di sini sebelum padam, dalam masa 30 hari.",
    });
    return true;
  }

  // Template quick replies: lost reason from sebab_tak_jadi_v1, "Tak jadi" = not interested (stops follow-ups)
  if (mapped.type === "button" && mapped.body) {
    const reason = mapped.body.trim();
    const { data: lastTpl } = await db().from("messages").select("template_name").eq("conversation_id", conv.id).eq("type", "template")
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (lastTpl?.template_name === "sebab_tak_jadi_v1" || /^tak jadi$/i.test(reason)) {
      await db().from("conversations").update({ lost_reason: reason, stage: "lost" }).eq("id", conv.id).in("stage", ["lead", "booking"]);
      await db().from("followup_jobs").update({ status: "cancelled", result: "not_interested" }).eq("conversation_id", conv.id).eq("status", "pending");
      const { data: cold } = await db().from("labels").select("id").eq("company_id", companyId).eq("group", "temperature").eq("name", "COLD").maybeSingle();
      if (cold) await db().rpc("apply_label", { p_conv: conv.id, p_label: cold.id, p_by_type: "system", p_member: null, p_agent: null, p_reason: `Answered "${reason}"`, p_confirmed: true });
      await db().rpc("add_system_event", { p_conv: conv.id, p_body: `Lost reason: ${reason}`, p_meta: { kind: "stage", stage: "lost" } });
      return true; // the enquiry is closed; no AI turn
    }
    // itinerary_akhir_v1 goes out when the 24-hour window may be closed, so the PDF can't ride along.
    // Its "Hantar itinerary" button reopens the window; send the PDF now.
    if (lastTpl?.template_name === "itinerary_akhir_v1" && /itinerary/i.test(reason)) {
      const sent = conv.agent_id ? await sendItinerary(conv, conv.agent_id) : false;
      if (!sent) await db().rpc("set_needs_staff", { p_conv: conv.id, p_reason: "Customer asked for the final itinerary; send it manually (no itinerary file on the AI agent)" });
      return true;
    }
  }

  // Notify the staff member who holds the chat
  if (conv.holder_type === "staff" && conv.holder_member_id && mapped.type !== "reaction") {
    // By default one alert per chat: while an earlier alert for this chat is still unread (the chat has not been
    // opened since), further messages do not alert again. Staff who want every message turn that on in their settings.
    const link = `/inbox?c=${conv.id}`;
    const { data: pref } = await db().from("notification_prefs").select("every").eq("member_id", conv.holder_member_id).eq("event", "customer_replied").maybeSingle();
    let tell = true;
    if (!pref?.every) {
      const { count } = await db().from("notifications").select("id", { count: "exact", head: true }).eq("member_id", conv.holder_member_id).eq("event", "customer_replied")
        .eq("link", link).is("read_at", null).gte("created_at", new Date(Date.now() - 12 * 3600_000).toISOString());
      tell = !count;
    }
    if (tell) {
      await db().rpc("notify_member", {
        p_member: conv.holder_member_id, p_event: "customer_replied", p_title: `${contact.name ?? contact.wa_id} replied`,
        p_body: (mapped.body ?? `[${mapped.type}]`).slice(0, 140), p_link: link,
      });
    }
  }

  // The AI will answer this one itself: show blue ticks and "typing…" right away so the customer
  // knows we're on it during the debounce and the model call.
  if (conv.agent_id && conv.holder_type !== "staff" && (conv.holder_type === "ai" || !conv.needs_staff) && !["reaction", "sticker", "unsupported"].includes(mapped.type)) {
    const { data: agent } = await db().from("agents").select("mode, company:companies(office_hours, timezone, settings)").eq("id", conv.agent_id).maybeSingle();
    const co = agent?.company as unknown as { office_hours: OfficeHours; timezone: string; settings: { holidays?: unknown } | null } | null;
    const answers = agent?.mode === "auto" || (agent?.mode === "follow_schedule" && !!co && !isWithinOfficeHours(new Date(), hoursToday(co.office_hours, co.settings?.holidays), co.timezone));
    if (answers) background(metaFor(companyId, channel).then((meta) => meta.markReadTyping?.(m.id)).catch(() => {}));
  }

  // Hand the turn to the AI orchestrator: it debounces and decides (auto reply, or a draft when staff holds the chat).
  {
    await db().from("conversations").update({ ai_pending_since: new Date().toISOString() }).eq("id", conv.id);
    // Tests drive the orchestrator directly (DISABLE_AI_AUTOTRIGGER); the sweep catches anything missed.
    if (Deno.env.get("DISABLE_AI_AUTOTRIGGER") !== "true") {
      background(invokeFunction("ai-orchestrator", { action: "inbound", conversation_id: conv.id, message_id: msg.id }));
    }
  }
  return true;
}

async function handleStatus(s: any): Promise<void> {
  const { data: msg } = await db().from("messages").select("id, status, conversation_id").eq("wa_message_id", s.id).maybeSingle();
  const at = s.timestamp ? new Date(Number(s.timestamp) * 1000).toISOString() : new Date().toISOString();
  // broadcast recipient tracking
  if (["delivered", "read", "failed"].includes(s.status)) {
    const upd: Record<string, unknown> = { status: s.status };
    if (s.status === "failed") upd.error_text = `${s.errors?.[0]?.code ?? ""}: ${s.errors?.[0]?.title ?? ""}`;
    await db().from("broadcast_recipients").update(upd).eq("wa_message_id", s.id).not("status", "in", "(replied,read)");
  }
  if (!msg) return;
  if (s.status === "failed") {
    const err = s.errors?.[0] ?? {};
    const { markFailed } = await import("../wa-send/send.ts");
    await markFailed(msg.conversation_id, msg.id, String(err.code ?? "unknown"), err.title ?? err.message ?? "Failed");
    return;
  }
  if ((STATUS_ORDER[s.status] ?? -1) <= (STATUS_ORDER[msg.status] ?? -1)) return; // never go backwards
  const upd: Record<string, unknown> = { status: s.status };
  if (s.status === "delivered") upd.delivered_at = at;
  if (s.status === "read") upd.read_at = at;
  await db().from("messages").update(upd).eq("id", msg.id);
}
