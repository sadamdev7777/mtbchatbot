"use client";
import { Skeleton } from "@/components/ui/misc";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { callFunction } from "@/lib/functions";
import { supabaseBrowser } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

export interface ItineraryFile { id: string; destination: string; file_name: string | null; file_path: string; applies_to: unknown; product_id?: string | null; country?: string | null }

const MIME: Record<string, string> = { pdf: "application/pdf", doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png" };

/** "6H4M_BEIJING_TEMBOK_BESAR_CHINA_MUSIM_BUNGA__2027-03-24.pdf" → "6H4M Beijing Tembok Besar China Musim Bunga". */
export function tourFromFile(name: string | null | undefined): string {
  const t = String(name ?? "").replace(/\.[a-z0-9]+$/i, "").replace(/_?\d{4}-\d{2}-\d{2}$/, "").replace(/_+/g, " ").trim();
  return t.split(" ").map((w) => /^\d+H\d+M$/i.test(w) ? w.toUpperCase() : w === w.toUpperCase() && w.length > 3 ? w.charAt(0) + w.slice(1).toLowerCase() : w).join(" ");
}

/** Country of a package, worked out from the places in its name, with the words staff type in Malay or English. */
const COUNTRIES: { name: string; words: string; places: RegExp }[] = [
  { name: "Japan", words: "japan jepun", places: /osaka|tokyo|kyoto|nara|fuji|hakone|hokkaido|japan|jepun/i },
  { name: "China", words: "china cina tiongkok", places: /beijing|harbin|mongolia|chengdu|sichuan|china|guangzhou|guilin|yangshuo|shanghai|shenzhen|xian|yunnan|kunming|lijiang|zhangjiajie/i },
  { name: "Korea", words: "korea korea selatan south korea", places: /jeju|seoul|korea|busan/i },
  { name: "Taiwan", words: "taiwan", places: /taiwan|taipei|alishan/i },
  { name: "Turkiye", words: "turkiye turki turkey", places: /turkiye|turki|turkey|istanbul|cappadocia/i },
  { name: "Vietnam", words: "vietnam", places: /da nang|hoi an|dalat|ho chi minh|hanoi|sapa|halong|ha long|phu quoc|vietnam/i },
  { name: "Indonesia", words: "indonesia", places: /bali|jakarta|bandung|labuan bajo|komodo|surabaya|bromo|indonesia|medan|lombok/i },
  { name: "India", words: "india", places: /kashmir|taj mahal|india/i },
  { name: "Kazakhstan", words: "kazakhstan asia tengah central asia", places: /kazakhstan|almaty/i },
  { name: "New Zealand", words: "new zealand nz", places: /new zealand/i },
  { name: "Russia", words: "russia rusia europe eropah", places: /russia|moscow/i },
  { name: "Europe", words: "europe eropah", places: /balkan|italy|switzerland|spain|portugal|europe|eropah|paris|london/i },
  { name: "Morocco", words: "morocco maghribi", places: /morocco/i },
  { name: "Malaysia", words: "malaysia sabah borneo", places: /kundasang|\bkk\b|kota kinabalu|semporna|mabul|sipadan|sabah/i },
];
const ALSO: [RegExp, string][] = [[/italy/i, "itali"], [/spain/i, "sepanyol"], [/switzerland/i, "swiss"], [/portugal/i, "portugis"]];
export function countryOf(destination: string, fileName?: string | null): { name: string; words: string } {
  const text = `${destination} ${fileName ?? ""}`.replace(/_/g, " ");
  const hits = COUNTRIES.filter((c) => c.places.test(text));
  const extra = ALSO.filter(([re]) => re.test(text)).map(([, w]) => w);
  return { name: hits[0]?.name ?? "", words: [...hits.map((c) => `${c.name} ${c.words}`), ...extra].join(" ").toLowerCase() };
}

/** Only itineraries for 2027 onward are offered: by the dates a file covers, or the year in its name when it covers every date. */
export function isCurrent(f: ItineraryFile, fromYear = 2027): boolean {
  const dates = Array.isArray(f.applies_to) ? (f.applies_to as string[]).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)) : [];
  if (dates.length) return dates.some((d) => Number(d.slice(0, 4)) >= fromYear);
  const years = [...String(f.file_name ?? "").matchAll(/20\d\d/g)].map((m) => Number(m[0]));
  return !years.length || years.some((y) => y >= fromYear);
}

/** What staff read in the list, and the file name the customer receives. */
export function describeItinerary(f: ItineraryFile): { title: string; detail: string; filename: string; mime: string; tour: string; dates: string[]; range: string } {
  const ext = (f.file_path.split(".").pop() ?? "pdf").toLowerCase();
  const dates = Array.isArray(f.applies_to) ? (f.applies_to as string[]).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort() : [];
  const tour = tourFromFile(f.file_name);
  const title = f.destination || tour || "Itinerary";
  const day = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const range = dates.length ? `${dates.length} ${dates.length === 1 ? "date" : "dates"}, ${day(dates[0])}${dates.length > 1 ? ` to ${day(dates[dates.length - 1])}` : ""}` : "All dates";
  const detail = dates.length ? `${tour} · ${range}` : range;
  const clean = (dates.length && tour ? tour : title).replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim();
  return { title, detail, filename: `${clean}.${ext}`, mime: MIME[ext] ?? "application/octet-stream", tour: dates.length ? tour : "", dates, range };
}

