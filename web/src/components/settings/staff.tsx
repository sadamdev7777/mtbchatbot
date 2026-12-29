"use client";
import { useCallback, useEffect, useState } from "react";
import { useMe } from "@/components/shell/me-context";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { Avatar, Badge, Card, CardHeader } from "@/components/ui/misc";
import { invalidateDirectory } from "@/lib/directory";
import { ROLE_LABEL, type Role } from "@/lib/roles";
import { suggestPassword } from "@/lib/password";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { Member, Team } from "@/lib/types";
import { cn, ago } from "@/lib/utils";

const MATRIX: [string, string, string, string, string, string][] = [
  ["Inbox", "All", "All", "Own team", "Own leads only", "–"],
  ["Contacts", "Yes", "Yes", "Own team", "Own leads, view only", "–"],
  ["Dashboard / Reports", "All", "All", "Own team", "Self", "–"],
  ["Broadcast & templates", "Yes", "Yes", "Suggest", "–", "–"],
  ["AI Team & knowledge", "Yes, approves go-live", "Yes", "View", "–", "–"],
  ["Morning report", "Yes", "Yes", "Own team", "–", "–"],
  ["Payment verification", "Yes", "View", "–", "–", "Yes"],
  ["Settings", "All", "All except billing", "My notifications", "My notifications", "My notifications"],
];

