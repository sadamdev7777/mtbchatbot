"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useMe } from "@/components/shell/me-context";
import { Button } from "@/components/ui/button";
import { CopyField } from "@/components/ui/copy-field";
import { Field, Input, Select } from "@/components/ui/input";
import { Badge, Card } from "@/components/ui/misc";
import { MetaConnect } from "@/components/settings/meta-connect";
import { FUNCTIONS_URL } from "@/lib/env";
import { callFunction } from "@/lib/functions";
import { INTEGRATIONS, type IntegrationDef } from "@/lib/integrations-catalog";
import { checkMetaFields, isDemoId } from "@/lib/integration-checks";
import { supabaseBrowser } from "@/lib/supabase/client";
import { fmtDate, fmtTime } from "@/lib/utils";

interface Row { key: string; status: "not_connected" | "connected" | "error"; config: Record<string, any>; secret_refs: Record<string, { last4: string; updated_at: string }>; last_test_at: string | null; last_test_result: { ok: boolean; message: string } | null }

export function IntegrationSettings() {
  const sb = supabaseBrowser();
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [verifyToken, setVerifyToken] = useState("");
  const load = useCallback(async () => {
    const { data } = await sb.from("integrations").select("key, status, config, secret_refs, last_test_at, last_test_result");
    setRows(Object.fromEntries((data ?? []).map((r) => [r.key, r as Row])));
    const { data: ch } = await sb.from("channels").select("webhook_verify_token").order("created_at").limit(1).maybeSingle();
    setVerifyToken(ch?.webhook_verify_token ?? "");
  }, [sb]);
  useEffect(() => { load(); }, [load]);

  const required = INTEGRATIONS.filter((i) => i.group !== "optional");
  const connected = required.filter((i) => rows[i.key]?.status === "connected").length;
  const is = (k: string, s: string) => (rows[k]?.status ?? "not_connected") === s;
  // What needs a hand first, then what works, then the extras nobody has to connect.
  const groups = [
    { name: "Not working", list: INTEGRATIONS.filter((i) => is(i.key, "error")) },
    { name: "Still to connect", list: required.filter((i) => is(i.key, "not_connected")) },
    { name: "Connected", list: INTEGRATIONS.filter((i) => is(i.key, "connected")) },
    { name: "Optional", list: INTEGRATIONS.filter((i) => i.group === "optional" && is(i.key, "not_connected")) },
  ];

  return (
    <div className="flex flex-col gap-6">
      <Card className="p-5 md:p-6">
        <p className="text-[17px] font-bold">{connected} of {required.length} main connections are working</p>
        <div className="mt-2 h-2 rounded-full bg-chip"><div className="h-2 rounded-full bg-brand" style={{ width: `${(connected / required.length) * 100}%` }} /></div>
        <p className="mt-2 text-xs text-muted">A feature turns on once its connection passes &ldquo;Test connection&rdquo;. Keys are stored safely and only their last 4 characters are shown again. Only the owner can change them.</p>
      </Card>
      {groups.map(({ name, list }) => list.length ? (
        <section key={name} className="flex flex-col gap-3">
          <h3 className="text-[15px] font-bold">{name} <span className="font-medium text-muted">{list.length}</span></h3>
          {list.map((def) => (
            <IntegrationCard key={def.key} def={def} row={rows[def.key]} verifyToken={verifyToken} onChange={load} />
          ))}
        </section>
      ) : null)}
    </div>
  );
}

const LOGO: Record<string, [string, string]> = {
  meta_whatsapp: ["Wa", "#128C4B"], claude: ["Cl", "#B5532F"], web_push: ["Pu", "#C11574"], smtp: ["@", "#475467"], travelboost: ["Tc", "#5B4BC4"], travelcrm_bookings: ["RM", "#0E7C66"],
  openai: ["Vn", "#1D2939"], bank_email: ["Bk", "#175CD3"], hrboost: ["Hr", "#B54708"], meta_ads: ["Ad", "#175CD3"], sleekflow: ["Sf", "#475467"],
};
function Logo({ k }: { k: string }) {
  const [t, c] = LOGO[k] ?? ["?", "#475467"];
  return <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-sm font-extrabold" style={{ background: `color-mix(in srgb, ${c} 13%, white)`, color: c }}>{t}</span>;
}