/** Dates grouped by month for reading at a glance: [["Mar 2027", ["24", "31"]], ["Apr 2027", ["7"]]]. */
export function datesByMonth(dates: string[]): [string, string[]][] {
  const out: [string, string[]][] = [];
  for (const d of [...dates].sort()) {
    const month = new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", { month: "short", year: "numeric" });
    const last = out[out.length - 1];
    if (last && last[0] === month) last[1].push(String(Number(d.slice(8)))); else out.push([month, [String(Number(d.slice(8)))]]);
  }
  return out;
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
  const [open, setOpen] = useState<string[]>([]);
  // The package's own tour name from TravelCRM ("5H4M Alishan Taipei"), for files that cover every date of a package.
  const [tours, setTours] = useState<Record<string, string[]>>({});
  useEffect(() => { callFunction<{ tours?: Record<string, string[]> }>("tb-webhook", { action: "packages" }).then((r) => setTours(r.tours ?? {})).catch(() => {}); }, []);
  useEffect(() => {
    supabaseBrowser().rpc("rpc_itinerary_files_v2").then(({ data, error: e }) => { if (e) setError(e.message); setFiles(((data ?? []) as ItineraryFile[]).filter((f) => isCurrent(f))); });
  }, []);
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return (files ?? []).map((f) => {
      const d = describeItinerary(f);
      const c = countryOf(f.destination, f.file_name);
      // One file for the whole package: name it after the package's tour in TravelCRM.
      const pkg = d.tour ? "" : (tours[f.product_id ?? ""] ?? []).map((t) => tourFromFile(t)).filter(Boolean).slice(0, 2).join(" / ");
      return { f, d, c: c.name ? c : { name: f.country && !/overseas|general/i.test(f.country) ? f.country : "", words: (f.country ?? "").toLowerCase() }, pkg };
    }).filter(({ d, c, pkg }) => { const hay = `${d.title} ${d.detail} ${pkg} ${c.words} ${datesByMonth(d.dates).map((m) => m[0]).join(" ")}`.toLowerCase(); return words.every((w) => hay.includes(w)); });
  }, [files, q, tours]);
  async function send(f: ItineraryFile) {
    setBusy(f.id); setError("");
    const problem = await onSend(f);
    setBusy("");
    if (problem) setError(problem); else onClose();
  }
  return (
    <Dialog open onClose={onClose} title="Send an itinerary">
      <div className="flex flex-col gap-3">
        <Input autoFocus type="search" aria-label="Search itineraries" placeholder="Search a package or country, e.g. Guilin, Jepun" value={q} onChange={(e) => setQ(e.target.value)} />
        {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
        {files === null ? <Skeleton rows={5} className="py-2" /> : null}
        {files && !shown.length ? <p className="py-6 text-center text-sm text-muted">{files.length ? `No itinerary matches "${q.trim()}".` : "No itinerary files yet. They are added on each AI agent's page."}</p> : null}
        <ul className="-mx-1 divide-y divide-line">
          {shown.map(({ f, d, c, pkg }) => {
            const isOpen = open.includes(f.id);
            return (
              <li key={f.id} className="px-1 py-2.5">
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-ink">{d.title}{c.name ? <span className="ml-2 rounded bg-chip px-1.5 py-0.5 align-middle text-[11px] font-medium text-body">{c.name}</span> : null}</p>
                    {d.tour || pkg ? <p className="text-[13px] text-body">{d.tour || pkg}</p> : null}
                    {d.dates.length ? (
                      <button type="button" aria-expanded={isOpen} className="mt-0.5 text-left text-xs font-semibold text-brand underline-offset-2 hover:underline"
                        onClick={() => setOpen(isOpen ? open.filter((x) => x !== f.id) : [...open, f.id])}>{d.range} · {isOpen ? "Hide dates" : "Show dates"}</button>
                    ) : <p className="mt-0.5 text-xs text-muted">All dates of this package</p>}
                  </div>
                  <Button size="sm" disabled={!!busy} onClick={() => send(f)}>{busy === f.id ? "Sending…" : "Send"}</Button>
                </div>
                {isOpen ? (
                  <dl className="mt-2 flex flex-col gap-1.5 rounded-lg bg-panel px-3 py-2.5">
                    {datesByMonth(d.dates).map(([month, days]) => (
                      <div key={month} className="flex gap-3 text-[13px]">
                        <dt className="w-20 shrink-0 font-semibold text-ink">{month}</dt>
                        <dd className="flex flex-wrap gap-1">{days.map((x) => <span key={x} className="min-w-7 rounded-md border border-line bg-white px-1.5 py-0.5 text-center tabular-nums text-body">{x}</span>)}</dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-muted">The file is sent to the customer as soon as you press Send. Anything typed in the reply box goes along as its caption.</p>
      </div>
    </Dialog>
  );
}
