// Follow-up engine (7.6) and after-sales schedule (7.2), run every minute by followup-runner.
import { passportsLeft } from "../core/passport.ts";
import { passportCount } from "../passports.ts";
import { followupVerdict } from "../core/rules.ts";
import { isQuietHours, isWindowOpen, nextAllowedSendTime, type QuietHours } from "../core/time.ts";
import { monthLabelMs } from "../core/nlp.ts";
import { db } from "../db.ts";
import { repeatsEarlier } from "../core/quiet.ts";
import { sendViaGateway } from "../functions.ts";
import { travelBoostFor } from "../providers/travelboost.ts";
import { type AgentRow, runAgentTurn } from "../ai/agent.ts";
import { modelFor } from "../ai/model.ts";
import { addClaudeSpend, capReached, modelName } from "../ai/orchestrator.ts";
import { scheduleAftersales } from "../ai/lifecycle.ts";
import { customerPackageName } from "../ai/tools.ts";
import { BALANCE_TEMPLATE, balanceDue, balanceReminder, depositReminder, type PaidTrip, paymentReceived } from "../core/after-deposit.ts";
import { depositDeadline, invoiceUrl, longDateMs, mustPayInFull } from "../core/deposit.ts";
import { bookingsFor } from "./crm-bookings.ts";
import type { FoundBooking } from "../providers/travelcrm-bookings.ts";

const MARKETING_TEMPLATES_STOP = ["sebab_tak_jadi_v1"];

async function staffName(conv: any, agent: AgentRow | null): Promise<string> {
  for (const id of [conv.holder_type === "staff" ? conv.holder_member_id : null, conv.contact?.owner_member_id, agent?.default_staff_member_id]) {
    if (!id) continue;
    const { data } = await db().from("members").select("display_name").eq("id", id).maybeSingle();
    if (data) return data.display_name;
  }
  return "Muslimtravelbug";
}

/** A free AI follow-up written with the conversation context (no tools, one message). */
async function aiFollowup(conv: any, agent: AgentRow, hint: string): Promise<string | null> {
  if (await capReached(conv.company_id)) return null;
  const model = await modelFor(conv.company_id);
  if (!model) return null;
  const { data: msgs } = await db().from("messages").select("direction, sender_type, body, type, created_at").eq("conversation_id", conv.id)
    .eq("is_internal_note", false).order("created_at", { ascending: false }).limit(30);
  const tb = await travelBoostFor(conv.company_id);
  const turn = await runAgentTurn({
    model, shortRules: !!conv.company.settings?.short_rules, modelName: modelName(conv.company.settings, "chat", agent.model_chat), tb, agent, conversation: conv, contact: conv.contact,
    transcript: (msgs ?? []).reverse() as any, labels: [], staffName: await staffName(conv, agent), maxToolRounds: 2,
    extraUserInstruction: `FOLLOW-UP TASK (from MTB systems, not the customer): the customer has gone quiet. Read the chat first and write ONE short, warm follow-up message (in REPLY LANGUAGE) that fits where the chat stopped. If you already sent a booking form link, remind them gently that the form is ready whenever they are and offer help with it; do not ask how their plans are going as if nothing was agreed. Otherwise check in and offer help with their trip plan. No pressure, no urgency, and do not ask for booking details. Never mention weather. HINT: ${hint}`,
  });
  if (turn.costUsd > 0) await addClaudeSpend(conv.company_id, turn.costUsd);
  await db().from("ai_runs").insert({ company_id: conv.company_id, conversation_id: conv.id, agent_id: agent.id, purpose: "followup", model: turn.model,
    input_tokens: turn.usage.input, output_tokens: turn.usage.output, cache_read_tokens: turn.usage.cacheRead, cache_write_tokens: turn.usage.cacheWrite, cost: turn.costUsd, decision: "sent" });
  return turn.replies[0] ?? null;
}

/** The package for "…pakej {{3}}" in a template: a real name without the word "pakej", or words that still read well. */
export function packageLabel(...names: (string | null | undefined)[]): string {
  for (const n of names) {
    const s = (n ?? "").replace(/^\s*pakej\s+/i, "").trim();
    if (s && !/general|enquir|umum|^mtb$|muslimtravelbug/i.test(s)) return s;
  }
  return "percutian kami";
}

