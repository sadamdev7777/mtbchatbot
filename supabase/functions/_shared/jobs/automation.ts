import { decayTemperature, type Temperature } from "../core/rules.ts";
import { isWithinOfficeHours, type OfficeHours } from "../core/time.ts";
import { db } from "../db.ts";
import { needsAnswer } from "../core/quiet.ts";

async function rules(companyId: string) {
  const { data } = await db().from("automation_rules").select("key, enabled, config").eq("company_id", companyId);
  return new Map((data ?? []).map((r) => [r.key, r]));
}

/** Staff not replying for 30 min in office hours: notify them, then the team lead. */
export async function runStaffReminders(now = new Date()) {
  let notified = 0;
  const { data: companies } = await db().from("companies").select("id, office_hours, timezone");
  for (const co of companies ?? []) {
    const r = (await rules(co.id)).get("staff_reminder");
    if (!r?.enabled || !isWithinOfficeHours(now, co.office_hours as OfficeHours, co.timezone)) continue;
    const mins = Number(r.config?.minutes ?? 30), leadMins = Number(r.config?.lead_after_minutes ?? 60);
    const cutoff = new Date(now.getTime() - mins * 60000).toISOString();
    const { data: convs } = await db().from("conversations")
      .select("id, holder_member_id, team_id, last_inbound_at, last_staff_reply_at, contact:contacts(name, wa_id)")
      .eq("company_id", co.id).eq("holder_type", "staff").neq("status", "closed").lt("last_inbound_at", cutoff);
    for (const c of convs ?? []) {
      if (c.last_staff_reply_at && c.last_staff_reply_at >= c.last_inbound_at) continue;
      const contact = c.contact as unknown as { name: string | null; wa_id: string };
      const who = contact?.name ?? contact?.wa_id;
      const key = `staff_reminder:${c.last_inbound_at}`;
      const { error } = await db().from("followup_jobs").insert({ company_id: co.id, conversation_id: c.id, kind: "staff_reminder", step_key: key, due_at: now.toISOString(), status: "done", result: "notified_staff" });
      if (!error) {
        await db().rpc("notify_member", { p_member: c.holder_member_id, p_event: "team_unanswered", p_title: `${who} is waiting for your reply`, p_body: `No reply for ${mins} minutes`, p_link: `/inbox?c=${c.id}` });
        await db().rpc("bump_automation", { p_company: co.id, p_key: "staff_reminder" });
        notified++;
      }
      if (Date.parse(c.last_inbound_at) < now.getTime() - leadMins * 60000 && c.team_id) {
        const { data: team } = await db().from("teams").select("lead_member_id").eq("id", c.team_id).single();
        if (team?.lead_member_id && team.lead_member_id !== c.holder_member_id) {
          const { error: e2 } = await db().from("followup_jobs").insert({ company_id: co.id, conversation_id: c.id, kind: "staff_reminder", step_key: `${key}:lead`, due_at: now.toISOString(), status: "done", result: "notified_lead" });
          if (!e2) {
            await db().rpc("notify_member", { p_member: team.lead_member_id, p_event: "team_unanswered", p_title: `Team chat unanswered: ${who}`, p_body: `No reply for ${leadMins} minutes`, p_link: `/inbox?c=${c.id}` });
            notified++;
          }
        }
      }
    }
  }
  return { notified, ...(await runNeedsStaffChase(now)) };
}

/**
 * A chat marked Needs staff that nobody has taken: tell its team again after 15 minutes, and the owners and
 * admins after an hour. Each step fires once per wait, in office hours only (a wait that built up overnight
 * is chased when the office opens).
 */
