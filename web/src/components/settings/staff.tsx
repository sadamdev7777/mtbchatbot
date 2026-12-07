"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useMe } from "@/components/shell/me-context";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { Avatar, Badge, Card, CardHeader } from "@/components/ui/misc";
import { invalidateDirectory } from "@/lib/directory";
import { ROLE_LABEL, type Role } from "@/lib/roles";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { Member, Team } from "@/lib/types";
import { timeAgo } from "@/lib/utils";

const MATRIX: [string, string, string, string, string, string][] = [
  ["Inbox", "All", "All", "Own team", "Own chats + own team", "–"],
  ["Contacts", "Yes", "Yes", "Own team", "View only", "–"],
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

  const load = useCallback(async () => {
    const [m, t, x] = await Promise.all([
      sb.from("members").select("*").order("display_name"), sb.from("teams").select("*").order("name"), sb.from("team_members").select("team_id, member_id"),
    ]);
    setMembers((m.data ?? []) as never);
    setTeams((t.data ?? []) as Team[]);
    setTm(x.data ?? []);
    invalidateDirectory();
  }, [sb]);
  useEffect(() => { load(); }, [load]);

  async function update(id: string, patch: Record<string, unknown>) {
    const { error } = await sb.from("members").update(patch).eq("id", id);
    setMsg(error ? error.message : "Saved");
    load();
  }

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
    const { count } = await sb.from("conversations").select("id", { count: "exact", head: true }).eq("holder_member_id", m.id).neq("status", "closed");
    setConfirm({ m, action, chats: count ?? 0 });
  }
  async function newLink(m: Member & { phone: string | null }) {
    const r = await fetch("/api/staff/invite", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ member_id: m.id }) });
    const j = await r.json();
    if (!r.ok) return setMsg(j.error);
    setLink({ name: m.display_name, phone: m.phone, link: j.link });
  }
  const off = members.filter((m) => m.status === "disabled").length;
  const shown = members.filter((m) => showOff || m.status !== "disabled");

  const canChangeRole = (target: Role, to?: Role) => me.role === "owner" || (!["owner", "admin"].includes(target) && !["owner", "admin"].includes(to ?? "staff"));

  return (
    <div className="flex flex-col gap-5">
      {msg ? <p role="status" className="rounded-lg bg-panel px-3 py-2 text-sm">{msg}</p> : null}
      <Card className="overflow-x-auto">
        <CardHeader title={`Staff (${members.length - off})`} action={<div className="flex items-center gap-3">
          {off ? <label className="inline-flex items-center gap-1.5 text-sm text-muted"><input type="checkbox" checked={showOff} onChange={() => setShowOff(!showOff)} />Show deactivated ({off})</label> : null}
          {["owner", "admin"].includes(me.role) ? <Button onClick={() => setInvite(true)}>Add staff</Button> : null}</div>} />
        <table className="w-full min-w-[1180px] text-left text-sm">
          <thead className="border-b border-line bg-panel text-xs font-semibold text-muted">
            <tr><th className="px-4 py-3">Name</th><th className="px-3 py-3">Role</th><th className="px-3 py-3">Teams</th><th className="px-3 py-3">WhatsApp (for tests)</th><th className="px-3 py-3">On leave until</th><th className="px-3 py-3">Status</th><th className="px-3 py-3">Last seen</th><th className="px-3 py-3"><span className="sr-only">Actions</span></th></tr>
          </thead>
          <tbody>
            {shown.map((m) => (
              <tr key={m.id} className={m.status === "disabled" ? "border-b border-line bg-panel text-muted last:border-0" : "border-b border-line last:border-0"}>
                <td className="px-4 py-3"><div className="flex items-center gap-2"><Avatar name={m.display_name} colour={m.avatar_color} size={30} /><div><p className="font-semibold">{m.display_name}</p><p className="text-xs text-muted">{m.email}</p></div></div></td>
                <td className="px-3 py-3">
                  <Select aria-label={`Role of ${m.display_name}`} className="h-9" value={m.role} disabled={!canChangeRole(m.role as Role) || m.id === me.member_id}
                    onChange={(e) => update(m.id, { role: e.target.value })}>
                    {(Object.keys(ROLE_LABEL) as Role[]).filter((r) => canChangeRole(m.role as Role, r) || r === m.role).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                  </Select>
                </td>
                <td className="px-3 py-3 text-muted">{tm.filter((x) => x.member_id === m.id).map((x) => teams.find((t) => t.id === x.team_id)?.name).join(", ") || "–"}</td>
                <td className="px-3 py-3"><Input aria-label={`WhatsApp number of ${m.display_name}`} className="h-9" defaultValue={m.phone ?? ""} placeholder="60123456789"
                  disabled={m.id !== me.member_id && !["owner", "admin"].includes(me.role)} onBlur={(e) => e.target.value !== (m.phone ?? "") && update(m.id, { phone: e.target.value || null })} /></td>
                <td className="px-3 py-3"><Input aria-label={`Leave for ${m.display_name}`} type="date" className="h-9" defaultValue={m.on_leave_until ?? ""}
                  onChange={(e) => update(m.id, { on_leave_until: e.target.value || null, leave_source: e.target.value ? "manual" : null })} />
                  {m.leave_source === "hrboost" ? <span className="text-xs text-muted">from HRBoost</span> : null}</td>
                <td className="px-3 py-3">
                  {m.status === "invited" ? <Badge tone="warn">Not joined yet</Badge> : m.status === "disabled" ? <Badge tone="neutral">Deactivated</Badge> : <Badge tone="success">Active</Badge>}
                </td>
                <td className="px-3 py-3 text-muted">{m.last_seen_at ? `${timeAgo(m.last_seen_at)} ago` : "Never"}</td>
                <td className="px-3 py-3 text-right">
                  <span className="inline-flex items-center gap-2">
                  {["owner", "admin"].includes(me.role) && (m.id === me.member_id || canChangeRole(m.role as Role)) ? <Button size="sm" variant="secondary" onClick={() => setEdit(m)}>Edit</Button> : null}
                  {m.id === me.member_id || !["owner", "admin"].includes(me.role) || !canChangeRole(m.role as Role) ? null : m.status === "active" ? (
                    <span className="inline-flex gap-2"><Button size="sm" variant="secondary" onClick={() => ask(m, "deactivate")}>Deactivate</Button>
                      <Button size="sm" variant="ghost" className="text-danger" onClick={() => ask(m, "delete")}>Delete</Button></span>
                  ) : m.status === "disabled" ? (
                    <span className="inline-flex gap-2"><Button size="sm" variant="secondary" onClick={() => setStatus(m, "reactivate")}>Reactivate</Button>
                      <Button size="sm" variant="ghost" className="text-danger" onClick={() => ask(m, "delete")}>Delete</Button></span>
                  ) : (
                    <span className="inline-flex gap-2"><Button size="sm" variant="secondary" onClick={() => newLink(m)}>Get link</Button>
                      <Button size="sm" variant="ghost" className="text-danger" onClick={() => setConfirm({ m, action: "remove_invite", chats: 0 })}>Delete</Button></span>
                  )}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card>
        <CardHeader title="Teams" action={<Button variant="secondary" onClick={() => setTeamEdit("new")}>New team</Button>} />
        <ul className="divide-y divide-line">
          {teams.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
              <div><p className="font-semibold">{t.name}{t.is_general ? <span className="ml-2 text-xs font-normal text-muted">fallback team</span> : null}</p>
                <p className="text-muted">{tm.filter((x) => x.team_id === t.id).map((x) => members.find((m) => m.id === x.member_id)?.display_name).join(", ") || "No members"}
                  {t.lead_member_id ? ` · lead: ${members.find((m) => m.id === t.lead_member_id)?.display_name}` : ""}</p></div>
              <Button size="sm" variant="secondary" onClick={() => setTeamEdit(t)}>Manage</Button>
            </li>
          ))}
        </ul>
        <p className="px-5 pb-4 text-xs text-muted">Every member added or removed is recorded in the <Link href="/settings/activity">activity log</Link>.</p>
      </Card>
      <Card className="overflow-x-auto">
        <CardHeader title="Roles: who sees what" />
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="border-b border-line bg-panel text-xs font-semibold text-muted"><tr><th className="px-4 py-3">Menu</th>{(["owner", "admin", "team_lead", "staff", "accounts"] as Role[]).map((r) => <th key={r} className="px-3 py-3">{ROLE_LABEL[r]}</th>)}</tr></thead>
          <tbody>{MATRIX.map((row) => <tr key={row[0]} className="border-b border-line last:border-0">{row.map((c, i) => <td key={i} className={i ? "px-3 py-2.5" : "px-4 py-2.5 font-semibold"}>{c}</td>)}</tr>)}</tbody>
        </table>
        <p className="px-5 py-4 text-xs text-muted">Everyone signs in with email and password. Deactivated staff cannot sign in; their chat history stays, and they can be reactivated at any time.</p>
      </Card>
      <InviteDialog open={invite} teams={teams} onClose={() => { setInvite(false); load(); }} />
      {edit ? <EditDialog key={edit.id} m={edit} self={edit.id === me.member_id} onClose={() => setEdit(null)} onSaved={(text) => { setEdit(null); setMsg(text); load(); }} /> : null}
      {link ? <Dialog open onClose={() => setLink(null)} title={`Setup link for ${link.name}`}><SetupLink {...link} /></Dialog> : null}
      {confirm ? (
        <ConfirmDialog key={confirm.m.id + confirm.action} {...confirm} onClose={() => setConfirm(null)} onConfirm={(release) => setStatus(confirm.m, confirm.action, release)} />
      ) : null}
      {teamEdit ? <TeamDialog team={teamEdit === "new" ? null : teamEdit} members={members} tm={tm} onClose={() => { setTeamEdit(null); load(); }} /> : null}
    </div>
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

/** Name, WhatsApp number and sign-in email of someone already on the staff list. Role and teams are changed in the table. */
function EditDialog({ m, self, onClose, onSaved }: { m: Member; self: boolean; onClose: () => void; onSaved: (text: string) => void }) {
  const [v, setV] = useState({ display_name: m.display_name, email: m.email ?? "", phone: (m as { phone?: string | null }).phone ?? "", password: "" });
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const emailChanged = v.email.trim().toLowerCase() !== (m.email ?? "").toLowerCase();
  async function save() {
    setBusy(true); setMsg("");
    const r = await fetch("/api/staff/update", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ member_id: m.id, ...v }) });
    const j = await r.json();
    setBusy(false);
    if (!r.ok) return setMsg(j.error);
    const pw = j.password_changed ? (self ? " Your password was changed." : " The password was changed. Tell them the new one yourself.") : "";
    onSaved((j.email_changed ? `${v.display_name} now signs in with ${v.email.trim().toLowerCase()}. Tell them: the old email no longer works, the password is the same.` : `${v.display_name}'s profile was saved.`) + pw);
  }
  return (
    <Dialog open onClose={onClose} title={`Edit ${m.display_name}`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy || !v.display_name.trim() || !v.email.trim() || (v.password.length > 0 && v.password.length < 8)}>{busy ? "Saving…" : "Save"}</Button></>}>
      <div className="flex flex-col gap-3">
        <Field label="Name" htmlFor="ed-name"><Input id="ed-name" value={v.display_name} onChange={(e) => setV({ ...v, display_name: e.target.value })} /></Field>
        <Field label="Email" htmlFor="ed-email" hint="The email they sign in with."><Input id="ed-email" type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} /></Field>
        {emailChanged ? (
          <p role="note" className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn-ink">
            {self ? "You will sign in with the new email from now on. Your password stays the same." : `${m.display_name} will have to sign in with the new email from now on. The password stays the same, and no email is sent to tell them.`}
          </p>
        ) : null}
        <Field label="WhatsApp number (optional)" htmlFor="ed-phone"><Input id="ed-phone" inputMode="tel" placeholder="60123456789" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} /></Field>
        <Field label="New password (optional)" htmlFor="ed-pass" hint={m.status === "invited" ? "Not joined yet. Use Get link so they set their own password." : "Leave empty to keep the current password. At least 8 characters. No email is sent, so pass it to them yourself."}>
          <Input id="ed-pass" type="text" autoComplete="off" disabled={m.status === "invited"} value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} />
        </Field>
        <p className="text-xs text-muted">Role and teams are changed directly in the staff list.</p>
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
        <fieldset><legend className="mb-1 text-[13px] font-semibold text-body">Teams</legend>
          {teams.map((t) => <label key={t.id} className="mr-3 inline-flex items-center gap-1.5 text-sm"><input type="checkbox" checked={v.team_ids.includes(t.id)}
            onChange={() => setV({ ...v, team_ids: v.team_ids.includes(t.id) ? v.team_ids.filter((x) => x !== t.id) : [...v.team_ids, t.id] })} />{t.name}</label>)}
        </fieldset>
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
        <fieldset><legend className="mb-1 text-[13px] font-semibold text-body">Members</legend>
          {members.filter((m) => m.status === "active" && m.role !== "accounts").map((m) => <label key={m.id} className="mr-3 inline-flex items-center gap-1.5 text-sm"><input type="checkbox" checked={ids.includes(m.id)}
            onChange={() => setIds(ids.includes(m.id) ? ids.filter((x) => x !== m.id) : [...ids, m.id])} />{m.display_name}</label>)}
        </fieldset>
        {msg ? <p role="alert" className="text-sm text-danger">{msg}</p> : null}
      </div>
    </Dialog>
  );
}