/** "ini {{2}} dari Muslimtravelbug": a person's name, else "customer service" (never the company name twice). */
export function senderLabel(...names: (string | null | undefined)[]): string {
  return names.map((n) => (n ?? "").trim()).find((n) => n && !/^mtb$|muslimtravelbug/i.test(n)) ?? "customer service";
}

export function templateParams(name: string, conv: any, staff: string, extra: Record<string, string> = {}): string[] {
  const cname = conv.contact?.name ?? "Cik";
  const dest = packageLabel(conv.key_details?.destination, conv.key_details?.enquiry?.package, conv.key_details?.enquiry?.destination, extra.product);
  switch (name) {
    case "susulan_pertanyaan_v1": return [cname, staff, dest];
    case "sebab_tak_jadi_v1": return [cname, dest];
    case "review_selepas_trip_v1": return [cname, dest];
    case "minta_passport_v1": return [cname, dest, extra.trip_date ?? ""];
    case "peringatan_baki_v1": return [cname, extra.balance ?? "", conv.booking_ref ?? "", extra.due ?? ""];
    case "itinerary_akhir_v1": return [cname, dest, extra.trip_date ?? ""];
    default: return [cname];
  }
}

async function finish(jobId: string, status: string, result: string) {
  await db().from("followup_jobs").update({ status, result }).eq("id", jobId);
}

export async function runFollowups(now = new Date()): Promise<Record<string, number>> {
  const out: Record<string, number> = { sent: 0, waited: 0, cancelled: 0, reminded: 0, skipped: 0 };
  await markTripsDone(now);
  const { data: jobs } = await db().from("followup_jobs").select("*, step:followup_steps(*)").eq("status", "pending").lte("due_at", now.toISOString())
    .in("kind", ["followup", "aftersales", "event"]).order("due_at").limit(100);
  for (const job of jobs ?? []) {
    try {
      const r = await runJob(job, now);
      out[r] = (out[r] ?? 0) + 1;
    } catch (e) {
      console.error("followup job failed", job.id, e);
      await finish(job.id, "failed", String(e).slice(0, 300));
    }
  }
  return out;
}

/** The template after a payment: it asks for the documents while some are missing, otherwise it only confirms. null: none is approved. */
export function paidTemplate(first: boolean, trip: Pick<PaidTrip, "abroad" | "passportsLeft">, approved: string[]): string | null {
  const wanted = !first ? [BALANCE_TEMPLATE] : trip.passportsLeft === 0 ? ["pengesahan_tempahan_v1"] : trip.abroad ? ["minta_passport_v1"] : ["minta_ic_v1", "pengesahan_tempahan_v1"];
  return wanted.find((n) => approved.includes(n)) ?? null;
}

/**
 * After the deposit. The words are fixed and TravelCRM is asked again first, so a customer who has paid is never reminded.
 * These go out while staff hold the chat too: they are about the booking, not a conversation.
 */
