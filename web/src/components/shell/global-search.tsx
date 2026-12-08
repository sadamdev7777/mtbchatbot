"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { formatPhone } from "@/lib/types";
import { cn } from "@/lib/utils";

interface Hit { id: string; name: string | null; wa_id: string }

/** Find any customer by name or number from wherever you are; a result opens their profile (chats, files, bookings). */
export function GlobalSearch({ dark = false }: { dark?: boolean }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const seq = useRef(0);
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setHits(null); return; }
    const mine = ++seq.current;
    const t = setTimeout(async () => {
      const digits = term.replace(/\D/g, "");
      const safe = term.replace(/[%,()]/g, " ");
      let query = supabaseBrowser().from("contacts").select("id, name, wa_id").limit(8);
      query = digits.length >= 3 ? query.or(`name.ilike.%${safe}%,wa_id.ilike.%${digits.replace(/^0/, "")}%`) : query.ilike("name", `%${safe}%`);
      const { data } = await query;
      if (mine === seq.current) setHits((data ?? []) as Hit[]);
    }, 220);
    return () => clearTimeout(t);
  }, [q]);
  const close = () => { setQ(""); setHits(null); };
  return (
    <div className="relative">
      <input type="search" aria-label="Find a customer" placeholder="Find a customer" value={q} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape") close(); }}
        className={cn("h-10 w-full rounded-lg border px-3 text-sm outline-none", dark ? "border-transparent bg-sidebar-card text-white placeholder:text-sidebar-muted focus:border-whatsapp" : "border-input bg-white text-ink focus:border-brand")} />
      {hits ? (
        <>
          <button type="button" aria-label="Close search" className="fixed inset-0 z-30 cursor-default" onClick={close} />
          <ul className="absolute inset-x-0 top-11 z-40 max-h-80 overflow-y-auto rounded-xl border border-line bg-white py-1 text-ink shadow-xl">
            {hits.length === 0 ? <li className="px-3 py-3 text-sm text-muted">No customer matches &ldquo;{q.trim()}&rdquo;.</li> : null}
            {hits.map((h) => (
              <li key={h.id}>
                <Link href={`/contacts/${h.id}`} onClick={close} className="block px-3 py-2 text-ink no-underline hover:bg-panel hover:text-ink">
                  <span className="block truncate text-sm font-semibold">{h.name ?? formatPhone(h.wa_id)}</span>
                  <span className="block text-xs text-muted">{formatPhone(h.wa_id)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}