export async function runNeedsStaffChase(now = new Date()) {
  let chased = 0;
  const { data: companies } = await db().from("companies").select("id, office_hours, timezone");
  for (const co of companies ?? []) {
    if (!isWithinOfficeHours(now, co.office_hours as OfficeHours, co.timezone)) continue;
    const { data: convs } = await db().from("conversations")
      .select("id, team_id, needs_staff_since, needs_staff_reason, holder_type, holder_member_id, contact:contacts(name, wa_id)")
      // Also chats already given to a person who has not answered yet (needs_staff clears when they reply).
      .eq("company_id", co.id).eq("needs_staff", true).neq("status", "closed")
      .lt("needs_staff_since", new Date(now.getTime() - 15 * 60000).toISOString());
    if (!convs?.length) continue;
    const { data: bosses } = await db().from("members").select("id").eq("company_id", co.id).eq("status", "active").in("role", ["owner", "admin"]);
    const bossIds = (bosses ?? []).map((m) => m.id as string);
    for (const c of convs) {
      const contact = c.contact as unknown as { name: string | null; wa_id: string };
      const who = contact?.name ?? contact?.wa_id;
      const waited = Math.floor((now.getTime() - Date.parse(c.needs_staff_since)) / 60000);
      const once = async (step: string) => !(await db().from("followup_jobs").insert({
        company_id: co.id, conversation_id: c.id, kind: "staff_reminder", step_key: `needs_chase:${c.needs_staff_since}:${step}`, due_at: now.toISOString(), status: "done", result: "notified_staff",
      })).error;
      const tell = async (ids: string[], title: string) => {
        for (const id of [...new Set(ids)]) {
          await db().rpc("notify_member", { p_member: id, p_event: "needs_staff_assigned", p_title: title, p_body: c.needs_staff_reason ?? "A customer is waiting for staff.", p_link: `/inbox?c=${c.id}` });
          chased++;
        }
      };
      if (waited >= 60) {
        if (await once("60")) await tell(bossIds, `${who} has waited ${waited >= 120 ? `${Math.floor(waited / 60)} hours` : "an hour"} for staff`);
        continue;
      }
      if (await once("15")) {
        const { data: tm } = c.team_id ? await db().from("team_members").select("member:members!inner(id, status)").eq("team_id", c.team_id) : { data: [] as { member: { id: string; status: string } }[] };
        const team = ((tm ?? []) as unknown as { member: { id: string; status: string } }[]).filter((x) => x.member.status === "active").map((x) => x.member.id);
        const holder = c.holder_type === "staff" && c.holder_member_id ? [c.holder_member_id as string] : [];
        await tell([...holder, ...(team.length ? team : bossIds)], `Still waiting: ${who} needs staff`);
      }
    }
  }
  return { chased };
}

/** Close chats quiet for N days without Needs staff (they reopen when the customer writes). */
export async function runAutoClose(now = new Date()) {
  let closed = 0;
  const { data: companies } = await db().from("companies").select("id");
  for (const co of companies ?? []) {
    const r = (await rules(co.id)).get("auto_close");
    if (!r?.enabled) continue;
    const days = Number(r.config?.days ?? 7);
    const { data } = await db().from("conversations").update({ status: "closed", closed_at: now.toISOString() })
      .eq("company_id", co.id).neq("status", "closed").eq("needs_staff", false)
      .lt("last_message_at", new Date(now.getTime() - days * 86400000).toISOString()).select("id");
    closed += data?.length ?? 0;
    if (data?.length) await db().rpc("bump_automation", { p_company: co.id, p_key: "auto_close" });
  }
  return { closed };
}

/** Staff on leave today: reassign their open chats within the team (round-robin skips them). */
export async function runLeave(now = new Date(), onLeaveFromHr: (companyId: string) => Promise<string[]> = () => Promise.resolve([])) {
  let moved = 0;
  const today = now.toISOString().slice(0, 10);
  const { data: companies } = await db().from("companies").select("id");
  for (const co of companies ?? []) {
    const r = (await rules(co.id)).get("leave");
    if (!r?.enabled) continue;
    // HRBoost (or another HR provider) marks leave for today
    const emails = await onLeaveFromHr(co.id);
    if (emails.length) {
      await db().from("members").update({ on_leave_until: today, leave_source: "hrboost" }).eq("company_id", co.id).in("email", emails);
    }
    const { data: away } = await db().from("members").select("id").eq("company_id", co.id).gte("on_leave_until", today);
    for (const m of away ?? []) {
      const { data: convs } = await db().from("conversations").select("id, team_id").eq("holder_member_id", m.id).eq("holder_type", "staff").neq("status", "closed");
      for (const c of convs ?? []) {
        if (!c.team_id) continue;
        await db().from("conversations").update({ holder_type: "none", holder_member_id: null }).eq("id", c.id);
        await db().rpc("add_system_event", { p_conv: c.id, p_body: "Owner is on leave today: reassigning", p_meta: { kind: "assign" } });
        await db().rpc("assign_round_robin", { p_conv: c.id, p_team: c.team_id });
        moved++;
      }
    }
    if (moved) await db().rpc("bump_automation", { p_company: co.id, p_key: "leave" });
  }
  return { moved };
}