export function StaffSettings() {
  const me = useMe();
  const sb = supabaseBrowser();
  const [members, setMembers] = useState<(Member & { phone: string | null; leave_source: string | null })[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [tm, setTm] = useState<{ team_id: string; member_id: string }[]>([]);
  const [invite, setInvite] = useState(false);
  const [confirm, setConfirm] = useState<{ m: Member; action: "deactivate" | "remove_invite" | "delete"; chats: number } | null>(null);
  const [link, setLink] = useState<{ name: string; phone: string | null; link: string } | null>(null);
  const [showOff, setShowOff] = useState(false);
  const [edit, setEdit] = useState<Member | null>(null);
  const [teamEdit, setTeamEdit] = useState<Team | "new" | null>(null);
  const [msg, setMsg] = useState("");
  const [q, setQ] = useState("");
  const [now, setNow] = useState(0);

  const load = useCallback(async () => {
    const [m, t, x] = await Promise.all([
      sb.from("members").select("*").order("display_name"), sb.from("teams").select("*").order("name"), sb.from("team_members").select("team_id, member_id"),
    ]);
    setMembers((m.data ?? []) as never);
    setTeams((t.data ?? []) as Team[]);
    setTm(x.data ?? []);
    setNow(Date.now());
    invalidateDirectory();
  }, [sb]);
  useEffect(() => { load(); }, [load]);

  async function setStatus(m: Member, action: "deactivate" | "reactivate" | "remove_invite" | "delete", release = true) {
    const r = await fetch("/api/staff/status", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ member_id: m.id, action, release_chats: release }) });
    const j = await r.json();
    setMsg(!r.ok ? j.error : action === "deactivate" ? `${m.display_name} is deactivated and can no longer sign in.${j.released ? ` ${j.released} open ${j.released === 1 ? "chat was" : "chats were"} moved to Needs staff.` : ""}`
      : action === "delete" ? `${m.display_name} was deleted.${j.released ? ` ${j.released} open ${j.released === 1 ? "chat was" : "chats were"} moved to Needs staff.` : ""}`
      : action === "reactivate" ? `${m.display_name} can sign in again.` : `${m.display_name} was removed.`);
    setConfirm(null);
    load();
  }
  async function ask(m: Member, action: "deactivate" | "delete") {
    const { count } = await sb.from("conversations").select("id", { count: "exact", head: true }).or(`holder_member_id.eq.${m.id},owner_member_id.eq.${m.id}`).neq("status", "closed");
    setConfirm({ m, action, chats: count ?? 0 });
  }
  async function newLink(m: Member & { phone: string | null }) {
    const r = await fetch("/api/staff/invite", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ member_id: m.id }) });
    const j = await r.json();
    if (!r.ok) return setMsg(j.error);
    setLink({ name: m.display_name, phone: m.phone, link: j.link });
  }
  const today = new Date().toISOString().slice(0, 10);
  const canManage = ["owner", "admin"].includes(me.role);
  const off = members.filter((m) => m.status === "disabled").length;
  const active = members.filter((m) => m.status === "active").length;
  const waiting = members.filter((m) => m.status === "invited").length;
  const away = members.filter((m) => m.status === "active" && (m.on_leave_until ?? "") >= today).length;
  const find = q.trim().toLowerCase();
  const shown = members.filter((m) => (showOff || m.status !== "disabled") && (!find || `${m.display_name} ${m.email}`.toLowerCase().includes(find)));
  const teamsOf = (id: string) => tm.filter((x) => x.member_id === id).map((x) => teams.find((t) => t.id === x.team_id)).filter(Boolean) as Team[];
  const peopleOf = (id: string) => tm.filter((x) => x.team_id === id).map((x) => members.find((m) => m.id === x.member_id)).filter((m) => m && m.status !== "disabled") as Member[];
  const empty = teams.filter((t) => !t.is_general && !peopleOf(t.id).length).length;

  const canChangeRole = (target: Role, to?: Role) => me.role === "owner" || (!["owner", "admin"].includes(target) && !["owner", "admin"].includes(to ?? "staff"));

  return (
    <div className="flex flex-col gap-4 md:gap-5">
      {msg ? <p role="status" className="rounded-lg border border-line bg-panel px-3 py-2 text-sm">{msg}</p> : null}
      <Card>
        <CardHeader title={`Staff (${members.length - off})`}
          description={[`${active} active`, waiting ? `${waiting} not joined yet` : "", away ? `${away} on leave` : ""].filter(Boolean).join(" · ")}
          action={canManage ? <Button onClick={() => setInvite(true)}>Add staff</Button> : null} />
        <div className={cn("flex flex-wrap items-center gap-3 border-b border-line px-4 py-2.5 md:px-6", members.length <= 8 && !off && "hidden")}>
          {members.length > 8 ? <Input aria-label="Search staff" type="search" placeholder="Search name or email" className="h-10 w-full sm:w-64" value={q} onChange={(e) => setQ(e.target.value)} /> : null}
          {off ? <label className="inline-flex items-center gap-1.5 text-sm text-muted"><input type="checkbox" checked={showOff} onChange={() => setShowOff(!showOff)} />Show deactivated ({off})</label> : null}
        </div>
        <ul className="divide-y divide-line">
          {shown.map((m) => {
            const mine = teamsOf(m.id);
            const self = m.id === me.member_id;
            const manage = canManage && !self && canChangeRole(m.role as Role);
            const onLeave = m.status === "active" && (m.on_leave_until ?? "") >= today;
            const online = m.status === "active" && !!m.last_seen_at && now - Date.parse(m.last_seen_at) < 5 * 60_000;
            return (
              <li key={m.id} className={cn("flex items-center gap-3.5 px-4 py-3.5 text-sm md:px-6", m.status === "disabled" && "opacity-60")}>
                <span className="relative shrink-0"><Avatar name={m.display_name} size={42} light />{online ? <span title="Online now" className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-white bg-success" /> : null}</span>
                <div className="min-w-0 flex-1 md:flex md:items-center md:gap-4">
                  <div className="min-w-0 md:w-[38%]">
                    <p className="truncate text-[15px] font-semibold text-ink">{m.display_name}{self ? <span className="ml-1.5 text-[13px] font-normal text-muted">you</span> : null}</p>
                    <p className="truncate text-[13px] text-muted">{ROLE_LABEL[m.role as Role]}{m.status === "invited" ? null : online ? ", online now" : m.last_seen_at ? `, seen ${ago(m.last_seen_at)}` : ", never signed in"}</p>
                  </div>
                  <p className="mt-0.5 min-w-0 truncate text-[13px] text-body md:mt-0 md:flex-1 md:text-sm" title={mine.map((t) => t.name).join(", ")}>{mine.length > 3 ? `${mine.slice(0, 3).map((t) => t.name).join(", ")} and ${mine.length - 3} more` : mine.length ? mine.map((t) => t.name).join(", ") : m.status === "active" && m.role !== "accounts" ? <span className="text-muted">No team yet</span> : null}</p>
                  {m.status === "invited" ? <Badge tone="warn">Not joined yet</Badge> : m.status === "disabled" ? <Badge tone="neutral">Deactivated</Badge>
                    : onLeave ? <Badge tone="info">On leave until {new Date(`${m.on_leave_until}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</Badge> : null}
                </div>
                {canManage && (self || canChangeRole(m.role as Role)) ? <Button variant="secondary" className="h-9 px-3.5" onClick={() => setEdit(m)}>Edit</Button> : null}
                {manage ? (
                  <RowMenu name={m.display_name} items={m.status === "active" ? [["Deactivate", () => ask(m, "deactivate")], ["Delete", () => ask(m, "delete"), true]]
                    : m.status === "disabled" ? [["Reactivate", () => setStatus(m, "reactivate")], ["Delete", () => ask(m, "delete"), true]]
                    : [["Get setup link", () => newLink(m)], ["Delete", () => setConfirm({ m, action: "remove_invite", chats: 0 }), true]]} />
                ) : canManage ? <span className="w-9 shrink-0" aria-hidden /> : null}
              </li>
            );
          })}
          {!shown.length ? <li className="px-5 py-8 text-center text-sm text-muted">{find ? `No staff match "${q.trim()}".` : "No staff yet."}</li> : null}
        </ul>
      </Card>
      <Card>
        <CardHeader title={`Teams (${teams.length})`}
          description={empty ? `${empty} ${empty === 1 ? "team has" : "teams have"} no staff yet. Their chats go to the fallback team until you add someone.` : "Each new chat goes to the next person in its team, in turn."}
          action={canManage ? <Button variant="secondary" onClick={() => setTeamEdit("new")}>New team</Button> : null} />
        <ul className="grid sm:grid-cols-2">
          {teams.map((t) => {
            const people = peopleOf(t.id);
            const lead = t.lead_member_id ? members.find((m) => m.id === t.lead_member_id) : null;
            const names = people.map((m) => m.display_name.split(" ")[0]);
            const inner = (
              <>
                <span className="min-w-0 flex-1"><strong className="block truncate text-[15px] font-semibold">{t.name}{t.is_general ? <span className="ml-1.5 text-[13px] font-normal text-muted">gets every other chat</span> : null}</strong>
                  <span className={cn("block truncate text-[13px]", people.length ? "text-muted" : "font-semibold text-warn-ink")}>{people.length ? `${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}${lead ? `, led by ${lead.display_name}` : ""}` : "Nobody yet"}</span></span>
                <span className="flex shrink-0 -space-x-2">{people.slice(0, 3).map((m) => <span key={m.id} className="rounded-full ring-2 ring-white"><Avatar name={m.display_name} size={30} light /></span>)}</span>
              </>
            );
            const row = "flex w-full min-h-[68px] items-center gap-3 px-4 py-3 text-left md:px-6";
            return <li key={t.id} className="border-b border-line sm:odd:border-r">{canManage ? <button type="button" aria-label={`Manage ${t.name}`} onClick={() => setTeamEdit(t)} className={cn(row, "hover:bg-panel")}>{inner}</button> : <div className={row}>{inner}</div>}</li>;
          })}
        </ul>
      </Card>
      <Card>
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 md:px-5 md:py-4">
            <span><span className="block text-[15px] font-semibold text-ink md:text-base">Roles: who sees what</span><span className="block text-[13px] text-muted">What each role can open and change.</span></span>
            <span aria-hidden className="text-sm font-semibold text-brand group-open:hidden">Show</span><span aria-hidden className="hidden text-sm font-semibold text-brand group-open:inline">Hide</span>
          </summary>
          <div className="relative overflow-x-auto border-t border-line">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="border-b border-line bg-panel text-xs font-semibold text-muted"><tr><th className="px-4 py-3">Menu</th>{(["owner", "admin", "team_lead", "staff", "accounts"] as Role[]).map((r) => <th key={r} className="px-3 py-3">{ROLE_LABEL[r]}</th>)}</tr></thead>
              <tbody>{MATRIX.map((row) => <tr key={row[0]} className="border-b border-line last:border-0">{row.map((c, i) => <td key={i} className={i ? "px-3 py-2.5" : "px-4 py-2.5 font-semibold"}>{c}</td>)}</tr>)}</tbody>
            </table>
          </div>
          <p className="border-t border-line px-4 py-3 text-xs text-muted md:px-5">Everyone signs in with email and password. Deactivated staff cannot sign in; their chat history stays, and they can be reactivated at any time.</p>
        </details>
      </Card>
      <InviteDialog open={invite} teams={teams} onClose={() => { setInvite(false); load(); }} />
      {edit ? <EditDialog key={edit.id} m={edit} self={edit.id === me.member_id} teams={teams} tm={tm} roles={(Object.keys(ROLE_LABEL) as Role[]).filter((r) => canChangeRole(edit.role as Role, r) || r === edit.role)} roleLocked={edit.id === me.member_id || !canChangeRole(edit.role as Role)} onClose={() => setEdit(null)} onSaved={(text) => { setEdit(null); setMsg(text); load(); }} /> : null}
      {link ? <Dialog open onClose={() => setLink(null)} title={`Setup link for ${link.name}`}><SetupLink {...link} /></Dialog> : null}
      {confirm ? (
        <ConfirmDialog key={confirm.m.id + confirm.action} {...confirm} onClose={() => setConfirm(null)} onConfirm={(release) => setStatus(confirm.m, confirm.action, release)} />
      ) : null}
      {teamEdit ? <TeamDialog team={teamEdit === "new" ? null : teamEdit} members={members} tm={tm} onClose={() => { setTeamEdit(null); load(); }} /> : null}
    </div>
  );
}

/** The less common actions for one person, behind three dots, so Delete is never next to Edit. */
function RowMenu({ name, items }: { name: string; items: [string, () => void, boolean?][] }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative shrink-0">
      <button type="button" aria-label={`More for ${name}`} aria-expanded={open} onClick={() => setOpen(!open)} className="flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-chip">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg></button>
      {open ? (
        <>
          <button type="button" aria-label="Close menu" className="fixed inset-0 z-10 cursor-default" onClick={() => setOpen(false)} />
          <span className="absolute right-0 top-10 z-20 flex w-44 flex-col overflow-hidden rounded-xl border border-line bg-white py-1 shadow-xl">
            {items.map(([label, run, danger]) => <button key={label} type="button" onClick={() => { setOpen(false); run(); }} className={cn("px-4 py-2.5 text-left text-sm font-semibold hover:bg-panel", danger ? "text-danger" : "text-body")}>{label}</button>)}
          </span>
        </>
      ) : null}
    </span>
  );
}

/** A tidy grid of tick boxes, used for teams and team members. */
function Checks({ legend, items, value, onChange, empty }: { legend: string; items: { id: string; label: string }[]; value: string[]; onChange: (v: string[]) => void; empty?: string }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-[13px] font-semibold text-body">{legend}{value.length ? <span className="ml-1.5 font-normal text-muted">{value.length} chosen</span> : null}</legend>
      {items.length > 1 ? (
        <div className="mb-2 flex gap-3 text-[13px] font-semibold">
          <button type="button" className="text-brand underline-offset-2 hover:underline disabled:text-muted disabled:no-underline" disabled={items.every((it) => value.includes(it.id))}
            onClick={() => onChange([...new Set([...value, ...items.map((it) => it.id)])])}>Select all</button>
          <button type="button" className="text-brand underline-offset-2 hover:underline disabled:text-muted disabled:no-underline" disabled={!value.length} onClick={() => onChange([])}>Clear</button>
        </div>
      ) : null}
      {items.length ? (
        <div className="grid max-h-52 grid-cols-2 gap-1.5 overflow-y-auto sm:grid-cols-3">
          {items.map((it) => {
            const on = value.includes(it.id);
            return (
              <label key={it.id} className={cn("flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-sm", on ? "border-brand bg-brand-soft text-ink" : "border-line")}>
                <input type="checkbox" checked={on} onChange={() => onChange(on ? value.filter((x) => x !== it.id) : [...value, it.id])} /><span className="truncate">{it.label}</span>
              </label>
            );
          })}
        </div>
      ) : <p className="text-sm text-muted">{empty ?? "Nothing to choose yet."}</p>}
    </fieldset>
  );
}

/** The one-time link a new staff member opens to set their own password. */
function SetupLink({ name, phone, link }: { name: string; phone: string | null; link: string }) {
  const [copied, setCopied] = useState(false);
  const text = `Hi ${name}, you have been added to MTB Inbox. Open this link to set your password (valid for 24 hours): ${link}`;
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p>Send this link to {name}. They open it, set their own password and they are in. It works once and expires after 24 hours; use <b>Get link</b> in the staff list for a new one.</p>
      <Input readOnly aria-label="Setup link" value={link} onFocus={(e) => e.target.select()} />
      <div className="flex flex-wrap gap-2">
        <Button onClick={async () => { await navigator.clipboard.writeText(link); setCopied(true); }}>{copied ? "Copied" : "Copy link"}</Button>
        <a className="inline-flex h-11 items-center rounded-lg border border-input bg-white px-4 text-sm font-semibold hover:bg-panel md:h-10" target="_blank" rel="noreferrer"
          href={`https://wa.me/${phone ?? ""}?text=${encodeURIComponent(text)}`}>Send on WhatsApp</a>
      </div>
    </div>
  );
}

/** Everything about someone already on the staff list: profile, sign-in, role, teams and leave. */
function EditDialog({ m, self, teams, tm, roles, roleLocked, onClose, onSaved }: { m: Member; self: boolean; teams: Team[]; tm: { team_id: string; member_id: string }[]; roles: Role[]; roleLocked: boolean; onClose: () => void; onSaved: (text: string) => void }) {
  const me = useMe();
  const sb = supabaseBrowser();
  const before = tm.filter((x) => x.member_id === m.id).map((x) => x.team_id);
  const [v, setV] = useState({ display_name: m.display_name, email: m.email ?? "", phone: (m as { phone?: string | null }).phone ?? "", password: "" });
  const [role, setRole] = useState<string>(m.role);
  const [leave, setLeave] = useState(m.on_leave_until ?? "");
  const [teamIds, setTeamIds] = useState<string[]>(before);
  const [msg, setMsg] = useState("");
  const [pwMsg, setPwMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const emailChanged = v.email.trim().toLowerCase() !== (m.email ?? "").toLowerCase();
  async function save() {
    if (v.password && v.password.length < 8) { setPwMsg("Use at least 8 characters."); return document.getElementById("ed-pass")?.focus(); }
    setBusy(true); setMsg(""); setPwMsg("");
    const r = await fetch("/api/staff/update", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ member_id: m.id, ...v }) });
    const j = await r.json();
    if (!r.ok) {
      setBusy(false);
      if (j.field !== "password") return setMsg(j.error);
      setPwMsg(j.error);
      return document.getElementById("ed-pass")?.focus();
    }
    const patch: Record<string, unknown> = {};
    if (!roleLocked && role !== m.role) patch.role = role;
    if (leave !== (m.on_leave_until ?? "")) { patch.on_leave_until = leave || null; patch.leave_source = leave ? "manual" : null; }
    if (Object.keys(patch).length) {
      const { error } = await sb.from("members").update(patch).eq("id", m.id);
      if (error) { setBusy(false); return setMsg(`Profile saved, but role or leave was not: ${error.message}`); }
    }
    const add = teamIds.filter((x) => !before.includes(x)), del = before.filter((x) => !teamIds.includes(x));
    if (add.length) {
      const { error } = await sb.from("team_members").insert(add.map((t) => ({ company_id: me.company_id, team_id: t, member_id: m.id })));
      if (error) { setBusy(false); return setMsg(`Profile saved, but the teams were not: ${error.message}`); }
    }
    if (del.length) {
      const { error } = await sb.from("team_members").delete().eq("member_id", m.id).in("team_id", del);
      if (error) { setBusy(false); return setMsg(`Profile saved, but the teams were not: ${error.message}`); }
    }
    setBusy(false);
    const pw = j.password_changed ? (self ? " Your password was changed." : " The password was changed. Tell them the new one yourself.") : "";
    onSaved((j.email_changed ? `${v.display_name} now signs in with ${v.email.trim().toLowerCase()}. Tell them: the old email no longer works, the password is the same.` : `${v.display_name}'s profile was saved.`) + pw);
  }
  const head = "text-xs font-semibold uppercase tracking-wide text-muted";
  return (
    <Dialog open onClose={onClose} title={`Edit ${m.display_name}`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy || !v.display_name.trim() || !v.email.trim()}>{busy ? "Saving…" : "Save"}</Button></>}>
      <div className="flex flex-col gap-3">
        <p className={head}>Profile</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" htmlFor="ed-name"><Input id="ed-name" value={v.display_name} onChange={(e) => setV({ ...v, display_name: e.target.value })} /></Field>
          <Field label="WhatsApp number (optional)" htmlFor="ed-phone"><Input id="ed-phone" inputMode="tel" placeholder="60123456789" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} /></Field>
        </div>
        <p className={cn(head, "mt-2")}>Sign-in</p>
        <Field label="Email" htmlFor="ed-email" hint="The email they sign in with."><Input id="ed-email" type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} /></Field>
        {emailChanged ? (
          <p role="note" className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn-ink">
            {self ? "You will sign in with the new email from now on. Your password stays the same." : `${m.display_name} will have to sign in with the new email from now on. The password stays the same, and no email is sent to tell them.`}
          </p>
        ) : null}
        <Field label="New password (optional)" htmlFor="ed-pass" hint={m.status === "invited" ? "Not joined yet. Use Get link so they set their own password." : "Leave empty to keep the current password. At least 8 characters; common ones such as 12345678 are refused. No email is sent, so pass it to them yourself."}>
          <div className="flex gap-2">
            <Input id="ed-pass" type="text" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-invalid={!!pwMsg} aria-describedby={pwMsg ? "ed-pass-err" : undefined} className={pwMsg ? "border-danger" : undefined} disabled={m.status === "invited"} value={v.password} onChange={(e) => { setV({ ...v, password: e.target.value }); setPwMsg(""); }} />
            <Button variant="secondary" disabled={m.status === "invited"} onClick={() => { setV({ ...v, password: suggestPassword() }); setPwMsg(""); }}>Suggest</Button>
          </div>
          {pwMsg ? <p id="ed-pass-err" role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm font-medium text-danger">{pwMsg}</p> : null}
        </Field>
        <p className={cn(head, "mt-2")}>Work</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Role" htmlFor="ed-role" hint={self ? "You cannot change your own role." : undefined}>
            <Select id="ed-role" value={role} disabled={roleLocked} onChange={(e) => setRole(e.target.value)}>{roles.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</Select>
          </Field>
          <Field label="On leave until" htmlFor="ed-leave" hint={(m as { leave_source?: string | null }).leave_source === "hrboost" ? "Set from HRBoost." : "Empty = not on leave. No new chats while away."}>
            <Input id="ed-leave" type="date" value={leave} onChange={(e) => setLeave(e.target.value)} />
          </Field>
        </div>
        <Checks legend="Teams" items={teams.map((t) => ({ id: t.id, label: t.name }))} value={teamIds} onChange={setTeamIds} />
        {msg ? <p role="alert" className="text-sm text-danger">{msg}</p> : null}
      </div>
    </Dialog>
  );
}

function ConfirmDialog({ m, action, chats, onClose, onConfirm }: { m: Member; action: "deactivate" | "remove_invite" | "delete"; chats: number; onClose: () => void; onConfirm: (release: boolean) => void }) {
  const [release, setRelease] = useState(true);
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState("");
  const go = () => { setBusy(true); onConfirm(release); };
  if (action === "delete") return (
    <Dialog open onClose={onClose} title={`Delete ${m.display_name} for good?`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="danger" disabled={busy || typed.trim().toLowerCase() !== "delete"} onClick={go}>Delete permanently</Button></>}>
      <div className="flex flex-col gap-3 text-sm">
        <p>This erases {m.display_name}&apos;s account ({m.email}) and <b>cannot be undone</b>.</p>
        <ul className="list-disc pl-5 text-muted">
          <li>Their chats and messages stay, but no longer show who sent them.</li>
          <li>Reports lose their name on past work.</li>
          {chats ? <li>Their {chats} open {chats === 1 ? "chat goes" : "chats go"} back to the team.</li> : null}
        </ul>
        {m.status === "active" ? <p className="rounded-lg bg-panel p-3">If they have only left the company, <b>Deactivate</b> is usually enough: it blocks sign-in and keeps their name on past chats.</p> : null}
        <Field label='Type "delete" to confirm' htmlFor="del-confirm"><Input id="del-confirm" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} /></Field>
      </div>
    </Dialog>
  );
  if (action === "remove_invite") return (
    <Dialog open onClose={onClose} title={`Delete ${m.display_name}?`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="danger" disabled={busy} onClick={go}>Delete</Button></>}>
      <p className="text-sm">{m.display_name} ({m.email}) has not joined yet. Deleting removes this entry and their setup link stops working. This cannot be undone, but you can add them again.</p>
    </Dialog>
  );
  return (
    <Dialog open onClose={onClose} title={`Deactivate ${m.display_name}?`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="danger" disabled={busy} onClick={go}>Deactivate</Button></>}>
      <div className="flex flex-col gap-3 text-sm">
        <p>{m.display_name} will be signed out and cannot sign in again. Their chat history and notes stay. You can reactivate them at any time.</p>
        {chats ? (
          <label className="flex items-start gap-2 rounded-lg bg-panel p-3"><input type="checkbox" className="mt-0.5" checked={release} onChange={() => setRelease(!release)} />
            <span>Hand over their {chats} open {chats === 1 ? "chat" : "chats"} to the team. Chats waiting for our reply go to <b>Needs staff</b>.</span></label>
        ) : <p className="text-muted">They have no open chats.</p>}
      </div>
    </Dialog>
  );
}

function InviteDialog({ open, teams, onClose }: { open: boolean; teams: Team[]; onClose: () => void }) {
  const me = useMe();
  const blank = { email: "", display_name: "", phone: "", role: "staff", team_ids: [] as string[] };
  const [v, setV] = useState(blank);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ name: string; phone: string | null; link: string } | null>(null);
  async function send() {
    setBusy(true); setMsg("");
    const r = await fetch("/api/staff/invite", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(v) });
    const j = await r.json();
    setBusy(false);
    if (!r.ok) return setMsg(j.error);
    setDone({ name: v.display_name.trim() || v.email, phone: v.phone.replace(/\D/g, "") || null, link: j.link });
    setV(blank);
  }
  const close = () => { setMsg(""); setDone(null); onClose(); };
  if (done) return (
    <Dialog open={open} onClose={close} title={`${done.name} is added`} footer={<><Button variant="secondary" onClick={() => setDone(null)}>Add another</Button><Button onClick={close}>Done</Button></>}>
      <SetupLink {...done} />
    </Dialog>
  );
  return (
    <Dialog open={open} onClose={close} title="Add staff" footer={<Button onClick={send} disabled={busy || !v.email.trim() || !v.display_name.trim()}>Add staff</Button>}>
      <div className="flex flex-col gap-3">
        <Field label="Name" htmlFor="inv-name"><Input id="inv-name" value={v.display_name} onChange={(e) => setV({ ...v, display_name: e.target.value })} /></Field>
        <Field label="Email" htmlFor="inv-email" hint="They sign in with this email."><Input id="inv-email" type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} /></Field>
        <Field label="WhatsApp number (optional)" htmlFor="inv-phone" hint="To send them the setup link on WhatsApp."><Input id="inv-phone" inputMode="tel" placeholder="60123456789" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} /></Field>
        <Field label="Role" htmlFor="inv-role">
          <Select id="inv-role" value={v.role} onChange={(e) => setV({ ...v, role: e.target.value })}>
            {(Object.keys(ROLE_LABEL) as Role[]).filter((r) => me.role === "owner" || !["owner", "admin"].includes(r)).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </Select>
        </Field>
        <Checks legend="Teams" items={teams.map((t) => ({ id: t.id, label: t.name }))} value={v.team_ids} onChange={(team_ids) => setV({ ...v, team_ids })} />
        {msg ? <p role="alert" className="text-sm text-danger">{msg}</p> : null}
      </div>
    </Dialog>
  );
}

