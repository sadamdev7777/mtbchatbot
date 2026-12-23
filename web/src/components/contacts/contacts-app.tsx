"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useMe } from "@/components/shell/me-context";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { Avatar, Card, Empty, Skeleton } from "@/components/ui/misc";
import { download, mapContactsCsv, toCsv, type ImportedContact } from "@/lib/csv";
import { useDirectory } from "@/lib/directory";
import { isAdmin } from "@/lib/roles";
import { supabaseBrowser } from "@/lib/supabase/client";
import { tripInfo } from "@/lib/trip";
import { type Conversation, formatPhone, NOT_CUSTOMER, STAGES, stageLabel } from "@/lib/types";
import { ago, cn, fmtDate } from "@/lib/utils";

const PAGE = 25;

interface Row {
  id: string; wa_id: string; name: string | null; email: string | null; stage: string | null; destination: string | null;
  label_names: string[]; label_ids: string[]; owner_member_id: string | null; last_message_at: string | null; opt_in: boolean; opted_out_at: string | null; source: string | null; conversation_id: string | null;
}
interface Dup { keep_id: string; merge_id: string; name: string; email: string; keep_wa_id: string; merge_wa_id: string }

type Chat = Pick<Conversation, "id" | "key_details" | "holder_type" | "holder_member_id" | "needs_staff" | "not_customer">;
const FIELDS = "id, wa_id, name, email, stage, destination, label_names, label_ids, owner_member_id, last_message_at, opt_in, opted_out_at, source, conversation_id";
export const STAGE_TONE: Record<string, string> = {
  lead: "bg-chip text-body", booking: "bg-warn-soft text-warn-ink", deposit: "bg-brand-soft text-brand-darker", full_payment: "bg-success-soft text-success", trip_done: "bg-info-soft text-info", lost: "bg-chip text-muted",
};
const NO_FILTER = { q: "", stage: "", dest: "", label: "", owner: "" };

