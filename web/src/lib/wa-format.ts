/** WhatsApp's own text formatting, parsed so the inbox shows a message the way the customer sees it. */
export type WaNode =
  | { t: "text"; v: string }
  | { t: "bold" | "italic" | "strike"; c: WaNode[] }
  | { t: "code" | "block"; v: string }
  | { t: "link"; v: string; href: string }
  | { t: "quote"; c: WaNode[] }
  | { t: "rule" }
  | { t: "br" };

// A marker only counts when it hugs the text (no space inside) and is not glued to a letter or digit outside,
// so snake_case words, "2*3" and file names are left alone.
const B = String.raw`(?<![\p{L}\p{N}])`, A = String.raw`(?![\p{L}\p{N}])`;
const INLINE: { t: "link" | "code" | "bold" | "italic" | "strike"; re: RegExp }[] = [
  { t: "link", re: /(?:https?:\/\/|www\.)[^\s<>]+/u },
  { t: "code", re: /`([^`\n]+)`/u },
  { t: "bold", re: new RegExp(String.raw`${B}\*(?=\S)([^*\n]*?[^\s*])\*${A}`, "u") },
  { t: "italic", re: new RegExp(String.raw`${B}_(?=\S)([^_\n]*?[^\s_])_${A}`, "u") },
  { t: "strike", re: new RegExp(String.raw`${B}~(?=\S)([^~\n]*?[^\s~])~${A}`, "u") },
];

function inline(s: string): WaNode[] {
  const out: WaNode[] = [];
  let rest = s;
  while (rest) {
    let best: { t: (typeof INLINE)[number]["t"]; m: RegExpExecArray } | null = null;
    for (const { t, re } of INLINE) {
      const m = re.exec(rest);
      if (m && (!best || m.index < best.m.index)) best = { t, m };
    }
    if (!best) { out.push({ t: "text", v: rest }); break; }
    const { t, m } = best;
    if (m.index) out.push({ t: "text", v: rest.slice(0, m.index) });
    let used = m[0].length;
    if (t === "link") {
      // Punctuation that ends the sentence, or closes formatting, is not part of the address.
      const url = m[0].replace(/[.,;:!?)\]}'"*_~]+$/u, "");
      used = url.length;
      if (/^(?:https?:\/\/|www\.)[^.\s]+\.[^\s]+/u.test(url) || /^https?:\/\/[^\s]+/u.test(url)) out.push({ t: "link", v: url, href: url.startsWith("www.") ? `https://${url}` : url });
      else out.push({ t: "text", v: url });
    } else if (t === "code") out.push({ t: "code", v: m[1] });
    else out.push({ t, c: inline(m[1]) });
    rest = rest.slice(m.index + used);
  }
  return out;
}

export function parseWa(text: string): WaNode[] {
  const out: WaNode[] = [];
  const parts = text.split(/```([\s\S]+?)```/u);
  parts.forEach((part, i) => {
    if (i % 2) { out.push({ t: "block", v: part.replace(/^\n|\n$/g, "") }); return; }
    const lines = part.split("\n");
    lines.forEach((line, j) => {
      const last = j === lines.length - 1;
      if (/^\s*[_\-─—=]{5,}\s*$/u.test(line)) { out.push({ t: "rule" }); return; }
      const q = /^>\s?(.*)$/u.exec(line);
      if (q) { out.push({ t: "quote", c: inline(q[1]) }); return; }
      out.push(...inline(line));
      if (!last) out.push({ t: "br" });
    });
  });
  return out;
}

/** The same message without its markers, for one-line previews. */
export function plainWa(text: string): string {
  const flat = (ns: WaNode[]): string => ns.map((n) => n.t === "text" || n.t === "code" || n.t === "block" || n.t === "link" ? n.v : n.t === "br" ? "\n" : n.t === "rule" ? "\n" : flat(n.c)).join("");
  return flat(parseWa(text));
}