function IntegrationCard({ def, row, verifyToken, onChange }: { def: IntegrationDef; row?: Row; verifyToken: string; onChange: () => void }) {
  const me = useMe();
  const owner = me.role === "owner";
  const sb = supabaseBrowser();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    // A refresh must not wipe a password that is typed but not saved yet.
    setValues((v) => Object.fromEntries(def.fields.flatMap((f) => (f.secret ? (v[f.name] ? [[f.name, v[f.name]]] : []) : [[f.name, row?.config?.[f.name] ?? ""]]))));
  }, [row, def.fields]);

  const status = row?.status ?? "not_connected";
  const unsaved = def.fields.some((f) => (f.secret ? !!values[f.name] : String(values[f.name] ?? "") !== String(row?.config?.[f.name] ?? "")));
  async function save(): Promise<boolean> {
    const vals = { ...values };
    if (def.key === "meta_whatsapp") {
      for (const k of ["waba_id", "phone_number_id"]) if (isDemoId(vals[k])) vals[k] = "";
      const problems = checkMetaFields(vals);
      if (problems.length) { setMsg({ ok: false, text: problems.join(" ") }); return false; }
    }
    setBusy("save");
    setMsg(null);
    try {
      const config: Record<string, any> = { ...(row?.config ?? {}) };
      for (const f of def.fields.filter((x) => !x.secret)) {
        const v = vals[f.name] || (f.options ? f.options[0].value : vals[f.name]);
        config[f.name] = f.type === "number" && v !== "" ? Number(v) : v;
      }
      const { error } = await sb.rpc("set_integration_config", { p_key: def.key, p_config: config });
      if (error) throw new Error(error.message);
      for (const f of def.fields.filter((x) => x.secret)) {
        const v = vals[f.name];
        if (v) {
          const { error: e2 } = await sb.rpc("set_integration_secret", { p_key: def.key, p_field: f.name, p_value: v });
          if (e2) throw new Error(e2.message);
        }
      }
      setValues((v) => Object.fromEntries(Object.entries(v).filter(([k]) => !def.fields.find((f) => f.name === k)?.secret)));
      setMsg({ ok: true, text: "Saved. Run Test connection to switch the feature to automatic." });
      onChange();
      return true;
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message === "only_owner_can_change_secrets" ? "Only the owner can change secrets." : (e as Error).message });
      return false;
    } finally {
      setBusy("");
    }
  }
  async function test() {
    // The test runs with what is saved, so save what is on the screen first.
    if (owner && unsaved && !(await save())) return;
    setBusy("test");
    setMsg(null);
    try {
      const r = await callFunction<{ message: string }>("integration-test", { key: def.key });
      setMsg({ ok: true, text: r.message });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
    setBusy("");
    onChange();
  }
  const [confirmDereg, setConfirmDereg] = useState(false);
  async function deregister() {
    if (!confirmDereg) { setConfirmDereg(true); return; }
    setBusy("dereg"); setConfirmDereg(false);
    try {
      const r = await callFunction<{ message: string }>("integration-test", { action: "meta_deregister" });
      setMsg({ ok: true, text: `${r.message}. You can now delete or move the number in WhatsApp Manager.` });
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
    setBusy("");
    onChange();
  }
  async function generate() {
    setBusy("gen");
    try {
      await callFunction("integration-test", { action: "generate_vapid" });
      setMsg({ ok: true, text: "VAPID keys generated. Now run Test connection." });
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
    setBusy("");
    onChange();
  }

  const generated: { label: string; value: string }[] = [];
  if (def.key === "meta_whatsapp") generated.push({ label: "Webhook URL", value: `${FUNCTIONS_URL}/wa-webhook` }, { label: "Verify token", value: verifyToken });
  if (def.key === "travelboost") generated.push({ label: "Webhook URL", value: `${FUNCTIONS_URL}/tb-webhook?company=${me.company_id}` });
  if (def.key === "web_push" && row?.config?.public_key) generated.push({ label: "VAPID public key", value: row.config.public_key });

  return (
    <Card>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center gap-4 px-4 py-4 text-left hover:bg-panel md:px-5">
        <Logo k={def.key} />
        <span className="min-w-0 flex-1">
          <span className="block font-semibold text-ink">{def.name}</span>
          <span className="line-clamp-2 block text-[13px] text-muted">{status === "connected" ? def.with : def.without}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          <Badge tone={status === "connected" ? "success" : status === "error" ? "danger" : "neutral"}>{status === "connected" ? "Connected" : status === "error" ? "Not working" : "Connect"}</Badge>
        </span>
      </button>
      {open ? (
        <div className="grid gap-5 border-t border-line p-5 md:grid-cols-2">
          <div className="flex flex-col gap-3 text-sm">
            <p><span className="font-semibold">Without it:</span> {def.without}</p>
            <p><span className="font-semibold">Once connected:</span> {def.with}</p>
            {/* Embedded Signup needs Meta Tech Provider status; switch it on with NEXT_PUBLIC_EMBEDDED_SIGNUP=1 once MTB has it. */}
            {def.key === "meta_whatsapp" && owner && process.env.NEXT_PUBLIC_EMBEDDED_SIGNUP === "1" ? <MetaConnect onDone={onChange} /> : null}
            {def.fields.map((f) => (
              <Field key={f.name} label={f.label} htmlFor={`${def.key}-${f.name}`}
                hint={f.secret && row?.secret_refs?.[f.name] ? <>Saved ••••{row.secret_refs[f.name].last4}{row.secret_refs[f.name].updated_at ? ` on ${fmtDate(row.secret_refs[f.name].updated_at)} ${fmtTime(row.secret_refs[f.name].updated_at)}` : ""}. Type to replace.{f.hint ? ` ${f.hint}` : ""}</> : f.hint}>
                {f.options ? (
                  <Select id={`${def.key}-${f.name}`} value={values[f.name] || f.options[0].value} disabled={!owner}
                    onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}>
                    {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </Select>
                ) : (
                <Input id={`${def.key}-${f.name}`} type={f.secret ? "password" : f.type === "number" ? "number" : "text"} autoComplete={f.secret ? "new-password" : "off"}
                  placeholder={f.secret && row?.secret_refs?.[f.name] ? `••••${row.secret_refs[f.name].last4}` : f.placeholder}
                  value={values[f.name] ?? ""} disabled={!owner} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} />
                )}
              </Field>
            ))}
            {def.key === "sleekflow" ? <Link href="/contacts" className="font-semibold">Go to Contacts › Import CSV</Link> : null}
            {!owner ? <p className="text-xs text-muted">Only the owner can change integration settings.</p> : null}
            <div className="flex flex-wrap gap-2">
              {owner && def.fields.length ? <Button onClick={save} disabled={busy !== ""}>{busy === "save" ? "Saving…" : "Save"}</Button> : null}
              {def.key === "web_push" && owner ? <Button variant="secondary" onClick={generate} disabled={busy !== ""}>{row?.config?.public_key ? "Regenerate keys" : "Generate keys"}</Button> : null}
              {def.testable ? <Button variant="secondary" onClick={test} disabled={busy !== ""}>{busy === "test" ? "Testing…" : owner && unsaved ? "Save and test" : "Test connection"}</Button> : null}
              {def.key === "meta_whatsapp" && owner && row?.config?.phone_number_id ? (
                <Button variant={confirmDereg ? "danger" : "secondary"} onClick={deregister} disabled={busy !== ""} onBlur={() => setConfirmDereg(false)}>
                  {busy === "dereg" ? "Deregistering…" : confirmDereg ? "Click again to deregister" : "Deregister number"}
                </Button>
              ) : null}
            </div>
            {msg ? <p role="status" className={msg.ok ? "text-success" : "text-danger"}>{msg.text}</p>
              : row?.last_test_result ? <p className={row.last_test_result.ok ? "text-success" : "text-danger"}>Last test{row.last_test_at ? `, ${fmtDate(row.last_test_at)} ${fmtTime(row.last_test_at)}` : ""}: {row.last_test_result.message}</p> : null}
          </div>
          <div className="flex flex-col gap-3">
            {generated.map((g) => <CopyField key={g.label} label={g.label} value={g.value} />)}
            <div className="rounded-lg bg-panel p-4 text-sm">
              <p className="font-semibold">How to get the keys</p>
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-body">{def.howTo.map((h) => <li key={h}>{h}</li>)}</ol>
            </div>
          </div>
        </div>
      ) : null}
    </Card>
  );
}
