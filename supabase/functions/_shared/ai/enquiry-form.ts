// The enquiry form from MTB's landing pages. Most customers arrive from a Facebook ad: they fill a
// form on the page and are sent to WhatsApp with a pre-written message titled "Pertanyaan Pakej
// Pelancongan". This reads that message so the bot does not ask again for what the form already says.

export interface EnquiryForm {
  name: string | null;
  phone: string | null;
  pax_text: string | null;
  pax: { adults: number; children_with_bed: number; children_no_bed: number; children_unspecified: number; infants: number; single_rooms: number };
  /** Travellers who need a seat (infants included: the airline counts them, the tool decides). */
  total: number;
  destination: string | null;
  package: string | null;
  /** As written in the form, e.g. "26 Mac 2027". */
  date_text: string | null;
  /** 2027-03-26, when the date could be read. */
  date: string | null;
  seats_text: string | null;
}

const MONTHS: Record<string, number> = {
  jan: 1, januari: 1, january: 1, feb: 2, februari: 2, february: 2, mac: 3, march: 3, mar: 3, apr: 4, april: 4, mei: 5, may: 5,
  jun: 6, june: 6, jul: 7, julai: 7, july: 7, ogos: 8, ogo: 8, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  okt: 10, oct: 10, oktober: 10, october: 10, nov: 11, november: 11, dis: 12, dec: 12, disember: 12, december: 12,
};

export function parseFormDate(text: string | null): string | null {
  const m = (text ?? "").match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/);
  const month = m ? MONTHS[m[2].toLowerCase()] : undefined;
  if (!m || !month) return null;
  const day = Number(m[1]);
  if (day < 1 || day > 31) return null;
  return `${m[3]}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function parsePax(text: string | null): EnquiryForm["pax"] {
  const pax = { adults: 0, children_with_bed: 0, children_no_bed: 0, children_unspecified: 0, infants: 0, single_rooms: 0 };
  for (const part of (text ?? "").split(/[,;\n]+/)) {
    const m = part.match(/(\d+)\s*(.+)/);
    if (!m) continue;
    const n = Number(m[1]), label = m[2].toLowerCase();
    if (/single/.test(label)) pax.single_rooms += n;
    else if (/bayi|infant/.test(label)) pax.infants += n;
    else if (/kanak|child|budak/.test(label)) {
      if (/tanpa\s*katil|tidak\s*berkatil|tak\s*berkatil|no\s*bed|without\s*bed/.test(label)) pax.children_no_bed += n;
      else if (/berkatil|dengan\s*katil|with\s*bed/.test(label)) pax.children_with_bed += n;
      else pax.children_unspecified += n;
    } else if (/dewasa|adult|orang|pax/.test(label)) pax.adults += n;
  }
  return pax;
}

/** The form in a customer message, or null when the message is not the form. */
export function parseEnquiryForm(text: string | null | undefined): EnquiryForm | null {
  const t = (text ?? "").replace(/\*/g, "");
  if (!/pertanyaan\s+pakej/i.test(t)) return null;
  const field = (label: string) => {
    const m = t.match(new RegExp(`^\\s*${label}\\s*:\\s*(.+)$`, "im"));
    return m ? m[1].trim() || null : null;
  };
  const pkg = field("Pakej"), destination = field("Destinasi");
  if (!pkg && !destination) return null;
  const pax_text = field("Bilangan Peserta");
  const pax = parsePax(pax_text);
  const date_text = field("Tarikh Perlepasan");
  return {
    name: field("Nama"), phone: (field("No\\.? ?Tel(?:efon)?") ?? "").replace(/[^\d+]/g, "") || null,
    pax_text, pax, total: pax.adults + pax.children_with_bed + pax.children_no_bed + pax.children_unspecified + pax.infants,
    destination, package: pkg, date_text, date: parseFormDate(date_text), seats_text: field("Baki Tempat"),
  };
}

/** 0192192344, +60192192344 and 60192192344 are the same number. */
export function samePhone(a: string | null | undefined, b: string | null | undefined): boolean {
  const norm = (p: string) => { const d = p.replace(/\D/g, ""); return d.startsWith("0") ? `6${d}` : d; };
  return !!a && !!b && norm(a) === norm(b);
}

/** The per-turn context lines about the form. */
export function enquiryContext(f: EnquiryForm, waPhone: string | null, confirmed?: string | null): string {
  const lines = [
    "WEBSITE ENQUIRY FORM (the customer filled this on our landing page, then was sent to WhatsApp; these are the starting values, do not ask for them again; whatever the customer says later in the chat replaces them):",
    f.name ? `- Name: ${f.name}` : "",
    f.package ? `- Package: ${f.package}` : "",
    f.destination ? `- Destination: ${f.destination}` : "",
    confirmed ? `- Travellers in the form: ${f.pax_text ?? "not given"}. This is OUT OF DATE: the customer has since told you ${confirmed}. Use that, never the form.`
      : f.pax_text ? `- Travellers: ${f.pax_text} (use pax = ${f.total || "unknown"} for seat checks)` : "- Travellers: not given; ask",
    !confirmed && f.pax.children_unspecified ? `- The form does not say whether the ${f.pax.children_unspecified} child(ren) need a bed, or their ages: ask this only when you get to prices.` : "",
    f.date ? `- Departure date chosen: ${f.date_text} (${f.date})` : "- Departure date: none chosen in the form",
    f.seats_text ? `- "Baki Tempat: ${f.seats_text}" is what the page showed when they filled the form. It may be out of date: check seats with search_products before saying anything about availability.` : "",
    f.phone && waPhone && !samePhone(f.phone, waPhone) ? `- The phone number in the form (${f.phone}) is different from this WhatsApp number (+${waPhone}). Do not raise it now. When you collect booking details, ask which number MTB should use for the booking.` : "",
  ];
  return lines.filter(Boolean).join("\n");
}

// ---------------------------------------------------------------------------
// Which package is the form about?
// ---------------------------------------------------------------------------
const ALIASES: [RegExp, string][] = [[/kota\s+kinabalu/g, "kk"], [/ha\s*long/g, "halong"], [/turkey|turki\b/g, "turkiye"], [/jepun/g, "japan"], [/eropah/g, "europe"]];
const FILLER = new Set(["pakej", "package", "dan", "and", "the", "di", "ke", "tour", "trip", "domestik"]);

function words(text: string): string[] {
  let t = ` ${text.toLowerCase()} `;
  for (const [re, to] of ALIASES) t = t.replace(re, to);
  return [...new Set(t.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2 && !FILLER.has(w) && !/^(19|20)\d{2}$/.test(w) && !/^\d{1,2}$/.test(w)))];
}
const squashed = (text: string) => words(text).join("");

/**
 * The package a form's "Pakej" line means. Landing pages write the name a little differently from
 * the booking system ("4H3M Kota Kinabalu & Kundasang" for "KK & KUNDASANG 2027"), so this scores
 * how many of the form's words appear in each package's names and takes a clear winner only.
 */
export function matchPackage(form: Pick<EnquiryForm, "package" | "destination">, packages: { product_id: string; names: string[] }[]): string | null {
  const want = words(form.package ?? "");
  if (want.length < 1) return null;
  const scored = packages.map((p) => ({
    id: p.product_id,
    score: Math.max(0, ...p.names.map((n) => { const hay = squashed(n); return want.filter((w) => hay.includes(w)).length / want.length; })),
  })).sort((a, b) => b.score - a.score);
  const [best, second] = scored;
  if (!best || best.score < 0.5) return null;
  if (second && best.score - second.score < 0.12) return null; // too close to call: let the normal router decide
  return best.id;
}