async function runPaidJob(job: any, conv: any, agent: any, now: Date): Promise<string> {
  const done = async (status: string, result: string, as = "cancelled") => { await finish(job.id, status, result); return as; };
  const crm = await bookingsFor(conv.company_id);
  let b: FoundBooking | null = null, received: number | null = null;
  try {
    b = crm ? await crm.byCode(String(job.payload.code)) : null;
    if (crm && b && job.payload.action === "thank_receipt_itinerary") received = Number((await crm.money(b.id)).approved_payment_total) || null;
  } catch (e) {
    // TravelCRM did not answer: try again in an hour, for half a day.
    const tries = Number(job.payload.tries ?? 0) + 1;
    if (tries > 12) throw e;
    await db().from("followup_jobs").update({ due_at: new Date(now.getTime() + 3600_000).toISOString(), payload: { ...job.payload, tries } }).eq("id", job.id);
    return "waited";
  }
  if (!b?.departure_date) throw new Error("booking not found in TravelCRM");
  if (String(job.payload.action).startsWith("deposit_")) return await runUnpaidJob(job, conv, agent, now, b);
  if (!["paid_deposit", "full_payment"].includes(b.status)) return done("cancelled", `booking_${b.status}`);
  const full = b.status === "full_payment", action = job.payload.action as string;
  if (full && action !== "thank_receipt_itinerary") return done("cancelled", "paid_in_full");
  const alert = (reason: string) => db().rpc("set_needs_staff", { p_conv: conv.id, p_reason: reason });
  const today = new Date(now.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
  if (action === "balance_deadline") {
    await alert(`Balance not paid 45 days before the trip on ${b.departure_date} · ${b.code}. Call the customer`);
    return done("done", "staff_alerted", "reminded");
  }
  const q = conv.company?.settings?.quiet_hours as QuietHours | undefined;
  if (isQuietHours(now, q, conv.company?.timezone)) {
    await db().from("followup_jobs").update({ due_at: nextAllowedSendTime(now, q, conv.company?.timezone).toISOString() }).eq("id", job.id);
    return "waited";
  }
  const first = action === "thank_receipt_itinerary";
  const { data: list } = await db().from("crm_bookings").select("passports_done_at").eq("company_id", conv.company_id).eq("code", b.code).maybeSingle();
  const trip: PaidTrip = { code: b.code, package: customerPackageName(b.package_name) || "trip cik", departure: b.departure_date, pax: b.pax ?? null, abroad: b.destination !== "domestic", full, paid: received,
    passportsLeft: passportsLeft(await passportCount(conv.id, b.destination === "domestic" ? "ic" : "passport", b.pax ?? null, !!list?.passports_done_at)) };
  if (first && !full && mustPayInFull(b.departure_date, today)) await alert(`Only a deposit is paid and the trip on ${b.departure_date} is fewer than 45 days away · ${b.code}`);
  let r;
  if (isWindowOpen(conv.last_inbound_at, now)) {
    r = await sendViaGateway({ conversation_id: conv.id, kind: "text", sender_type: agent && conv.holder_type !== "staff" ? "ai" : "system", agent_id: agent?.id ?? null, purpose: "aftersales", body: first ? paymentReceived(trip, today) : balanceReminder(trip) });
  } else {
    // Outside WhatsApp's 24 hours only an approved template may go out.
    const { data: ok } = await db().from("templates").select("name").eq("company_id", conv.company_id).eq("status", "APPROVED");
    const name = paidTemplate(first, trip, (ok ?? []).map((t) => t.name));
    if (!name) {
      await alert(first ? `Payment received · ${b.code}: thank the customer and ask for the ${trip.abroad ? "passports" : "IC copies"}` : `Remind the customer of the balance before ${balanceDue(b.departure_date)} · ${b.code}`);
      return done("done", "staff_alerted", "reminded");
    }
    const who = conv.contact?.name ?? "Cik", date = longDateMs(b.departure_date);
    const params: Record<string, string[]> = { minta_passport_v1: [who, trip.package, date], minta_ic_v1: [who, trip.package, date], pengesahan_tempahan_v1: [who, String(trip.paid ?? ""), b.code, trip.package, date],
      [BALANCE_TEMPLATE]: [who, trip.package, date, longDateMs(balanceDue(b.departure_date)), invoiceUrl(b.code)] };
    r = await sendViaGateway({ conversation_id: conv.id, kind: "template", sender_type: "system", purpose: "aftersales", template: { name, params: params[name] } });
  }
  if (!r.data.ok) { await alert(`The message after payment could not be sent · ${b.code}`); return done("failed", String(r.data.message ?? r.data.error ?? "send failed").slice(0, 300), "skipped"); }
  return done("done", "sent", "sent");
}

/** The hold is about to end, or has ended, and TravelCRM still shows nothing paid. */
async function runUnpaidJob(job: any, conv: any, agent: any, now: Date, b: FoundBooking): Promise<string> {
  const done = async (status: string, result: string, as = "cancelled") => { await finish(job.id, status, result); return as; };
  if (!["lock_seat", "unpaid_deposit"].includes(b.status)) return done("cancelled", `booking_${b.status}`);
  const alert = (reason: string) => db().rpc("set_needs_staff", { p_conv: conv.id, p_reason: reason });
  if (job.payload.action === "deposit_late") { await alert(`Hold ended and no payment in TravelCRM · ${b.code}`); return done("done", "staff_alerted", "reminded"); }
  // A picture or file from the customer after booking is most likely the receipt, still being checked.
  // A passport copy is not a payment.
  const [{ data: files }, { data: copies }] = await Promise.all([
    db().from("messages").select("id").eq("conversation_id", conv.id).eq("direction", "in").in("type", ["image", "document"]).gte("created_at", `${job.payload.booked_on}T00:00:00+08:00`),
    db().from("passports").select("message_id").eq("conversation_id", conv.id),
  ]);
  if ((files ?? []).some((f) => !(copies ?? []).some((c) => c.message_id === f.id))) return done("cancelled", "receipt_may_be_in");
  const q = conv.company?.settings?.quiet_hours as QuietHours | undefined;
  if (isQuietHours(now, q, conv.company?.timezone)) {
    await db().from("followup_jobs").update({ due_at: nextAllowedSendTime(now, q, conv.company?.timezone).toISOString() }).eq("id", job.id);
    return "waited";
  }
  const today = new Date(now.getTime() + 8 * 3600_000).toISOString().slice(0, 10), full = mustPayInFull(b.departure_date!, today);
  const per = b.package_id && !full ? (await (await travelBoostFor(conv.company_id)).searchProducts({ product_ids: [String(b.package_id)], limit: 1 })).rows[0]?.deposit || 0 : 0;
  const amount = per && b.pax ? per * b.pax : null;
  if (!isWindowOpen(conv.last_inbound_at, now) && (full || !amount)) { await alert(`Remind the customer to pay before ${depositDeadline(job.payload.booked_on)} · ${b.code}`); return done("done", "staff_alerted", "reminded"); }
  const r = isWindowOpen(conv.last_inbound_at, now)
    ? await sendViaGateway({ conversation_id: conv.id, kind: "text", sender_type: agent && conv.holder_type !== "staff" ? "ai" : "system", agent_id: agent?.id ?? null, purpose: "aftersales",
      body: depositReminder({ code: b.code, package: customerPackageName(b.package_name) || "trip cik", departure: b.departure_date!, bookedOn: job.payload.booked_on, amount, full }, conv.company?.settings?.bank_account ?? null) })
    : await sendViaGateway({ conversation_id: conv.id, kind: "template", sender_type: "system", purpose: "aftersales", template: { name: "peringatan_deposit_v1", params: [conv.contact?.name ?? "Cik", amount!.toLocaleString("en-MY"), b.code, longDateMs(depositDeadline(job.payload.booked_on))] } });
  if (!r.data.ok) { await alert(`The deposit reminder could not be sent · ${b.code}`); return done("failed", String(r.data.message ?? r.data.error ?? "send failed").slice(0, 300), "skipped"); }
  return done("done", "sent", "sent");
}

async function runJob(job: any, now: Date): Promise<string> {
  const { data: conv } = await db().from("conversations").select("*, contact:contacts(*), company:companies(id, settings, timezone)").eq("id", job.conversation_id).single();
  if (!conv) { await finish(job.id, "cancelled", "no_conversation"); return "cancelled"; }
  const { data: agent } = conv.agent_id ? await db().from("agents").select("*").eq("id", conv.agent_id).single() : { data: null };
  const isAfter = job.kind === "aftersales";
  if (isAfter && job.payload?.code && !conv.not_customer) return await runPaidJob(job, conv, agent, now);
  // Sales follow-ups and seat/date alerts are for leads only. A customer who has paid is never chased.
  if (!isAfter && ["deposit", "full_payment", "trip_done"].includes(conv.stage)) { await finish(job.id, "cancelled", "customer_paid"); return "cancelled"; }
  if (conv.not_customer) { await finish(job.id, "cancelled", "not_customer"); return "cancelled"; }
  // Their question is still unanswered: no sales nudge until staff have replied.
  if (!isAfter && conv.needs_staff) { await finish(job.id, "cancelled", "waiting_for_staff"); return "cancelled"; }
  // Staff closed the chat: it is finished, so nobody is chased.
  if (!isAfter && conv.status === "closed") { await finish(job.id, "cancelled", "chat_closed"); return "cancelled"; }
  const step = job.step ?? {};
  const templateName: string | null = isAfter ? job.payload?.template_name ?? null : step.message_kind === "template" ? step.template_name : null;
  const isTemplate = !!templateName && (!isWindowOpen(conv.last_inbound_at, now) || !isAfter);
  const { data: tpl } = templateName ? await db().from("templates").select("category").eq("company_id", conv.company_id).eq("name", templateName).maybeSingle() : { data: null };
  const q = conv.company?.settings?.quiet_hours as QuietHours | undefined;

  const verdict = followupVerdict({
    customerRepliedSinceScheduled: !isAfter && !!conv.last_inbound_at && Date.parse(conv.last_inbound_at) > Date.parse(job.created_at),
    notInterested: conv.stage === "lost" && !isAfter,
    templatesSent: conv.templates_sent ?? 0,
    maxTemplates: Number(conv.company?.settings?.max_templates_per_enquiry ?? 2),
    isTemplateStep: isTemplate && !isAfter,
    holderType: conv.holder_type,
    quietHours: isQuietHours(now, q, conv.company?.timezone),
    optedOut: !!conv.contact?.opted_out_at,
    isMarketing: tpl?.category === "MARKETING",
    windowOpen: isWindowOpen(conv.last_inbound_at, now),
    isFreeStep: !isTemplate,
  });

  switch (verdict) {
    case "cancel_replied": await finish(job.id, "cancelled", "customer_replied"); return "cancelled";
    case "cancel_not_interested": await finish(job.id, "cancelled", "not_interested"); return "cancelled";
    case "cancel_template_cap": await finish(job.id, "cancelled", "template_cap"); return "cancelled";
    case "cancel_opted_out": await finish(job.id, "cancelled", "opted_out"); return "cancelled";
    case "wait_quiet":
      await db().from("followup_jobs").update({ due_at: nextAllowedSendTime(now, q, conv.company?.timezone).toISOString() }).eq("id", job.id);
      return "waited";
    case "skip_window_closed":
      // free follow-ups need the 24-hour window; aftersales fall back to their template when they have one
      await finish(job.id, "skipped", "window_closed");
      return "skipped";
    case "remind_staff":
      if (conv.holder_member_id) {
        await db().rpc("notify_member", { p_member: conv.holder_member_id, p_event: "team_unanswered", p_title: `Follow up ${conv.contact?.name ?? conv.contact?.wa_id}`,
          p_body: `Step "${job.step_key.replace("aftersales:", "")}" is due. You hold this chat, so the bot stays quiet.`, p_link: `/inbox?c=${conv.id}` });
      }
      await finish(job.id, "done", "reminded_staff");
      return "reminded";
  }

  // ---- send ----
  const staff = senderLabel(await staffName(conv, agent), conv.key_details?.front_name, agent?.name);
  const extra = await aftersalesExtras(conv);
  let ok = false;
  if (isTemplate && templateName) {
    const r = await sendViaGateway({ conversation_id: conv.id, kind: "template", sender_type: "system", purpose: isAfter ? "aftersales" : "followup",
      template: { name: templateName, params: templateParams(templateName, conv, staff, extra) } });
    ok = !!r.data.ok;
    if (!ok) { await finish(job.id, "failed", r.data.message ?? r.data.error ?? "send failed"); return "skipped"; }
    if (MARKETING_TEMPLATES_STOP.includes(templateName)) {
      await db().from("followup_jobs").update({ status: "cancelled", result: "sequence_finished" }).eq("conversation_id", conv.id).eq("status", "pending").eq("kind", "followup").neq("id", job.id);
    }
  } else if (agent) {
    const hint = isAfter ? aftersalesHint(job.payload?.action, extra) : step.prompt_hint ?? (job.kind === "event" ? eventHint(job.payload) : "Ask if they still want to book.");
    const body = await aiFollowup(conv, agent, hint);
    if (!body) { await finish(job.id, "skipped", "ai_unavailable"); return "skipped"; }
    // The same follow-up is never sent twice to one customer.
    const { data: sent } = await db().from("messages").select("body").eq("conversation_id", conv.id).eq("direction", "out").eq("sender_type", "ai").eq("type", "text")
      .order("created_at", { ascending: false }).limit(40);
    if (!isAfter && repeatsEarlier(body, (sent ?? []).map((m) => m.body ?? ""))) { await finish(job.id, "skipped", "same_as_before"); return "skipped"; }
    const r = await sendViaGateway({ conversation_id: conv.id, kind: "text", sender_type: "ai", agent_id: agent.id, purpose: isAfter ? "aftersales" : "followup", body });
    ok = !!r.data.ok;
    if (ok && isAfter && ["thank_receipt_itinerary", "final_itinerary"].includes(job.payload?.action)) await sendItinerary(conv, agent.id);
  }
  if (isAfter && job.payload?.action === "balance_deadline" && Number(extra.balance_num ?? 0) > 0) {
    await db().rpc("set_needs_staff", { p_conv: conv.id, p_reason: `Balance RM${extra.balance} unpaid at the 45-day deadline` });
  }
  await finish(job.id, ok ? "done" : "failed", ok ? "sent" : "send_failed");
  return ok ? "sent" : "skipped";
}

async function aftersalesExtras(conv: any): Promise<Record<string, string>> {
  const extra: Record<string, string> = {};
  if (conv.trip_date) extra.trip_date = conv.trip_date;
  if (!conv.booking_ref) return extra;
  try {
    const b = await (await travelBoostFor(conv.company_id)).getBooking(conv.booking_ref);
    if (b) {
      extra.balance = b.balance.toLocaleString("en-MY");
      extra.balance_num = String(b.balance);
      extra.due = b.balance_due ?? "";
      extra.product = b.product_name;
      extra.trip_date = b.start_date;
      extra.passports_missing = String(b.passengers.filter((p) => !p.passport_received).length);
    }
  } catch { /* TravelBoost down: send without details */ }
  return extra;
}

function aftersalesHint(action: string, e: Record<string, string>): string {
  switch (action) {
    case "thank_receipt_itinerary": return "Thank the customer for the deposit, confirm the booking and say the receipt and itinerary PDF are attached.";
    case "collect_passports": return `Ask for passport copies of all travellers (${e.passports_missing ?? "some"} still missing) for the trip on ${e.trip_date ?? ""}.`;
    case "balance_reminder": return `Remind politely that the balance RM${e.balance ?? ""} is due by ${e.due ?? ""}.`;
    case "balance_deadline": return `Today is the balance deadline (RM${e.balance ?? ""}). Ask if they need help paying.`;
    case "final_itinerary": return `Send the final itinerary for the trip on ${e.trip_date ?? ""} and wish them a good trip.`;
    default: return "Check in about their booking.";
  }
}

function eventHint(p: Record<string, any>): string {
  if (p.event === "availability.low") return `Only ${p.available} seats are left on ${p.start_date}, the date the customer asked about. Offer to hold seats.`;
  return `New dates were opened for ${p.month ? monthLabelMs(String(p.month).slice(0, 7)) : "the month they wanted"}. Offer to check seats.`;
}

/** Sends the agent's active itinerary PDF. False when there is none or the send failed. */
export async function sendItinerary(conv: any, agentId: string): Promise<boolean> {
  const { data: itin } = await db().from("itineraries").select("file_path, file_name").eq("company_id", conv.company_id).eq("agent_id", agentId).eq("status", "active").order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!itin?.file_path) return false;
  const r = await sendViaGateway({ conversation_id: conv.id, kind: "media", sender_type: "ai", agent_id: agentId, purpose: "aftersales",
    media: { path: itin.file_path, mime: itin.file_path.endsWith(".pdf") ? "application/pdf" : "application/octet-stream", filename: itin.file_name ?? "itinerary.pdf" } });
  return !!r.data.ok;
}

/** Trips that ended → stage trip_done + review template 3 days later. */
async function markTripsDone(now: Date) {
  const cutoff = new Date(now.getTime() - 5 * 86400000).toISOString().slice(0, 10);
  const { data } = await db().from("conversations").select("id, company_id, agent_id").in("stage", ["deposit", "full_payment"]).lt("trip_date", cutoff).limit(100);
  for (const c of data ?? []) {
    await db().from("conversations").update({ stage: "trip_done" }).eq("id", c.id);
    await db().rpc("add_system_event", { p_conv: c.id, p_body: "Trip finished · stage Trip done", p_meta: { kind: "stage", stage: "trip_done" } });
    const { data: step } = await db().from("followup_steps").select("id, delay_minutes, key").eq("company_id", c.company_id).eq("trigger", "trip_done").eq("enabled", true).limit(1).maybeSingle();
    if (step) await db().from("followup_jobs").insert({ company_id: c.company_id, conversation_id: c.id, step_id: step.id, kind: "followup", step_key: step.key, due_at: new Date(now.getTime() + step.delay_minutes * 60000).toISOString() });
  }
}

export { scheduleAftersales };
