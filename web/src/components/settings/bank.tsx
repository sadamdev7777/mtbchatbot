"use client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, Skeleton } from "@/components/ui/misc";
import { supabaseBrowser } from "@/lib/supabase/client";

interface Bank { bank: string; name: string; number: string }
const EMPTY: Bank = { bank: "", name: "", number: "" };
const FIELDS: { key: keyof Bank; label: string; hint: string }[] = [
  { key: "bank", label: "Bank", hint: "Maybank" }, { key: "name", label: "Account name", hint: "As the bank shows it" }, { key: "number", label: "Account number", hint: "Numbers only, spaces are fine" },
];

export function BankSettings() {
  const sb = supabaseBrowser();
  const [saved, setSaved] = useState<Bank | null>(null);
  const [form, setForm] = useState<Bank>(EMPTY);
  const [state, setState] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    sb.from("companies").select("settings").limit(1).maybeSingle().then(({ data }) => {
      const b = { ...EMPTY, ...(data?.settings?.bank_account ?? {}) } as Bank;
      setSaved(b); setForm(b);
    });
  }, [sb]);
  if (!saved) return <Skeleton rows={4} />;
  const empty = !form.bank.trim() && !form.name.trim() && !form.number.trim();
  const complete = !!form.bank.trim() && !!form.name.trim() && /^\d{7,20}$/.test(form.number.replace(/\D/g, ""));
  const changed = FIELDS.some((f) => form[f.key] !== saved[f.key]);
  async function save() {
    setBusy(true); setState(null);
    const { error } = await sb.rpc("rpc_set_bank_account", { p_bank: form.bank, p_name: form.name, p_number: form.number });
    setBusy(false);
    if (error) return setState({ text: "Not saved. Check the details and try again.", bad: true });
    setSaved(form);
    setState({ text: empty ? "Removed. The bot asks staff to send the payment details." : "Saved. The bot gives this account from now on." });
  }
  return (
    <div className="flex max-w-xl flex-col gap-4">
      <p className="text-sm text-body">The bot sends this account with the invoice after a customer fills in the booking form. Only the owner can change it, and every change is in the activity log.</p>
      <Card className="flex flex-col gap-4 p-4 md:p-6">
        {FIELDS.map((f) => (
          <label key={f.key} className="flex flex-col gap-1.5 text-sm font-semibold">
            {f.label}
            <Input value={form[f.key]} placeholder={f.hint} autoComplete="off" inputMode={f.key === "number" ? "numeric" : undefined} onChange={(e) => { setState(null); setForm({ ...form, [f.key]: e.target.value }); }} />
          </label>
        ))}
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={save} disabled={busy || !changed || !(complete || empty)}>{busy ? "Saving" : "Save account"}</Button>
          {state ? <p role="status" className={state.bad ? "text-sm font-semibold text-danger" : "text-sm font-semibold text-success"}>{state.text}</p>
            : !saved.number ? <p className="text-sm text-muted">Not set: the bot asks staff to send the payment details.</p> : null}
        </div>
      </Card>
      {complete ? (
        <div>
          <h2 className="px-1 text-sm font-semibold text-muted">What the customer sees</h2>
          <p className="mt-2 w-fit whitespace-pre-line rounded-2xl bg-success/10 px-4 py-3 text-[15px]">{`${form.bank.trim()}\n${form.name.trim()}\n${form.number.trim()}`}</p>
        </div>
      ) : null}
    </div>
  );
}
