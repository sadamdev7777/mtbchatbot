"use client";
import { useEffect, useState } from "react";
import { formatPhone } from "@/lib/types";
import { cn } from "@/lib/utils";

/** A customer's number you can act on: call it, open it in WhatsApp, or copy it. */
export function PhoneLink({ waId, className, align = "left" }: { waId: string; className?: string; align?: "left" | "center" }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const digits = waId.replace(/\D/g, "");
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  const item = "flex min-h-10 w-full items-center gap-2.5 px-3.5 text-left text-sm font-medium text-ink no-underline hover:bg-panel hover:text-ink";
  return (
    <span className="relative inline-block">
      <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className={cn("font-semibold text-brand underline decoration-dotted underline-offset-2 hover:decoration-solid", className)}>{formatPhone(digits)}</button>
      {open ? (
        <>
          <button type="button" aria-label="Close menu" className="fixed inset-0 z-30 cursor-default" onClick={() => setOpen(false)} />
          <span role="menu" className={cn("absolute top-full z-40 mt-1 flex w-52 flex-col overflow-hidden rounded-xl border border-line bg-white py-1 shadow-xl", align === "center" ? "left-1/2 -translate-x-1/2" : "left-0")}>
            <a role="menuitem" href={`tel:+${digits}`} className={item} onClick={() => setOpen(false)}><span aria-hidden>📞</span>Call</a>
            <a role="menuitem" href={`https://wa.me/${digits}`} target="_blank" rel="noreferrer" className={item} onClick={() => setOpen(false)}><span aria-hidden>💬</span>Open in WhatsApp</a>
            <button type="button" role="menuitem" className={item}
              onClick={async () => { try { await navigator.clipboard.writeText(`+${digits}`); setCopied(true); setTimeout(() => { setCopied(false); setOpen(false); }, 900); } catch { setOpen(false); } }}>
              <span aria-hidden>📋</span>{copied ? "Copied" : "Copy number"}
            </button>
          </span>
        </>
      ) : null}
    </span>
  );
}
