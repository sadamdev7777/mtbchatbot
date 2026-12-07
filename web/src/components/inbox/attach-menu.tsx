"use client";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { supabaseBrowser } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

export interface ItineraryFile { id: string; destination: string; file_name: string | null; file_path: string; applies_to: unknown }

const MIME: Record<string, string> = { pdf: "application/pdf", doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png" };

/** "6H4M_BEIJING_TEMBOK_BESAR_CHINA_MUSIM_BUNGA__2027-03-24.pdf" → "6H4M Beijing Tembok Besar China Musim Bunga". */
export function tourFromFile(name: string | null | undefined): string {
  const t = String(name ?? "").replace(/\.[a-z0-9]+$/i, "").replace(/_?\d{4}-\d{2}-\d{2}$/, "").replace(/_+/g, " ").trim();
  return t.split(" ").map((w) => /^\d+H\d+M$/i.test(w) ? w.toUpperCase() : w === w.toUpperCase() && w.length > 3 ? w.charAt(0) + w.slice(1).toLowerCase() : w).join(" ");
}

/** What staff read in the list, and the file name the customer receives. */
export function describeItinerary(f: ItineraryFile): { title: string; detail: string; filename: string; mime: string } {
  const ext = (f.file_path.split(".").pop() ?? "pdf").toLowerCase();
  const dates = Array.isArray(f.applies_to) ? (f.applies_to as string[]).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort() : [];
  const tour = tourFromFile(f.file_name);
  const title = f.destination || tour || "Itinerary";
  const day = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const detail = dates.length ? `${tour} · ${dates.length} ${dates.length === 1 ? "date" : "dates"}, ${day(dates[0])}${dates.length > 1 ? ` to ${day(dates[dates.length - 1])}` : ""}` : "All dates";
  const clean = (dates.length && tour ? tour : title).replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim();
  return { title, detail, filename: `${clean}.${ext}`, mime: MIME[ext] ?? "application/octet-stream" };
}

const Clip = ({ size }: { size: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" /></svg>
);

/** The paperclip: choose between an itinerary we already hold and any other file from the device. */
export function AttachMenu({ disabled, compact, onPickFile, onSendItinerary }: {
  disabled: boolean; compact?: boolean; onPickFile: () => void; onSendItinerary: (f: ItineraryFile) => Promise<string | null>;
}) {
  const [menu, setMenu] = useState(false);
  const [picker, setPicker] = useState(false);
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMenu(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu]);
  const item = "flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm font-medium text-ink hover:bg-panel";
  return (
    <div className="relative shrink-0">
      <button type="button" aria-label="Attach" aria-haspopup="menu" aria-expanded={menu} disabled={disabled} onClick={() => setMenu((m) => !m)}
        className={cn("flex items-center justify-center rounded-lg disabled:opacity-40", compact ? "h-11 w-9 text-body" : "h-10 w-10 border border-input bg-white")}>
        <Clip size={compact ? 22 : 18} />
      </button>
      {menu ? (
        <>
          <button type="button" aria-label="Close menu" className="fixed inset-0 z-30 cursor-default" onClick={() => setMenu(false)} />
          <div role="menu" className="absolute bottom-12 left-0 z-40 w-56 overflow-hidden rounded-xl border border-line bg-white shadow-xl">
            <button type="button" role="menuitem" className={item} onClick={() => { setMenu(false); setPicker(true); }}>
              <span aria-hidden>📄</span><span>Itinerary<span className="block text-xs font-normal text-muted">Pick a package and send its file</span></span>
            </button>
            <button type="button" role="menuitem" className={cn(item, "border-t border-line")} onClick={() => { setMenu(false); onPickFile(); }}>
              <span aria-hidden>📎</span><span>Photo or file<span className="block text-xs font-normal text-muted">From this device</span></span>
            </button>
          </div>
        </>
      ) : null}
      {picker ? <ItineraryPicker onClose={() => setPicker(false)} onSend={onSendItinerary} /> : null}
    </div>
  );
}

function ItineraryPicker({ onClose, onSend }: { onClose: () => void; onSend: (f: ItineraryFile) => Promise<string | null> }) {
  const [files, setFiles] = useState<ItineraryFile[] | null>(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    supabaseBrowser().rpc("rpc_itinerary_files").then(({ data, error: e }) => { if (e) setError(e.message); setFiles((data ?? []) as ItineraryFile[]); });
  }, []);
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return (files ?? []).map((f) => ({ f, d: describeItinerary(f) })).filter(({ d }) => { const hay = `${d.title} ${d.detail}`.toLowerCase(); return words.every((w) => hay.includes(w)); });
  }, [files, q]);
  async function send(f: ItineraryFile) {
    setBusy(f.id); setError("");
    const problem = await onSend(f);
    setBusy("");
    if (problem) setError(problem); else onClose();
  }
  return (
    <Dialog open onClose={onClose} title="Send an itinerary">
      <div className="flex flex-col gap-3">
        <Input autoFocus type="search" aria-label="Search itineraries" placeholder="Search a package, e.g. Guilin" value={q} onChange={(e) => setQ(e.target.value)} />
        {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
        {files === null ? <p className="py-6 text-center text-sm text-muted">Loading…</p> : null}
        {files && !shown.length ? <p className="py-6 text-center text-sm text-muted">{files.length ? `No itinerary matches "${q.trim()}".` : "No itinerary files yet. They are added on each AI agent's page."}</p> : null}
        <ul className="-mx-1 divide-y divide-line">
          {shown.map(({ f, d }) => (
            <li key={f.id} className="flex items-center gap-3 px-1 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-ink">{d.title}</p>
                <p className="truncate text-xs text-muted">{d.detail}</p>
              </div>
              <Button size="sm" disabled={!!busy} onClick={() => send(f)}>{busy === f.id ? "Sending…" : "Send"}</Button>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted">The file is sent to the customer as soon as you press Send. Anything typed in the reply box goes along as its caption.</p>
      </div>
    </Dialog>
  );
}