export function ContactsApp() {
  const me = useMe();
  const dir = useDirectory();
  const router = useRouter();
  const sb = supabaseBrowser();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [chats, setChats] = useState<Record<string, Chat>>({});
  const [now, setNow] = useState(0);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [f, setF] = useState(NO_FILTER);
  const [more, setMore] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [dups, setDups] = useState<Dup[]>([]);
  const [dialog, setDialog] = useState<"" | "import" | "add" | "merge" | "assign" | "label">("");
  // Every contact's stage and destination, for the counts on the stage buttons and the destination list.
  const [all, setAll] = useState<{ stage: string | null; destination: string | null }[]>([]);
  const canEdit = me.role !== "staff";
  const filter = (p: Partial<typeof NO_FILTER>) => { setPage(0); setF((x) => ({ ...x, ...p })); };

  const load = useCallback(async () => {
    let q = sb.from("contact_overview").select(FIELDS, { count: "exact" })
      .order("last_message_at", { ascending: false, nullsFirst: false }).range(page * PAGE, page * PAGE + PAGE - 1);
    const s = f.q.trim().replace(/[%,()]/g, " ").trim();
    if (s) {
      const digits = s.replace(/\D/g, "").replace(/^0/, "");
      q = q.or([`name.ilike.%${s}%`, `email.ilike.%${s}%`, `destination.ilike.%${s}%`, ...(digits.length >= 3 ? [`wa_id.ilike.%${digits}%`] : [])].join(","));
    }
    if (f.stage) q = q.eq("stage", f.stage);
    if (f.dest) q = q.eq("destination", f.dest);
    if (f.label) q = q.contains("label_ids", [f.label]);
    if (f.owner) q = q.eq("owner_member_id", f.owner);
    const { data, count } = await q;
    const list = (data ?? []) as Row[];
    const ids = list.map((r) => r.conversation_id).filter(Boolean);
    if (ids.length) {
      const { data: c } = await sb.from("conversations").select("id, key_details, holder_type, holder_member_id, needs_staff, not_customer").in("id", ids);
      setChats(Object.fromEntries(((c ?? []) as unknown as Chat[]).map((x) => [x.id, x])));
    }
    setRows(list);
    setTotal(count ?? 0);
    setNow(Date.now());
  }, [sb, f, page]);
  const loadAll = useCallback(async () => {
    const { data } = await sb.from("contact_overview").select("stage, destination").limit(1000);
    setAll((data ?? []) as { stage: string | null; destination: string | null }[]);
    const { data: d } = await sb.from("contact_duplicates").select("*").limit(50);
    setDups((d ?? []) as Dup[]);
  }, [sb]);

  useEffect(() => { const t = setTimeout(load, f.q ? 250 : 0); return () => clearTimeout(t); }, [load, f.q]);
  useEffect(() => { const t = setTimeout(loadAll, 0); return () => clearTimeout(t); }, [loadAll]);
  const refresh = () => { load(); loadAll(); };

  const pageRows = rows ?? [];
  const allOnPage = pageRows.length > 0 && pageRows.every((r) => sel.has(r.id));
  const destinations = [...new Set(all.map((x) => x.destination).filter((d): d is string => !!d))].sort();
  const extra = [f.dest, f.label, f.owner].filter(Boolean).length;
  const anyFilter = extra > 0 || !!f.q || !!f.stage;

  async function exportCsv(onlySelected: boolean) {
    let data: Row[] = onlySelected ? pageRows.filter((r) => sel.has(r.id)) : [];
    if (!onlySelected) {
      const { data: every } = await sb.from("contact_overview").select(FIELDS).limit(10000);
      data = (every ?? []) as Row[];
    }
    download(`contacts-${new Date().toISOString().slice(0, 10)}.csv`, toCsv([
      ["Name", "Phone", "Email", "Stage", "Destination", "Labels", "Owner", "Opt-in", "Opted out", "Last chat"],
      ...data.map((r) => [r.name, `+${r.wa_id}`, r.email, r.stage ? stageLabel(r.stage) : "", r.destination, r.label_names.join("; "),
        dir?.member(r.owner_member_id)?.display_name ?? "", r.opt_in ? "yes" : "no", r.opted_out_at ? "yes" : "no", r.last_message_at ? fmtDate(r.last_message_at) : ""]),
    ]));
  }

  if (!dir) return null;
  const who = (c: Chat | undefined) => !c ? "" : c.not_customer ? "" : c.holder_type === "staff" ? dir.member(c.holder_member_id)?.display_name ?? "Staff" : c.holder_type === "ai" ? "Bot" : "Nobody yet";

  return (
    <div className="mx-auto flex max-w-[1760px] flex-col gap-4 p-4 md:p-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Contacts</h1>
          <p className="mt-1 text-sm text-muted">{all.length >= 1000 ? "1,000+" : all.length.toLocaleString()} people who have chatted or were added</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {isAdmin(me.role) ? <Button variant="secondary" onClick={() => setDialog("import")}>Import CSV</Button> : null}
          <Button variant="secondary" onClick={() => exportCsv(false)}>Export</Button>
          {isAdmin(me.role) ? <Button onClick={() => setDialog("add")}>Add contact</Button> : null}
        </div>
      </header>

      <Card className="flex flex-col gap-3 p-3 md:p-4">
        <div className="flex flex-wrap gap-2">
          <label htmlFor="kq" className="sr-only">Search contacts</label>
          <Input id="kq" type="search" className="h-11 min-w-60 flex-1" placeholder="Search name, number, email or destination" value={f.q} onChange={(e) => filter({ q: e.target.value })} />
          <Button variant="secondary" size="lg" aria-expanded={more} onClick={() => setMore(!more)}>Filters{extra ? ` (${extra})` : ""}</Button>
        </div>
        <div role="group" aria-label="Stage" className="flex flex-wrap gap-1.5">
          {[{ key: "", label: "All" }, ...STAGES].map((s) => {
            const n = s.key ? all.filter((x) => x.stage === s.key).length : all.length;
            if (s.key && !n && f.stage !== s.key) return null;
            return (
              <button key={s.key} type="button" aria-pressed={f.stage === s.key} onClick={() => filter({ stage: s.key })}
                className={cn("inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold", f.stage === s.key ? "bg-brand text-white" : "bg-chip text-body hover:bg-line")}>
                {s.label}{all.length < 1000 ? <span className={cn("tabular-nums font-medium", f.stage === s.key ? "text-white/85" : "text-muted")}>{n}</span> : null}
              </button>
            );
          })}
        </div>
        {more ? (
          <div className="grid gap-2 border-t border-line pt-3 sm:grid-cols-3">
            <Select aria-label="Destination" value={f.dest} onChange={(e) => filter({ dest: e.target.value })}><option value="">Any destination</option>{destinations.map((d) => <option key={d}>{d}</option>)}</Select>
            <Select aria-label="Label" value={f.label} onChange={(e) => filter({ label: e.target.value })}><option value="">Any label</option>{dir.labels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select>
            <Select aria-label="Owner" value={f.owner} onChange={(e) => filter({ owner: e.target.value })}><option value="">Any owner</option>{dir.members.filter((m) => m.role !== "accounts").map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}</Select>
          </div>
        ) : null}
      </Card>

      {dups.length && canEdit ? (
        <div role="note" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-warn-soft px-4 py-3 text-sm text-warn-ink">
          <span><strong>{dups.length} contact pair{dups.length > 1 ? "s" : ""} may be the same person</strong> (same name and email, different numbers)</span>
          <Button size="sm" variant="secondary" onClick={() => setDialog("merge")}>Review and merge</Button>
        </div>
      ) : null}

      {sel.size ? (
        <div className="sticky top-3 z-10 flex flex-wrap items-center gap-2 rounded-xl bg-sidebar px-4 py-2.5 text-sm text-white shadow-lg">
          <strong className="mr-2">{sel.size} selected</strong>
          {canEdit ? <Button size="sm" variant="secondary" onClick={() => setDialog("assign")}>Assign to…</Button> : null}
          {canEdit ? <Button size="sm" variant="secondary" onClick={() => setDialog("label")}>Add label</Button> : null}
          {me.role !== "staff" ? <Button size="sm" variant="secondary" onClick={() => {
            sessionStorage.setItem("broadcast_contacts", JSON.stringify([...sel]));
            router.push("/broadcast?new=1&from=contacts");
          }}>Send a broadcast</Button> : null}
          <Button size="sm" variant="secondary" onClick={() => exportCsv(true)}>Export</Button>
          <button type="button" className="ml-auto h-8 px-2 text-[13px] font-semibold underline underline-offset-2" onClick={() => setSel(new Set())}>Clear</button>
        </div>
      ) : null}

      <Card className="relative overflow-x-auto">
        {rows === null ? <Skeleton rows={8} className="p-5" /> : pageRows.length === 0 ? (
          <Empty title={anyFilter ? "Nobody matches" : "No contacts yet"}>{anyFilter ? <button type="button" className="font-semibold text-brand-darker underline underline-offset-2" onClick={() => { setPage(0); setF(NO_FILTER); }}>Clear search and filters</button> : "People appear here when they message the WhatsApp number."}</Empty>
        ) : (
          <table className="stack-sm w-full text-left text-sm md:min-w-[780px]">
            <thead className="text-xs font-semibold text-muted">
              <tr className="border-b border-line">
                <th className="w-10 py-3 pl-5 pr-2"><input type="checkbox" className="h-4 w-4 accent-[#0E7C66]" aria-label="Select all on this page" checked={allOnPage}
                  onChange={() => { const s = new Set(sel); pageRows.forEach((r) => (allOnPage ? s.delete(r.id) : s.add(r.id))); setSel(s); }} /></th>
                <th className="px-3 py-3">Customer</th><th className="px-3 py-3">Trip</th><th className="px-3 py-3">Stage</th><th className="px-3 py-3">Handled by</th><th className="px-3 py-3">Last chat</th><th className="px-3 py-3"><span className="sr-only">Open</span></th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((r) => {
                const c = r.conversation_id ? chats[r.conversation_id] : undefined;
                const t = c ? tripInfo(c) : null;
                const name = r.name ?? formatPhone(r.wa_id);
                return (
                  <tr key={r.id} className={cn("border-b border-line last:border-0 hover:bg-panel", sel.has(r.id) && "bg-brand-tint")}>
                    <td className="py-3 pl-5 pr-2"><input type="checkbox" className="h-4 w-4 accent-[#0E7C66]" aria-label={`Select ${name}`} checked={sel.has(r.id)}
                      onChange={() => { const s = new Set(sel); if (s.has(r.id)) s.delete(r.id); else s.add(r.id); setSel(s); }} /></td>
                    <td className="px-3 py-3">
                      <Link href={`/contacts/${r.id}`} className="flex items-center gap-3 text-ink no-underline hover:text-ink">
                        <Avatar name={name} size={38} light />
                        <span className="min-w-0"><strong className="block max-w-56 truncate font-semibold">{name}</strong><span className="block text-[13px] text-muted">{formatPhone(r.wa_id)}</span></span>
                      </Link>
                    </td>
                    <td className="px-3 py-3">{c?.not_customer ? <span className="text-muted">{NOT_CUSTOMER.find((x) => x.key === c.not_customer)?.label}, not a customer</span> : t?.name ? <><span className="block max-w-56 truncate font-medium">{t.name}</span><span className="block text-[13px] text-muted">{[t.when, t.people ? `${t.people} pax` : ""].filter(Boolean).join(" · ") || "No date yet"}</span></> : <span className="text-muted">No trip yet</span>}</td>
                    <td className="px-3 py-3">{r.stage && !c?.not_customer ? <span className={cn("inline-block whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold", STAGE_TONE[r.stage])}>{stageLabel(r.stage)}</span> : null}
                      {r.opted_out_at ? <span className="ml-1 inline-block whitespace-nowrap rounded-full bg-danger-soft px-2.5 py-1 text-xs font-semibold text-danger">No broadcasts</span> : null}</td>
                    <td className="px-3 py-3">{c?.needs_staff ? <span className="font-semibold text-danger">Needs staff</span> : who(c)}</td>
                    <td className="whitespace-nowrap px-3 py-3 text-muted">{r.last_message_at ? ago(r.last_message_at, now) : "Never"}</td>
                    <td className="py-3 pl-3 pr-5 text-right">{r.conversation_id ? <Link href={`/inbox?c=${r.conversation_id}`} className="inline-flex h-9 items-center whitespace-nowrap rounded-lg bg-brand-soft px-3.5 text-[13px] font-semibold text-brand-darker no-underline hover:bg-brand-tint">Open chat</Link> : null}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>
      {total > PAGE ? (
        <div className="flex items-center justify-between text-sm text-muted">
          <span>{`${page * PAGE + 1}–${Math.min(total, (page + 1) * PAGE)} of ${total.toLocaleString()}`}</span>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
            <Button size="sm" variant="secondary" disabled={(page + 1) * PAGE >= total} onClick={() => setPage(page + 1)}>Next</Button>
          </div>
        </div>
      ) : null}

      <ImportDialog open={dialog === "import"} onClose={() => { setDialog(""); refresh(); }} />
      <AddDialog open={dialog === "add"} onClose={() => { setDialog(""); refresh(); }} />
      <MergeDialog open={dialog === "merge"} dups={dups} onClose={() => { setDialog(""); refresh(); }} />
      <BulkDialog open={dialog === "assign" || dialog === "label"} kind={dialog === "label" ? "label" : "assign"} ids={[...sel]}
        onClose={() => { setDialog(""); setSel(new Set()); refresh(); }} />
    </div>
  );
}

function ImportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const me = useMe();
  const [parsed, setParsed] = useState<{ contacts: ImportedContact[]; skipped: { row: number; reason: string }[] } | null>(null);
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);

  async function onFile(file: File) {
    setResult("");
    setParsed(mapContactsCsv(await file.text()));
  }
  async function run() {
    if (!parsed) return;
    setBusy(true);
    const sb = supabaseBrowser();
    let created = 0;
    for (let i = 0; i < parsed.contacts.length; i += 500) {
      const chunk = parsed.contacts.slice(i, i + 500).map((c) => ({
        company_id: me.company_id, wa_id: c.wa_id, name: c.name, email: c.email, state: c.state, opt_in: c.opt_in,
        opt_in_at: c.opt_in ? new Date().toISOString() : null, opt_in_source: c.opt_in ? "csv_import" : null, source: null,
        custom: c.labels.length ? { imported_labels: c.labels } : {},
      }));
      const { data, error } = await sb.from("contacts").upsert(chunk, { onConflict: "company_id,wa_id", ignoreDuplicates: true }).select("id");
      if (error) { setResult(`Error: ${error.message}`); setBusy(false); return; }
      created += data?.length ?? 0;
    }
    setResult(`Imported ${created} new contacts. ${parsed.contacts.length - created} already existed and were left unchanged. ${parsed.skipped.length} rows skipped.`);
    setBusy(false);
  }
  return (
    <Dialog open={open} onClose={() => { setParsed(null); setResult(""); onClose(); }} title="Import contacts from CSV"
      footer={<Button onClick={run} disabled={!parsed?.contacts.length || busy || !!result}>{busy ? "Importing…" : `Import ${parsed?.contacts.length ?? 0} contacts`}</Button>}>
      <div className="flex flex-col gap-3 text-sm">
        <p className="text-muted">Works with a SleekFlow export or any CSV with a phone column (name, email, state, labels and an opt-in column are optional). Contacts without an opt-in column are imported as <strong>not opted in</strong> and won&apos;t get broadcasts.</p>
        <input type="file" accept=".csv,text/csv" aria-label="CSV file" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
        {parsed ? (
          <div className="rounded-lg bg-panel p-3">
            <p><strong>{parsed.contacts.length}</strong> contacts ready · <strong>{parsed.contacts.filter((c) => c.opt_in).length}</strong> opted in · <strong>{parsed.skipped.length}</strong> rows skipped</p>
            {parsed.skipped.slice(0, 5).map((s) => <p key={s.row} className="text-xs text-muted">Row {s.row}: {s.reason}</p>)}
          </div>
        ) : null}
        {result ? <p role="status" className="rounded-lg bg-success-soft p-3 text-success">{result}</p> : null}
      </div>
    </Dialog>
  );
}

export function AddDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const me = useMe();
  const [v, setV] = useState({ name: "", phone: "", email: "", opt_in: false });
  const [error, setError] = useState("");
  async function save() {
    let wa = v.phone.replace(/\D/g, "");
    if (wa.startsWith("0")) wa = "6" + wa;
    if (!/^\d{8,15}$/.test(wa)) return setError("Enter a phone number with country code, e.g. 60123456789");
    const { error: e } = await supabaseBrowser().from("contacts").insert({
      company_id: me.company_id, wa_id: wa, name: v.name || null, email: v.email || null, opt_in: v.opt_in,
      opt_in_at: v.opt_in ? new Date().toISOString() : null, opt_in_source: v.opt_in ? "manual" : null,
    });
    if (e) return setError(e.code === "23505" ? "A contact with this number already exists." : e.message);
    setV({ name: "", phone: "", email: "", opt_in: false });
    onClose();
  }
  return (
    <Dialog open={open} onClose={onClose} title="Add contact" footer={<Button onClick={save}>Save contact</Button>}>
      <div className="flex flex-col gap-3">
        <Field label="Name" htmlFor="ac-name"><Input id="ac-name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
        <Field label="WhatsApp number" htmlFor="ac-phone"><Input id="ac-phone" placeholder="60123456789" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} /></Field>
        <Field label="Email" htmlFor="ac-email"><Input id="ac-email" type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.opt_in} onChange={(e) => setV({ ...v, opt_in: e.target.checked })} /> Customer agreed to receive promotions (opt-in)</label>
        {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      </div>
    </Dialog>
  );
}

function MergeDialog({ open, dups, onClose }: { open: boolean; dups: Dup[]; onClose: () => void }) {
  const [done, setDone] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  async function merge(d: Dup) {
    const { error: e } = await supabaseBrowser().rpc("rpc_merge_contacts", { p_keep: d.keep_id, p_merge: d.merge_id });
    if (e) return setError(e.message);
    setDone(new Set(done).add(d.merge_id));
  }
  return (
    <Dialog open={open} onClose={onClose} title="Review possible duplicates" wide>
      <ul className="flex flex-col gap-2">
        {dups.map((d) => (
          <li key={d.merge_id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line p-3 text-sm">
            <span><strong>{d.name}</strong> · {d.email}<br /><span className="text-muted">Keep {formatPhone(d.keep_wa_id)} · merge {formatPhone(d.merge_wa_id)} into it</span></span>
            {done.has(d.merge_id) ? <span className="font-semibold text-success">Merged</span> : <Button size="sm" onClick={() => merge(d)}>Merge</Button>}
          </li>
        ))}
      </ul>
      {error ? <p role="alert" className="mt-2 text-sm text-danger">{error}</p> : null}
    </Dialog>
  );
}

function BulkDialog({ open, kind, ids, onClose }: { open: boolean; kind: "assign" | "label"; ids: string[]; onClose: () => void }) {
  const dir = useDirectory();
  const [value, setValue] = useState("");
  const [msg, setMsg] = useState("");
  const options = useMemo(() => kind === "assign"
    ? (dir?.members ?? []).filter((m) => m.status === "active" && m.role !== "accounts").map((m) => ({ id: m.id, name: m.display_name }))
    : (dir?.labels ?? []).filter((l) => l.group !== "source").map((l) => ({ id: l.id, name: `${l.group} · ${l.name}` })), [dir, kind]);
  async function apply() {
    const sb = supabaseBrowser();
    const { data, error } = kind === "assign"
      ? await sb.rpc("rpc_bulk_set_owner", { p_contacts: ids, p_member: value })
      : await sb.rpc("rpc_bulk_label", { p_contacts: ids, p_label: value });
    setMsg(error ? error.message : kind === "assign" ? `Owner set on ${data} contacts.` : `Label added to ${data} chats.`);
  }
  return (
    <Dialog open={open} onClose={() => { setMsg(""); setValue(""); onClose(); }} title={kind === "assign" ? `Assign ${ids.length} contacts` : `Add label to ${ids.length} contacts`}
      footer={<Button onClick={apply} disabled={!value || !!msg}>Apply</Button>}>
      <Field label={kind === "assign" ? "Owner" : "Label"} htmlFor="bulk-v">
        <Select id="bulk-v" value={value} onChange={(e) => setValue(e.target.value)}>
          <option value="">Choose…</option>{options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </Select>
      </Field>
      {msg ? <p role="status" className="mt-3 text-sm">{msg}</p> : null}
    </Dialog>
  );
}
