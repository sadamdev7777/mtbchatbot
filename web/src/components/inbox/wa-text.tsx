import { parseWa, type WaNode } from "@/lib/wa-format";

function render(nodes: WaNode[], key = ""): React.ReactNode[] {
  return nodes.map((n, i) => {
    const k = `${key}${i}`;
    switch (n.t) {
      case "text": return n.v;
      case "br": return "\n";
      case "bold": return <strong key={k} className="font-bold">{render(n.c, `${k}-`)}</strong>;
      case "italic": return <em key={k}>{render(n.c, `${k}-`)}</em>;
      case "strike": return <s key={k}>{render(n.c, `${k}-`)}</s>;
      case "code": return <code key={k} className="rounded bg-black/10 px-1 font-mono text-[0.92em]">{n.v}</code>;
      case "block": return <code key={k} className="my-1 block whitespace-pre-wrap rounded bg-black/10 px-2 py-1 font-mono text-[0.92em]">{n.v}</code>;
      case "link": return <a key={k} href={n.href} target="_blank" rel="noopener noreferrer" className="break-all text-[#0B63C5] underline">{n.v}</a>;
      case "quote": return <span key={k} className="my-0.5 block border-l-[3px] border-black/25 pl-2 text-body">{render(n.c, `${k}-`)}</span>;
      case "rule": return <span key={k} role="separator" className="my-1.5 block border-t border-black/20" />;
    }
  });
}

/** A WhatsApp message shown with its formatting: *bold*, _italic_, ~strike~, `code`, links you can open. */
export function WaText({ text, className }: { text: string; className?: string }) {
  return <p className={className ?? "whitespace-pre-wrap break-words [overflow-wrap:anywhere]"}>{render(parseWa(text))}</p>;
}
