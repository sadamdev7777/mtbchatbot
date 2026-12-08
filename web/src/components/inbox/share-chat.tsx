"use client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { fmtDate } from "@/lib/utils";

interface Share { id: string; created_at: string; expires_at: string; views: number; last_viewed_at: string | null; created_by: { display_name: string } | null }

/** Give someone outside MTB Inbox a read-only look at this chat: make a link, then copy it or send it on WhatsApp. */
export function ShareChatDialog({ conversationId, customer, onClose }: { conversationId: string; customer: string; onClose: () => void }) {
  const [days, setDays] = useState("7");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [copied, setCopied] = useState(false);
  const [phone, setPhone] = useState("");
  const [shares, setShares] = useState<Share[]>([]);

  const load = () => fetch(`/api/share?conversation_id=${conversationId}`).then((r) => r.json()).then((j) => setShares(j.shares ?? [])).catch(() => {});
  useEffect(() => { load(); }, [conversationId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function create() {
    setBusy(true); setMsg("");
    const r = await fetch("/api/share", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversation_id: conversationId, days: Number(days) }) });
    const j = await r.json();
    setBusy(false);
    if (!r.ok) return setMsg(j.error ?? "The link could not be made");
    setUrl(j.url);
    load();
  }
  async function revoke(id: string) {
    await fetch("/api/share", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }) });
    load();
  }
  const text = `Boleh tolong semak chat ${customer} ni? ${url}`;
  // A typed number opens that person's chat; left empty, WhatsApp asks who to send it to.
  const digits = phone.replace(/\D/g, "").replace(/^0/, "60");
  const wa = `https://wa.me/${digits.length >= 9 ? digits : ""}?text=${encodeURIComponent(text)}`;

  return (
    <Dialog open onClose={onClose} title="Share this chat">
      <div className="flex flex-col gap-4 text-sm">
        <p className="text-muted">Makes a link that shows this chat, read only, to someone who has no MTB Inbox account. Anyone who has the link can open it until it ends or you switch it off. Identity and card numbers are hidden; photos, files and staff notes are not included.</p>
        {!url ? (
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-[13px] font-semibold text-body">Link works for
              <Select value={days} onChange={(e) => setDays(e.target.value)} className="w-40"><option value="1">24 hours</option><option value="7">7 days</option><option value="30">30 days</option></Select>
            </label>
            <Button onClick={create} disabled={busy}>{busy ? "Making…" : "Make the link"}</Button>
          </div>
        ) : (
          <div className="flex flex-col gap-3 rounded-xl border border-line bg-panel p-3">
            <p className="text-[13px] font-semibold text-body">The link is ready. Copy it now: it is not shown again.</p>
            <div className="flex gap-2">
              <Input readOnly aria-label="Share link" value={url} onFocus={(e) => e.currentTarget.select()} className="min-w-0 flex-1 bg-white text-[13px]" />
              <Button variant="secondary" onClick={async () => { try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { setMsg("Copy the link from the box by hand."); } }}>{copied ? "Copied" : "Copy"}</Button>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex min-w-0 flex-1 flex-col gap-1 text-[13px] font-semibold text-body">Send on WhatsApp to (optional)
                <Input inputMode="tel" placeholder="0123456789, or leave empty to pick in WhatsApp" value={phone} onChange={(e) => setPhone(e.target.value)} className="bg-white" />
              </label>
              <a href={wa} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center justify-center rounded-lg bg-whatsapp px-4 text-sm font-semibold text-[#06281A] no-underline hover:opacity-90">Open WhatsApp</a>
            </div>
            <p className="text-xs text-muted">WhatsApp opens on this device with the message ready; you press send there.</p>
          </div>
        )}
        {msg ? <p role="alert" className="text-sm text-danger">{msg}</p> : null}
        {shares.length ? (
          <div className="flex flex-col gap-1.5 border-t border-line pt-3">
            <p className="text-xs font-semibold text-muted">Links that still work for this chat</p>
            <ul className="flex flex-col gap-1.5">
              {shares.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-3 text-[13px]">
                  <span className="min-w-0 text-body">Made {fmtDate(s.created_at)}{s.created_by?.display_name ? ` by ${s.created_by.display_name}` : ""} · ends {fmtDate(s.expires_at)} · opened {s.views} {s.views === 1 ? "time" : "times"}</span>
                  <Button size="sm" variant="ghost" className="shrink-0 text-danger" onClick={() => revoke(s.id)}>Switch off</Button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