function TeamDialog({ team, members, tm, onClose }: { team: Team | null; members: Member[]; tm: { team_id: string; member_id: string }[]; onClose: () => void }) {
  const me = useMe();
  const sb = supabaseBrowser();
  const [name, setName] = useState(team?.name ?? "");
  const [lead, setLead] = useState(team?.lead_member_id ?? "");
  const [ids, setIds] = useState<string[]>(team ? tm.filter((x) => x.team_id === team.id).map((x) => x.member_id) : []);
  const [msg, setMsg] = useState("");
  async function save() {
    let id = team?.id;
    if (id) {
      const { error } = await sb.from("teams").update({ name, lead_member_id: lead || null }).eq("id", id);
      if (error) return setMsg(error.message);
    } else {
      const { data, error } = await sb.from("teams").insert({ company_id: me.company_id, name, lead_member_id: lead || null }).select("id").single();
      if (error) return setMsg(error.message);
      id = data.id;
    }
    const before = tm.filter((x) => x.team_id === id).map((x) => x.member_id);
    const add = ids.filter((x) => !before.includes(x)), del = before.filter((x) => !ids.includes(x));
    if (add.length) await sb.from("team_members").insert(add.map((m) => ({ company_id: me.company_id, team_id: id, member_id: m })));
    if (del.length) await sb.from("team_members").delete().eq("team_id", id!).in("member_id", del);
    onClose();
  }
  return (
    <Dialog open onClose={onClose} title={team ? `Manage ${team.name}` : "New team"} footer={<Button onClick={save} disabled={!name.trim()}>Save</Button>}>
      <div className="flex flex-col gap-3">
        <Field label="Team name" htmlFor="tm-name"><Input id="tm-name" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Team lead" htmlFor="tm-lead"><Select id="tm-lead" value={lead} onChange={(e) => setLead(e.target.value)}><option value="">None</option>{members.filter((m) => m.status === "active").map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}</Select></Field>
        <Checks legend="Members" items={members.filter((m) => m.status === "active" && m.role !== "accounts").map((m) => ({ id: m.id, label: m.display_name }))} value={ids} onChange={setIds} empty="No active staff yet. Add staff first." />
        {msg ? <p role="alert" className="text-sm text-danger">{msg}</p> : null}
      </div>
    </Dialog>
  );
}

