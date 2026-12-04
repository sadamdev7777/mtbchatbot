export interface PackageSummary { product_id: string; name: string; upcoming_dates: number; first_date: string; last_date: string; price_adult_from: number }

/** "01. DOMESTIK - KK & KUNDASANG 2027" → "KK & Kundasang". */
export function destinationFromPackage(name: string): string {
  let s = name.replace(/^\s*\d+\s*[.)-]\s*/, "");
  if (s.includes(" - ")) s = s.split(" - ").slice(1).join(" - ");
  s = s.replace(/\b20\d{2}\b/g, "").replace(/\s{2,}/g, " ").trim();
  return s.split(" ").map((w) => w.length <= 2 || w === "&" ? w : w[0].toUpperCase() + w.slice(1).toLowerCase()).join(" ");
}

/** Router keywords suggested from a destination name: its words, lower-case, without fillers. */
export function keywordsFromDestination(dest: string): string[] {
  const skip = new Set(["&", "and", "dan", "the", "di", "ke"]);
  return [...new Set(dest.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2 && !skip.has(w)))];
}
