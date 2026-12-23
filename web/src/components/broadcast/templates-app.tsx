"use client";
import { ConfirmDelete } from "@/components/ui/confirm";
import { useCallback, useEffect, useState } from "react";
import { useMe } from "@/components/shell/me-context";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Badge, Card, CardHeader } from "@/components/ui/misc";
import { callFunction } from "@/lib/functions";
import { isAdmin } from "@/lib/roles";
import { supabaseBrowser } from "@/lib/supabase/client";
import { buildTemplateComponents, validTemplateName } from "@/lib/template-builder";
import { templateBody, type Template } from "@/lib/types";
import { fmtDate, fmtTime } from "@/lib/utils";

const STATUS_TONE: Record<string, "success" | "warn" | "danger" | "neutral" | "info"> = {
  APPROVED: "success", PENDING: "warn", REJECTED: "danger", DRAFT: "neutral", SUGGESTED: "info", PAUSED: "warn", DISABLED: "danger",
};

export function TemplatesApp() {
  const me = useMe();
  const admin = isAdmin(me.role);
  const sb = supabaseBrowser();
  const [list, setList] = useState<Template[]>([]);
  const [msg, setMsg] = useState("");
  const [form, setForm] = useState({ name: "", category: "MARKETING", language: "ms", body: "", buttons: [""], examples: {} as Record<string, string> });
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    const { data } = await sb.from("templates").select("*").order("name");
    setList((data ?? []) as Template[]);
  }, [sb]);
  useEffect(() => { load(); }, [load]);

  async function sync() {
    setMsg("Syncing with Meta…");
    try { await callFunction("templates-sync", {}); setMsg("Synced."); } catch (e) { setMsg((e as Error).message); }
    load();
  }
  async function submit(t: Template) {
    setMsg("");
    try { await callFunction("templates-sync", { action: "submit", template_id: t.id }); setMsg(`${t.name} was sent to Meta for review. Meta usually answers within a few hours; press "Check status now" to refresh.`); } catch (e) { setMsg((e as Error).message); }
    load();
  }
  const [del, setDel] = useState<Template | null>(null);
  async function remove(t: Template) {
    setDel(null);
    const { error } = await sb.from("templates").delete().eq("id", t.id);
    setMsg(error ? (error.message.startsWith("template_in_use") ? `Can't delete: ${t.name} is used by ${t.used_by.join(", ")}.` : error.message) : `${t.name} deleted.`);
    load();
  }
  async function create(e: React.FormEvent, thenSubmit = false) {
    e.preventDefault();
    if (!validTemplateName(form.name)) return setMsg("Name must be lowercase letters, numbers and underscores.");
    if (!form.body.trim()) return setMsg("Write the message body.");
    const { components } = buildTemplateComponents(form.body, form.buttons, form.examples);
    if (/^\s*\[[^\]]+\]/.test(form.body) || /\[[^\]]+\]\s*$/.test(form.body)) return setMsg("Meta rejects a message that starts or ends with a variable. Put a word before the first [variable] and after the last one.");
    const { data: row, error } = await sb.from("templates").insert({
      company_id: me.company_id, name: form.name, category: form.category, language: form.language, components,
      status: admin ? "DRAFT" : "SUGGESTED",
    }).select("*").single();
    if (!error && thenSubmit && admin && row) {
      setForm({ name: "", category: "MARKETING", language: "ms", body: "", buttons: [""], examples: {} });
      setOpen(false);
      return submit(row as Template);
    }
    setMsg(error ? (error.code === "23505" ? "A template with this name and language exists." : error.message) : admin ? "Draft saved. Submit it to Meta when ready." : "Suggestion sent to the admins.");
    if (!error) setForm({ name: "", category: "MARKETING", language: "ms", body: "", buttons: [""], examples: {} });
    load();
  }

  const vars = buildTemplateComponents(form.body, [], {}).variables;
  const lastSync = list.map((t) => t.last_synced_at).filter(Boolean).sort().pop();

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">The only way to message after the 24-hour window. Status synced from Meta every 15 minutes{lastSync ? ` · last sync ${fmtDate(lastSync)} ${fmtTime(lastSync)}` : ""}.</p>
        <div className="flex gap-2">
          {admin ? <Button variant="secondary" onClick={sync}>Check status now</Button> : null}
          <Button onClick={() => { setOpen(true); setTimeout(() => document.getElementById("t1")?.focus(), 50); }}>{admin ? "New template" : "Suggest a template"}</Button>
        </div>
      </div>
      <ol className="grid gap-2 rounded-xl border border-line bg-white p-4 text-sm text-body sm:grid-cols-3">
        <li><strong className="text-ink">1. Write</strong><span className="block text-muted">Press New template and write the message.</span></li>
        <li><strong className="text-ink">2. Submit</strong><span className="block text-muted">&ldquo;Save and submit to Meta&rdquo; sends it for review. Status shows PENDING.</span></li>
        <li><strong className="text-ink">3. Use</strong><span className="block text-muted">When the status is APPROVED it appears under Template in every chat.</span></li>
      </ol>
      {msg ? <p role="status" className="rounded-lg bg-panel px-3 py-2 text-sm">{msg}</p> : null}
      <Card className="relative overflow-x-auto">
        <table className="stack-sm w-full text-left text-sm md:min-w-[800px]">
          <thead className="border-b border-line bg-panel text-xs font-semibold text-muted">
            <tr><th className="px-4 py-3">Name</th><th className="px-3 py-3">Category</th><th className="px-3 py-3">Status</th><th className="px-3 py-3">Used by</th><th className="px-3 py-3">Text</th><th className="px-3 py-3"><span className="sr-only">Actions</span></th></tr>
          </thead>
          <tbody>
            {list.map((t) => (
              <tr key={t.id} className="border-b border-line align-top last:border-0">
                <td className="px-4 py-3 font-semibold">{t.name}<span className="ml-1 text-xs font-normal text-muted">{t.language}</span></td>
                <td className="px-3 py-3">{t.category}</td>
                <td className="px-3 py-3"><Badge tone={STATUS_TONE[t.status] ?? "neutral"}>{t.status}</Badge>
                  {t.rejection_reason ? <p className="mt-1 text-xs text-danger">{t.rejection_reason}</p> : null}</td>
                <td className="px-3 py-3 text-xs text-muted">{t.used_by.length ? t.used_by.join(", ") : "–"}</td>
                <td className="max-w-md px-3 py-3 text-xs text-body">{templateBody(t)}</td>
                <td className="px-3 py-3">
                  {admin ? (
                    <div className="flex gap-1">
                      {["DRAFT", "REJECTED", "SUGGESTED"].includes(t.status) ? <Button size="sm" onClick={() => submit(t)}>Submit to Meta</Button> : null}
                      <Button size="sm" variant="ghost" onClick={() => setDel(t)} disabled={t.used_by.length > 0} title={t.used_by.length ? "In use" : undefined}>Delete</Button>
                    </div>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      {open ? (
      <Card>
        <CardHeader title={admin ? "New template" : "Suggest a template"} description="Write [nama], [destinasi] etc. They become variables 1, 2… when sent to Meta." />
        <form onSubmit={create} className="grid gap-4 p-5 md:grid-cols-2">
          <div className="flex flex-col gap-3">
            <Field label="Name (lowercase, underscores)" htmlFor="t1"><Input id="t1" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value.toLowerCase() })} placeholder="susulan_selepas_harga_v1" /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Category" htmlFor="t2"><Select id="t2" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}><option>MARKETING</option><option>UTILITY</option></Select></Field>
              <Field label="Language" htmlFor="t3"><Select id="t3" value={form.language} onChange={(e) => setForm({ ...form, language: e.target.value })}><option value="ms">Malay (ms)</option><option value="en">English (en)</option></Select></Field>
            </div>
            <Field label="Message" htmlFor="t4"><Textarea id="t4" rows={5} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} placeholder="Salam [nama], ada tarikh baharu untuk pakej [destinasi] yang cik tanya. Nak saya kongsikan?" /></Field>
            {vars.map((v) => (
              <Field key={v} label={`Example for [${v}] (Meta needs one)`} htmlFor={`ex-${v}`}>
                <Input id={`ex-${v}`} value={form.examples[v] ?? ""} onChange={(e) => setForm({ ...form, examples: { ...form.examples, [v]: e.target.value } })} />
              </Field>
            ))}
          </div>
          <div className="flex flex-col gap-3">
            <p className="text-[13px] font-semibold text-body">Buttons (quick replies)</p>
            {form.buttons.map((b, i) => (
              <Input key={i} aria-label={`Button ${i + 1}`} value={b} maxLength={25} onChange={(e) => setForm({ ...form, buttons: form.buttons.map((x, j) => (j === i ? e.target.value : x)) })} placeholder="Ya, hantar link" />
            ))}
            <div><Button size="sm" variant="secondary" onClick={() => setForm({ ...form, buttons: [...form.buttons, ""] })} disabled={form.buttons.length >= 10}>+ Button</Button></div>
            <p className="text-xs text-muted">Marketing templates should include a &ldquo;Jangan hantar lagi&rdquo; button so customers can opt out.</p>
            <div className="rounded-lg bg-chat-bg p-3"><p className="whitespace-pre-wrap rounded-lg bg-bubble-out p-3 text-sm">{form.body || "Preview"}</p></div>
            <div className="flex flex-wrap gap-2">
              {admin ? <Button type="button" onClick={(e) => create(e as unknown as React.FormEvent, true)}>Save and submit to Meta</Button> : null}
              <Button type="submit" variant={admin ? "secondary" : "primary"}>{admin ? "Save as draft" : "Send suggestion"}</Button>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            </div>
          </div>
        </form>
      </Card>
      ) : null}
      {del ? (
        <ConfirmDelete title={`Delete the template "${del.name}"?`} action="Delete template" onCancel={() => setDel(null)} onConfirm={() => remove(del)}>
          <p>It can no longer be sent from MTB Inbox. If Meta has already approved it, it stays in your Meta account until removed there.</p>
        </ConfirmDelete>
      ) : null}
    </div>
  );
}