/** Quiet customers cool down (decayTemperature): HOT → WARM after 7 days, WARM → COLD after 14, NEW → COLD after 3. */
export async function runTemperatureDecay(now = new Date()) {
  const { data: rows } = await db().from("conversation_labels")
    .select("conversation_id, company_id, label:labels!inner(name, group), conversation:conversations!inner(last_inbound_at, status)")
    .eq("label.group", "temperature").in("label.name", ["HOT", "WARM", "NEW"]).neq("conversation.status", "closed");
  let decayed = 0;
  const ids = new Map<string, string | null>();
  for (const row of rows ?? []) {
    const conv = row.conversation as unknown as { last_inbound_at: string | null };
    const from = (row.label as unknown as { name: Temperature }).name;
    const to = decayTemperature(from, conv.last_inbound_at ? new Date(conv.last_inbound_at) : null, now);
    if (to === from) continue;
    const key = `${row.company_id}:${to}`;
    if (!ids.has(key)) ids.set(key, (await db().from("labels").select("id").eq("company_id", row.company_id).eq("group", "temperature").eq("name", to).maybeSingle()).data?.id ?? null);
    const id = ids.get(key);
    if (!id) continue;
    const quiet = Math.floor((now.getTime() - Date.parse(conv.last_inbound_at!)) / 86400000);
    await db().rpc("apply_label", { p_conv: row.conversation_id, p_label: id, p_by_type: "system", p_member: null, p_agent: null, p_reason: `${quiet} quiet days (was ${from})`, p_confirmed: true });
    decayed++;
  }
  return { decayed };
}

/** Staff took a chat but the customer has waited N minutes (default 15) with no staff reply:
 *  give it back to the chat's AI agent, which answers the waiting message. */
export async function runBotTakeback(now = new Date()) {
  let returned = 0;
  const { data: companies } = await db().from("companies").select("id");
  for (const co of companies ?? []) {
    const r = (await rules(co.id)).get("bot_takeback");
    if (!r?.enabled) continue;
    const mins = Math.max(1, Number(r.config?.minutes ?? 15));
    const cutoff = new Date(now.getTime() - mins * 60000).toISOString();
    const { data: convs } = await db().from("conversations")
      .select("id, last_inbound_at, last_staff_reply_at, staff_typing_until, needs_staff, holder_since")
      .eq("company_id", co.id).eq("holder_type", "staff").neq("status", "closed").not("agent_id", "is", null)
      .lt("last_inbound_at", cutoff);
    for (const c of convs ?? []) {
      // The person must have had the chat for the full wait: someone who took over a minute ago is about to answer.
      if (c.holder_since && c.holder_since > cutoff) continue;
      // A chat the bot itself handed over (it had no answer) does not go back to the bot: that only loops
      // bot → staff → bot while the customer waits. Those are chased with alerts instead (runNeedsStaffChase).
      if (c.needs_staff) continue;
      if (c.last_staff_reply_at && c.last_staff_reply_at >= c.last_inbound_at) continue;
      if (c.staff_typing_until && c.staff_typing_until > now.toISOString()) continue;
      const { data: waiting } = await db().rpc("customer_waiting", { p_conv: c.id });
      if (!waiting) continue;
      // The customer only said "ok" or 👍 to the staff member: there is nothing for the bot to add.
      const { data: lately } = await db().from("messages").select("direction, type, body, meta").eq("conversation_id", c.id).eq("is_internal_note", false)
        .not("type", "in", "(event,tool,note)").order("created_at", { ascending: false }).limit(25);
      if (!needsAnswer((lately ?? []).reverse())) continue;
      const { data: done } = await db().from("conversations")
        .update({ holder_type: "ai", holder_member_id: null, holder_since: now.toISOString(), ai_pending_since: new Date(now.getTime() - 60000).toISOString() })
        .eq("id", c.id).eq("holder_type", "staff").select("id");
      if (!done?.length) continue;
      await db().rpc("add_system_event", { p_conv: c.id, p_body: `No staff reply for ${mins} min: returned to the bot`, p_meta: { kind: "holder", holder_type: "ai", auto: true } });
      await db().rpc("bump_automation", { p_company: co.id, p_key: "bot_takeback" });
      returned++;
    }
  }
  return { returned };
}
