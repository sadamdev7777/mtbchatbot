"use client";
import { useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { NOT_CUSTOMER, type Conversation } from "@/lib/types";
import { supabaseBrowser } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

/** Says who this person is when they are not a customer. The bot then leaves the chat alone. */
export function NotCustomerDialog({ conv, onClose }: { conv: Conversation; onClose: () => void }) {
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function choose(type: string | null) {
    setBusy(true);
    const { error } = await supabaseBrowser().rpc("rpc_set_not_customer", { p_conv: conv.id, p_type: type });
    setBusy(false);
    if (error) setErr(error.message); else onClose();
  }
  const item = "flex min-h-14 w-full flex-col justify-center rounded-lg border px-4 py-2 text-left disabled:opacity-60";
  return (
    <Dialog open onClose={onClose} title="Who is this?">
      <div className="flex flex-col gap-2">
        <button type="button" disabled={busy} aria-pressed={!conv.not_customer} onClick={() => choose(null)} className={cn(item, !conv.not_customer ? "border-brand bg-brand-soft" : "border-input bg-white hover:bg-panel")}>
          <span className="font-semibold">Customer</span><span className="text-[13px] text-muted">The bot answers and follows up as usual</span>
        </button>
        {NOT_CUSTOMER.map((t) => (
          <button key={t.key} type="button" disabled={busy} aria-pressed={conv.not_customer === t.key} onClick={() => choose(t.key)} className={cn(item, conv.not_customer === t.key ? "border-brand bg-brand-soft" : "border-input bg-white hover:bg-panel")}>
            <span className="font-semibold">{t.label}</span><span className="text-[13px] text-muted">{t.hint}</span>
          </button>
        ))}
        <p className="text-[13px] text-muted">For the last three, the bot stops answering and following up, and the chat moves to the Not customers tab. It no longer counts on the dashboard.</p>
        {err ? <p role="alert" className="text-sm text-danger">{err}</p> : null}
      </div>
    </Dialog>
  );
}
