// Close-sale flow per agent: how often the bot nudges, how many times it offers the booking, when it
// asks for booking details, and when it hands over. Edited in AI Team → agent → Close sale.
// Hard rules (prices from the CRM, never "full", no discounts, no urgency) are NOT part of the flow.

export type FlowStyle = "soft" | "balanced" | "active" | "custom";

export interface CloseFlow {
  style: FlowStyle;
  /** A light next step at the end of a reply. */
  nudge: "every" | "alternate" | "on_ask";
  /** How many times the bot may offer to start the booking in one chat. */
  max_offers: 1 | 2 | 3;
  /** When to ask for the lead guest's name, IC and email. */
  ask_details: "after_agree" | "after_date";
  /** What to do when the customer wants to think or discuss with family first. */
  think_first: "summary" | "summary_call";
  handover: { large_group: number | null; discount: boolean; offers_ignored: boolean };
  /** Closing lines the owner wants this agent to use (the bot picks one that fits). */
  phrases: string[];
}

export const PRESETS: Record<Exclude<FlowStyle, "custom">, Omit<CloseFlow, "phrases" | "style">> = {
  soft: { nudge: "on_ask", max_offers: 1, ask_details: "after_agree", think_first: "summary", handover: { large_group: 10, discount: true, offers_ignored: false } },
  balanced: { nudge: "every", max_offers: 2, ask_details: "after_agree", think_first: "summary", handover: { large_group: null, discount: false, offers_ignored: false } },
  active: { nudge: "every", max_offers: 3, ask_details: "after_date", think_first: "summary_call", handover: { large_group: null, discount: false, offers_ignored: true } },
};

const pick = <T extends string | number>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed as readonly unknown[]).includes(v) ? v as T : fallback;

/** Anything stored or posted becomes a complete, valid flow. Empty or unknown input is the balanced preset. */
export function normalizeFlow(raw: unknown): CloseFlow {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const base = PRESETS[pick(r.style, ["soft", "balanced", "active"] as const, "balanced")];
  const h = (r.handover && typeof r.handover === "object" ? r.handover : {}) as Record<string, any>;
  const group = Number(h.large_group);
  const flow: CloseFlow = {
    style: "custom",
    nudge: pick(r.nudge, ["every", "alternate", "on_ask"] as const, base.nudge),
    max_offers: pick(Number(r.max_offers), [1, 2, 3] as const, base.max_offers),
    ask_details: pick(r.ask_details, ["after_agree", "after_date"] as const, base.ask_details),
    think_first: pick(r.think_first, ["summary", "summary_call"] as const, base.think_first),
    handover: {
      large_group: "large_group" in h ? (Number.isFinite(group) && group >= 2 && group <= 100 ? Math.round(group) : null) : base.handover.large_group,
      discount: typeof h.discount === "boolean" ? h.discount : base.handover.discount,
      offers_ignored: typeof h.offers_ignored === "boolean" ? h.offers_ignored : base.handover.offers_ignored,
    },
    phrases: (Array.isArray(r.phrases) ? r.phrases : []).map((p) => String(p).replace(/\s+/g, " ").trim()).filter((p) => p.length >= 3 && p.length <= 160).slice(0, 8),
  };
  flow.style = styleOf(flow);
  return flow;
}

/** The preset a flow matches (phrases aside), or "custom". */
export function styleOf(f: CloseFlow): FlowStyle {
  for (const [name, p] of Object.entries(PRESETS) as [Exclude<FlowStyle, "custom">, typeof PRESETS.balanced][]) {
    if (p.nudge === f.nudge && p.max_offers === f.max_offers && p.ask_details === f.ask_details && p.think_first === f.think_first
      && p.handover.large_group === f.handover.large_group && p.handover.discount === f.handover.discount && p.handover.offers_ignored === f.handover.offers_ignored) return name;
  }
  return "custom";
}

const TIMES = { 1: "once", 2: "twice", 3: "three times" } as const;

/** The PACE section of the prompt for this agent's flow. */
export function paceText(flow: CloseFlow): string {
  const lines: string[] = ["PACE (lead gently, never push): answer exactly what the customer asked first. The customer decides when to book."];
  lines.push("- The first time you list dates, end with one soft question about which date suits them.");
  if (flow.nudge === "every") {
    lines.push('- After you answer a question, close with ONE light next step that needs only a short answer and asks for no personal details. Either offer to start the booking for the date they are looking at ("Nak saya bantu tempah 8–11 Jan?"), or offer the next useful thing (full schedule, what is included, hotel, another month). A choice of two is fine ("... atau tuan nak tengok jadual penuh dulu?").');
  } else if (flow.nudge === "alternate") {
    lines.push("- After you answer a question, close with ONE light next step only on every second reply; if your previous turn ended with a next step, end this one with just the answer. A next step asks for no personal details: offer to start the booking for the date they are looking at, or the next useful thing (full schedule, what is included, hotel, another month).");
  } else {
    lines.push("- After you answer a question, stop at the answer. Do not add an invitation or an offer unless the customer asks what to do next or shows they want to book.");
  }
  lines.push(`- Offer to start the booking at most ${TIMES[flow.max_offers]} in one chat; count your earlier offers in this chat. When that limit is used up, ${flow.handover.offers_ignored ? "call handover_to_staff so a staff member can follow up personally, and tell the customer a staff member will be in touch" : "stop offering and wait for the customer to bring up booking"}.`);
  lines.push("- Never close two turns in a row with the same line, and do not offer again something you offered in your previous turn that the customer did not take up.");
  if (flow.phrases.length) lines.push(`- When you close with a next step, prefer one of the owner's lines, adapted to the date and the customer (cik/puan/tuan): ${flow.phrases.map((p) => `"${p}"`).join("; ")}.`);
  lines.push(flow.ask_details === "after_date"
    ? "- As soon as the customer picks a date (even without saying they want to book), confirm the date and ask for the lead guest's full name, IC number and email in that same turn. Never ask for these before a date is picked."
    : "- Ask for the lead guest's full name, IC number and email only after the customer agrees: they say yes to your offer, pick a date and say they want it, or ask how to book, pay or hold seats.");
  lines.push("- If the customer wants to think first or discuss with family, do not push and do not offer the booking in that turn. You MUST still send one self-contained summary message that is easy to forward, even if you gave these details earlier: package name, the date they liked (or the dates of the month they asked about), price per person, deposit, hotel and main inclusions. "
    + (flow.think_first === "summary_call" ? "Then ask once whether they would like a staff member to call them, and say you are here when they are ready." : "Then say you are here when they are ready."));
  if (flow.handover.large_group) lines.push(`- For a group of ${flow.handover.large_group} travellers or more, give the dates and prices, then call handover_to_staff so a staff member handles the booking personally.`);
  if (flow.handover.discount) lines.push("- If the customer asks for a discount or a better price, do not answer it yourself: call handover_to_staff and say a staff member will reply.");
  lines.push('- One question per turn. Give seats left as a plain fact in the date list; never use urgency ("cepat", "sebelum habis", "seat terhad") to push a decision.');
  return lines.join("\n");
}
