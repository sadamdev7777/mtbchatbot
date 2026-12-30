import { decayTemperature, type Temperature, STAFF_LATE, waitsForOffice } from "../core/rules.ts";
import { isWithinOfficeHours, type OfficeHours } from "../core/time.ts";
import { db } from "../db.ts";
import { needsAnswer } from "../core/quiet.ts";
import { hoursToday, officeMinutesWaited } from "../core/silent.ts";

async function rules(companyId: string) {
  const { data } = await db().from("automation_rules").select("key, enabled, config").eq("company_id", companyId);
  return new Map((data ?? []).map((r) => [r.key, r]));
}

/** Staff not replying for 30 min in office hours: notify them, then the team lead. */
export async function runStaffReminders(now = new Date()) {
  let notified = 0;
  const { data: companies } = await db().from("companies").select("id, office_hours, timezone, settings");
  for (const co of companies ?? []) {
    const r = (await rules(co.id)).get("staff_reminder");
    if (!r?.enabled || !isWithinOfficeHours(now, hoursToday(co.office_hours as OfficeHours, co.settings?.holidays, now), co.timezone)) continue;
    const mins = Number(r.config?.minutes ?? 30), leadMins = Number(r.config?.lead_after_minutes ?? 60);
    const cutoff = new Date(now.getTime() - mins * 60000).toISOString();
    const { data: convs } = await db().from("conversations")
      .select("id, holder_member_id, team_id, last_inbound_at, last_staff_reply_at, contact:contacts(name, wa_id)")
      .eq("company_id", co.id).eq("holder_type", "staff").neq("status", "closed").is("not_customer", null).lt("last_inbound_at", cutoff);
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
 * The customer is not told that staff will answer, so a chat marked Needs staff must not be missed: every active
 * staff member is alerted after 15 minutes and the owner after an hour. Each step fires once per wait. Only
 * office time counts: a wait that built up overnight starts when the office opens.
 */
export async function runNeedsStaffChase(now = new Date()) {
  let chased = 0;
  const { data: companies } = await db().from("companies").select("id, office_hours, timezone, settings");
  for (const co of companies ?? []) {
    if (!isWithinOfficeHours(now, hoursToday(co.office_hours as OfficeHours, co.settings?.holidays, now), co.timezone)) continue;
    const { data: convs } = await db().from("conversations")
      .select("id, needs_staff_since, needs_staff_reason, contact:contacts(name, wa_id)")
      // Also chats already given to a person who has not answered yet (needs_staff clears when they reply).
      .eq("company_id", co.id).eq("needs_staff", true).neq("status", "closed").is("not_customer", null)
      .lt("needs_staff_since", new Date(now.getTime() - 15 * 60000).toISOString());
    if (!convs?.length) continue;
    const { data: people } = await db().from("members").select("id, role").eq("company_id", co.id).eq("status", "active").neq("role", "accounts");
    for (const c of convs) {
      const contact = c.contact as unknown as { name: string | null; wa_id: string };
      const who = contact?.name ?? contact?.wa_id;
      const waited = officeMinutesWaited(c.needs_staff_since, now, hoursToday(co.office_hours as OfficeHours, co.settings?.holidays, now), co.timezone);
      const step = async (name: string, ids: string[], title: string) => {
        const { error } = await db().from("followup_jobs").insert({
          company_id: co.id, conversation_id: c.id, kind: "staff_reminder", step_key: `needs_chase:${c.needs_staff_since}:${name}`, due_at: now.toISOString(), status: "done", result: "notified_staff",
        });
        if (error) return; // already told
        for (const id of ids) {
          await db().rpc("notify_member", { p_member: id, p_event: "needs_staff_assigned", p_title: title, p_body: c.needs_staff_reason ?? "A customer is waiting for staff.", p_link: `/inbox?c=${c.id}` });
          chased++;
        }
      };
      const all = (people ?? []).map((m) => m.id as string), owners = (people ?? []).filter((m) => m.role === "owner").map((m) => m.id as string);
      if (waited >= 15) await step("15", all, `Not answered yet: ${who}`);
      if (waited >= 60) await step("60", owners, `${who} has waited over an hour`);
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
      const { data: convs } = await db().from("conversations").select("id, team_id").eq("holder_member_id", m.id).eq("holder_type", "staff").neq("status", "closed").is("not_customer", null);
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

/** Customers who have been quiet for 3 days turn COLD (decayTemperature). A customer with a booking is no longer a lead. */
export async function runTemperatureDecay(now = new Date()) {
  const { data: rows } = await db().from("conversation_labels")
    .select("conversation_id, company_id, label:labels!inner(name, group), conversation:conversations!inner(last_inbound_at, status, stage)")
    .eq("label.group", "temperature").in("label.name", ["HOT", "WARM", "NEW"]).neq("conversation.status", "closed").in("conversation.stage", ["lead", "lost"]);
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

/** Customers still waiting for staff get their answer from the bot: when the office closes, or after `mins` minutes while it is open. */
async function releaseWaiting(companyId: string, now: Date, open: boolean, mins: number): Promise<number> {
  const { data } = await db().from("conversations").select("id, staff_typing_until, needs_staff_reason, agent:agents!inner(mode, status)")
    .eq("company_id", companyId).eq("holder_type", "ai").not("reply_wait_since", "is", null).lt("reply_wait_since", new Date(now.getTime() - (open ? mins : 0) * 60000).toISOString())
    .neq("status", "closed").is("not_customer", null)
    .eq("agent.mode", "follow_schedule").eq("agent.status", "live");
  let n = 0;
  for (const c of data ?? []) {
    if (c.staff_typing_until && c.staff_typing_until > now.toISOString()) continue;
    // A question only staff can answer stays under Needs staff; the bot answers the rest.
    if (waitsForOffice(c.needs_staff_reason)) await db().rpc("clear_needs_staff", { p_conv: c.id });
    const { data: done } = await db().from("conversations")
      .update({ reply_wait_since: null, bot_covers_since: open ? now.toISOString() : null, ai_pending_since: new Date(now.getTime() - 60000).toISOString() })
      .eq("id", c.id).eq("holder_type", "ai").not("reply_wait_since", "is", null).select("id");
    if (!done?.length) continue;
    await db().rpc("add_system_event", { p_conv: c.id, p_body: open ? `No staff reply for ${mins} min: the bot answers until staff step in` : "The office is closed: the bot answers from here", p_meta: { kind: "holder", holder_type: "ai", auto: true } });
    n++;
  }
  return n;
}

/** Staff took a chat but the customer has waited N minutes (default 15) with no staff reply:
 *  give it back to the chat's AI agent, which answers the waiting message. */
export async function runBotTakeback(now = new Date()) {
  let returned = 0;
  const { data: companies } = await db().from("companies").select("id, office_hours, timezone, settings");
  for (const co of companies ?? []) {
    const r = (await rules(co.id)).get("bot_takeback");
    if (!r?.enabled) continue;
    const mins = Math.max(1, Number(r.config?.minutes ?? 60));
    const open = isWithinOfficeHours(now, hoursToday(co.office_hours as OfficeHours, co.settings?.holidays, now), co.timezone);
    returned += await releaseWaiting(co.id, now, open, mins);
    // Agents on "Follow schedule" answer when the office is closed, so a customer does not wait the full time for staff who went home.
    const before = (m: number) => new Date(now.getTime() - m * 60000).toISOString();
    const closedMins = Math.min(mins, 10);
    const { data: convs } = await db().from("conversations")
      .select("id, last_inbound_at, last_staff_reply_at, staff_typing_until, needs_staff, needs_staff_reason, holder_since, holder_member_id, agent:agents(mode, status)")
      .eq("company_id", co.id).eq("holder_type", "staff").neq("status", "closed").is("not_customer", null).not("agent_id", "is", null)
      .lt("last_inbound_at", before(open ? mins : closedMins));
    for (const c of convs ?? []) {
      const agent = c.agent as unknown as { mode: string; status: string } | null;
      const scheduled = agent?.mode === "follow_schedule" && agent.status === "live";
      const cutoff = before(!open && scheduled ? closedMins : mins);
      if (c.last_inbound_at > cutoff) continue;
      // The person must have had the chat for the full wait: someone who took over a minute ago is about to answer.
      if (c.holder_since && c.holder_since > cutoff) continue;
      // A chat the bot itself handed over (it had no answer) does not go back to the bot: that only loops
      // bot → staff → bot while the customer waits. Those are chased with alerts instead (runNeedsStaffChase).
      if (c.needs_staff && !(scheduled && waitsForOffice(c.needs_staff_reason))) continue;
      if (c.last_staff_reply_at && c.last_staff_reply_at >= c.last_inbound_at) continue;
      if (c.staff_typing_until && c.staff_typing_until > now.toISOString()) continue;
      const { data: waiting } = await db().rpc("customer_waiting", { p_conv: c.id });
      if (!waiting) continue;
      // The customer only said "ok" or 👍 to the staff member: there is nothing for the bot to add.
      const { data: lately } = await db().from("messages").select("direction, type, body, meta").eq("conversation_id", c.id).eq("is_internal_note", false)
        .not("type", "in", "(event,tool,note)").order("created_at", { ascending: false }).limit(25);
      if (!needsAnswer((lately ?? []).reverse())) continue;
      // A person is in the middle of this conversation (they replied in the last 12 hours) and the office is open: the
      // bot does not step in, except on "Follow schedule", where a late reply is covered by the bot. The chat goes to the top of Needs staff instead, and everybody is alerted if it stays there.
      const talking = !!c.last_staff_reply_at && Date.parse(c.last_staff_reply_at) > now.getTime() - 12 * 3600_000;
      if (open && talking && !scheduled) {
        const { data: who } = await db().from("members").select("display_name").eq("id", c.holder_member_id).maybeSingle();
        await db().rpc("set_needs_staff", { p_conv: c.id, p_reason: `${STAFF_LATE} ${mins} minutes for ${who?.display_name ?? "the staff member"} to reply` });
        continue;
      }
      const { data: done } = await db().from("conversations")
        .update({ holder_type: "ai", holder_member_id: null, holder_since: now.toISOString(), bot_covers_since: open && scheduled ? now.toISOString() : null, ai_pending_since: new Date(now.getTime() - 60000).toISOString() })
        .eq("id", c.id).eq("holder_type", "staff").select("id");
      if (!done?.length) continue;
      if (c.needs_staff) await db().rpc("clear_needs_staff", { p_conv: c.id });
      await db().rpc("add_system_event", { p_conv: c.id, p_body: open || !scheduled ? `No staff reply for ${mins} min: returned to the bot` : "The office is closed: returned to the bot", p_meta: { kind: "holder", holder_type: "ai", auto: true } });
      await db().rpc("bump_automation", { p_company: co.id, p_key: "bot_takeback" });
      returned++;
    }
  }
  return { returned };
}
