"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { callFunction } from "@/lib/functions";
import { dayLabel, shortPackage } from "@/lib/trip";

export const CRM_STATUS: Record<string, string> = {
  lock_seat: "Seat locked", unpaid_deposit: "Deposit not paid", paid_deposit: "Deposit paid", full_payment: "Fully paid", cancelled: "Cancelled", refunded: "Refunded",
};
interface Found { code: string; status: string; customer: string | null; package: string | null; pax: number | null; departure_date: string | null }

/** For a booking made under another phone number: type its code, check it is the right one, then link it to this chat. */
export function LinkBookingDialog({ conversationId, name, onClose, onLinked }: { conversationId: string; name: string; onClose: () => void; onLinked?: () => void }) {
  const [code, setCode] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function ask(confirm: boolean) {
    setBusy(true); setErr("");
    try {
      const r = await callFunction<{ booking: Found }>("tb-webhook", { action: "crm_booking", conversation_id: conversationId, code: confirm ? found!.code : code, confirm });
      if (confirm) { onLinked?.(); onClose(); } else setFound(r.booking);
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }
  return (
    <Dialog open onClose={onClose} title={`Link a booking to ${name}`}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (!busy) ask(!!found); }}>
        <label className="text-[13px] font-semibold" htmlFor="crm-code">Booking code in TravelCRM
          <Input id="crm-code" data-autofocus value={code} onChange={(e) => { setCode(e.target.value.toUpperCase()); setFound(null); setErr(""); }} placeholder="ABCDEFGH" autoComplete="off" className="mt-1 uppercase" />
        </label>
        {found ? (
          <div className="rounded-xl bg-canvas p-4 text-sm">
            <p className="font-bold">{found.customer ?? "No name"}</p>
            <p>{shortPackage(found.package) || "Trip not set"}{found.departure_date ? `, ${dayLabel(found.departure_date)}` : ""}{found.pax ? `, ${found.pax} pax` : ""}</p>
            <p className="mt-1 font-semibold text-brand-darker">{CRM_STATUS[found.status] ?? found.status}</p>
          </div>
        ) : <p className="text-[13px] text-muted">Use this when the customer booked with another phone number. Payments then follow TravelCRM.</p>}
        {err ? <p role="alert" className="text-sm text-danger">{err}</p> : null}
        <div className="flex gap-2">
          <Button type="submit" disabled={busy || !code.trim()}>{busy ? "Checking…" : found ? "Yes, link it" : "Find booking"}</Button>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  );
}
