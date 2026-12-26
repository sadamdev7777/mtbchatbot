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
  /** The first replies to a website enquiry form, step by step. */
  opening: Opening;
}

export type OpeningKey = "greet" | "confirm" | "seats" | "itinerary" | "value" | "ask_price" | "custom";
export interface OpeningStep { key: OpeningKey; on: boolean; /** The owner's wording for this step; the bot adapts names, package and pax. */ text: string }
export interface Opening {
  on: boolean;
  /** Prices are given only after the customer says yes to the price question, or asks about price. */
  price_after_yes: boolean;
  steps: OpeningStep[];
}

export const OPENING_KEYS: OpeningKey[] = ["greet", "confirm", "seats", "itinerary", "value", "ask_price", "custom"];

export const DEFAULT_OPENING: Opening = {
  on: true,
  price_after_yes: true,
  steps: [
    { key: "greet", on: true, text: "Assalamualaikum & hi, saya {nama ejen} dari customer service Muslimtravelbug 🤗✨" },
    { key: "confirm", on: true, text: "Berminat dengan pakej {pakej} untuk {bilangan} ya? Baik, sebentar ya saya semakkan untuk tarikh tersebut." },
    { key: "seats", on: true, text: "Baik puan, untuk tarikh tersebut kita masih ada tempat kosong untuk jumlah pax puan." },
    { key: "itinerary", on: true, text: "Saya sertakan sekali flyers itinerari ya, supaya banyak warna-warni, senang nak decide :)" },
    { key: "value", on: true, text: "Boleh tengok dulu ya details itinerari kami." },
    { key: "ask_price", on: true, text: "Jelas tak puan? Puan berminat untuk saya teruskan dengan details harga? ☺️" },
  ],
};

export function normalizeOpening(raw: unknown): Opening {
  const r = (raw && typeof raw === "object" ? raw : null) as Record<string, any> | null;
  if (!r || !Array.isArray(r.steps)) return structuredClone(DEFAULT_OPENING);
  const seen = new Set<string>();
  const steps: OpeningStep[] = [];
  for (const x of r.steps.slice(0, 12)) {
    const key = pick(x?.key, OPENING_KEYS, "custom");
    if (key !== "custom" && seen.has(key)) continue; // each built-in step once; custom lines as many as needed
    seen.add(key);
    const text = String(x?.text ?? "").replace(/[ \t]+/g, " ").trim().slice(0, 400);
    if (key === "custom" && text.length < 3) continue;
    steps.push({ key, on: x?.on !== false, text });
  }
  return { on: r.on !== false, price_after_yes: r.price_after_yes !== false, steps };
}

const STEP_DOES: Record<OpeningKey, string> = {
  greet: "Greet and introduce yourself by name.",
  confirm: "Confirm the package and the number of travellers from the form. If the form has a departure date, say you are checking that date. If it has NO date, ask which month they plan to travel instead, and stop there until they answer (the steps below continue in your next reply).",
  seats: "Call search_products for the month of their date with pax from the form, then say whether that date has enough seats. If it is sold out or short of seats, say so plainly and suggest the nearest dates that have enough seats. When they gave only a month, list the dates of that month that have enough seats: the dates they asked for must be in this same reply, before the itinerary, and never left out.",
  itinerary: "Call send_itinerary_pdf so the full itinerary document is attached to this reply (it arrives right after your text messages). When the form has a date, pass the group_id of that date from search_products so they get the itinerary of their own date. Do not type the day-by-day summary here unless the customer asked for it. Tell them it is attached, using the owner's wording.",
  value: "One short message about the package after they have the itinerary. Say only what PACKAGE KNOWLEDGE supports about what is included; never claim everything is included unless the knowledge says so.",
  ask_price: "Ask whether it is clear and whether they would like you to continue with the price details. Then stop and wait for their answer.",
  custom: "Say this, in your own natural wording.",
};

/** The OPENING section of the prompt: how to answer a website enquiry form, in the owner's order and words. */
export function openingText(o: Opening, agentName: string): string {
  const steps = o.steps.filter((x) => x.on);
  if (!o.on || !steps.length) return "";
  const lines = [
    "OPENING FLOW (only when CONTEXT shows a WEBSITE ENQUIRY FORM): the form already tells you the package, the travellers and maybe the date, so do NOT start by asking month and pax. Work through these steps in order, starting with your first reply to the form. Skip any step this chat has already covered, and answer a direct question from the customer first if they ask one. Put the steps of a turn together in ONE message with short paragraphs. The quoted wording is the owner's: keep its tone, and fill in the real name, package, pax and cik/puan/tuan from the form.",
  ];
  steps.forEach((x, n) => {
    const wording = x.text ? ` Owner's wording: "${x.text.replaceAll("{nama ejen}", agentName)}"` : "";
    lines.push(`${n + 1}. ${STEP_DOES[x.key]}${wording}`);
  });
  if (o.price_after_yes) lines.push("During this opening do not state any price. Give prices only after the customer says yes to the price question, or when they ask about price themselves; then give the price types that match their travellers from the price table.");
  lines.push("After the opening, continue with PACE as usual.");
  return lines.join("\n");
}

