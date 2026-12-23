"use client";
import { ConfirmDelete } from "@/components/ui/confirm";
import { useCallback, useEffect, useState } from "react";
import { useMe } from "@/components/shell/me-context";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { Card } from "@/components/ui/misc";
import { invalidateDirectory } from "@/lib/directory";
import { supabaseBrowser } from "@/lib/supabase/client";
import { labelStyle } from "@/lib/utils";
import type { Label } from "@/lib/types";

const GROUPS = [
  { key: "temperature", name: "Temperature", rule: "How close the customer is to booking. The system sets one per chat." },
  { key: "source", name: "Source", rule: "Where the customer came from. Set by the system." },
  { key: "attention", name: "Attention", rule: "What staff should know first. The bot suggests, staff confirm." },
  { key: "custom", name: "Custom", rule: "Anything else you want to tag." },
] as const;

export function LabelSettings() {
  const me = useMe();
  const sb = supabaseBrowser();
  const [labels, setLabels] = useState<(Label & { description: string | null; last_used_at: string | null; created_at: string })[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [edit, setEdit] = useState<{ id?: string; group: string; name: string; colour: string; description: string } | null>(null);
  const [msg, setMsg] = useState("");
  const [now, setNow] = useState(0);

  const load = useCallback(async () => {
    const { data } = await sb.from("labels").select("*").order("name");
    setLabels((data ?? []) as never);
    const { data: cl } = await sb.from("conversation_labels").select("label_id, conversation:conversations!inner(status)").neq("conversation.status", "closed");
    const c: Record<string, number> = {};
    for (const r of cl ?? []) c[r.label_id] = (c[r.label_id] ?? 0) + 1;
    setCounts(c);
    setNow(Date.now());
    invalidateDirectory();
  }, [sb]);
  useEffect(() => { load(); }, [load]);

  async function save() {
    if (!edit) return;
    const row = { company_id: me.company_id, group: edit.group, name: edit.name.trim(), colour: edit.colour, description: edit.description || null, single_per_chat: edit.group === "temperature" };
    const { error } = edit.id ? await sb.from("labels").update(row).eq("id", edit.id) : await sb.from("labels").insert(row);
    if (error) return setMsg(error.code === "23505" ? "That label already exists in this group." : error.message);
    setEdit(null);
    load();
  }
  const [del, setDel] = useState<{ id: string; name: string } | null>(null);
  async function remove(id: string) {
    await sb.from("labels").delete().eq("id", id);
    setDel(null);
    load();
  }

  const stale = labels.filter((l) => now > 0 && l.group === "custom" && now - Date.parse(l.last_used_at ?? l.created_at) > 60 * 86400000);
  return (
    <div className="flex flex-col gap-5">
      {stale.map((l) => (
        <div key={l.id} role="note" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warn-line bg-warn-soft px-4 py-3 text-sm text-warn-ink">
          <span>Label &ldquo;{l.name}&rdquo; unused for 60 days. The night job suggests removing it.</span>
          <Button size="sm" variant="secondary" onClick={() => setDel({ id: l.id, name: l.name })}>Remove label</Button>
        </div>
      ))}
      {GROUPS.map((g) => {
        const list = labels.filter((l) => l.group === g.key);
        return (
          <Card key={g.key} className="p-4 md:p-6">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0"><h2 className="text-[15px] font-bold">{g.name}</h2><p className="text-[13px] text-muted">{g.rule}</p></div>
              <Button size="sm" variant="secondary" onClick={() => setEdit({ group: g.key, name: "", colour: "#475467", description: "" })}>Add</Button>
            </div>
            {list.length ? <ul className="mt-4 flex flex-wrap gap-2">{list.map((l) => (
              <li key={l.id}><button type="button" title={l.description ?? undefined} aria-label={`Edit ${l.name}, on ${counts[l.id] ?? 0} open chats`} onClick={() => setEdit({ id: l.id, group: l.group, name: l.name, colour: l.colour, description: l.description ?? "" })}
                className="inline-flex h-10 items-center gap-2 rounded-full pl-4 pr-3.5 text-sm font-semibold hover:brightness-95" style={labelStyle(l.colour)}>{l.name}<span className="rounded-full bg-white/70 px-2 py-0.5 text-xs tabular-nums">{counts[l.id] ?? 0}</span></button></li>
            ))}</ul> : <p className="mt-4 text-sm text-muted">None yet.</p>}
          </Card>
        );
      })}
      <p className="px-1 text-[13px] text-muted">The number is how many open chats carry the label. Stage, chat status, owner, team and &ldquo;Needs staff&rdquo; are set by the system, so they are not labels.</p>
      {del ? (
        <ConfirmDelete title={`Delete the label "${del.name}"?`} action="Delete label" onCancel={() => setDel(null)} onConfirm={() => remove(del.id)}>
          <p>It is removed from {counts[del.id] ? `the ${counts[del.id]} ${counts[del.id] === 1 ? "chat" : "chats"} that carry it` : "every chat that carries it"}. This cannot be undone.</p>
        </ConfirmDelete>
      ) : null}
      {edit ? (
        <Dialog open onClose={() => setEdit(null)} title={edit.id ? "Edit label" : "New label"} footer={<>{edit.id && edit.group === "custom" ? <Button variant="ghost" className="mr-auto text-danger" onClick={() => { setDel({ id: edit.id!, name: edit.name }); setEdit(null); }}>Delete</Button> : null}<Button onClick={save} disabled={!edit.name.trim()}>Save</Button></>}>
          <div className="flex flex-col gap-3">
            <Field label="Name" htmlFor="lb-name"><Input id="lb-name" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label="How it's set" htmlFor="lb-desc"><Input id="lb-desc" value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></Field>
            <Field label="Colour" htmlFor="lb-col"><Input id="lb-col" type="color" className="h-10 w-20 p-1" value={edit.colour} onChange={(e) => setEdit({ ...edit, colour: e.target.value })} /></Field>
            {msg ? <p role="alert" className="text-sm text-danger">{msg}</p> : null}
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