export const PRESETS: Record<Exclude<FlowStyle, "custom">, Omit<CloseFlow, "phrases" | "style" | "opening">> = {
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
    opening: normalizeOpening(r.opening),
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
  lines.push(`- Offer to start the booking at most ${TIMES[flow.max_offers]} in one chat; count your earlier offers in this chat. When that limit is used up, ${flow.handover.offers_ignored ? "call handover_to_staff so a staff member can follow up personally" : "stop offering and wait for the customer to bring up booking"}.`);
  lines.push("- Never close two turns in a row with the same line, and do not offer again something you offered in your previous turn that the customer did not take up.");
  if (flow.phrases.length) lines.push(`- When you close with a next step, prefer one of the owner's lines, adapted to the date and the customer (cik/puan/tuan): ${flow.phrases.map((p) => `"${p}"`).join("; ")}.`);
  lines.push(flow.ask_details === "after_date"
    ? "- As soon as the customer picks a date (even without saying they want to book), confirm the date and ask for the lead guest's full name, IC number and email in that same turn. Never ask for these before a date is picked."
    : "- Ask for the lead guest's full name, IC number and email only after the customer agrees: they say yes to your offer, pick a date and say they want it, or ask how to book, pay or hold seats.");
  lines.push("- If the customer wants to think first or discuss with family, do not push and do not offer the booking in that turn. You MUST still send one self-contained summary message that is easy to forward, even if you gave these details earlier: package name, the date they liked (or the dates of the month they asked about), price per person, deposit, hotel and main inclusions. "
    + (flow.think_first === "summary_call" ? "Then ask once whether they would like a staff member to call them, and say you are here when they are ready." : "Then say you are here when they are ready."));
  if (flow.handover.large_group) lines.push(`- For a group of ${flow.handover.large_group} travellers or more, give the dates and prices, then call handover_to_staff so a staff member handles the booking personally.`);
  if (flow.handover.discount) lines.push("- If the customer asks for a discount or a better price, do not answer it yourself: call handover_to_staff.");
  lines.push('- One question per turn. Give seats left as a plain fact in the date list; never use urgency ("cepat", "sebelum habis", "seat terhad") to push a decision.');
  return lines.join("\n");
}

/** The line to say whenever the itinerary document is attached (also outside the opening flow). */
export function itineraryLine(o: Opening): string {
  const t = o.steps.find((x) => x.key === "itinerary")?.text.trim();
  return t ? `ITINERARY LINE: whenever you attach the itinerary document with send_itinerary_pdf, tell the customer with this line from the owner (adapt cik/puan/tuan only): "${t}"` : "";
}

/** The question of a message that offers to start the booking ("Nak saya bantu tempah 8–11 Jan?"), or null. */
export function bookingOffer(text: string): string | null {
  const q = text.split(/(?<=[?!.])\s+|\n+/).map((s) => s.trim()).filter((s) => s.endsWith("?"));
  return q.find((s) => /\b(tempah|tempahkan|booking|book|lock seat)\b/i.test(s) && /\b(nak|boleh|mahu|want|shall|would)\b/i.test(s)) ?? null;
}

/**
 * How often this chat was already offered the booking, told to the model as a number: asked to count for itself it
 * repeated "Nak saya bantu tempah …?" after every answer. Empty while nothing was offered yet.
 */
export function offersSoFar(botTurns: string[], flow: CloseFlow): string {
  const offers = botTurns.map(bookingOffer);
  const n = offers.filter(Boolean).length;
  // The question the previous turn closed with, so the next one closes differently.
  const last = (botTurns.at(-1) ?? "").trim().split(/(?<=[?!.])\s+|\n+/).at(-1)?.trim() ?? "";
  const closing = last.endsWith("?") && last.length < 200 ? `YOUR LAST CLOSING QUESTION: "${last}" Do not close with it again, nor with the same question in other words. If nothing else useful is left to ask, end with the answer.` : "";
  return [closing, offersLine(n, !!offers.at(-1), flow)].filter(Boolean).join("\n");
}

function offersLine(n: number, justOffered: boolean, flow: CloseFlow): string {
  if (!n) return "";
  if (n >= flow.max_offers) return `BOOKING OFFERS: already made ${n} in this chat, which is the limit. Do NOT offer to book in this reply, in any wording. ${flow.handover.offers_ignored ? "Follow the rule for ignored offers." : "End with the answer itself, or with one useful question about the trip."}`;
  return `BOOKING OFFERS: made ${n} of ${flow.max_offers} in this chat.${justOffered ? " The last one was in your previous reply and the customer did not take it up, so do not offer to book in this reply." : ""}`;
}
