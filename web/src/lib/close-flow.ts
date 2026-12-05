// Mirror of supabase/functions/_shared/ai/close-flow.ts (the server normalizes whatever is saved).
export type FlowStyle = "soft" | "balanced" | "active" | "custom";
export interface CloseFlow {
  style: FlowStyle;
  nudge: "every" | "alternate" | "on_ask";
  max_offers: 1 | 2 | 3;
  ask_details: "after_agree" | "after_date";
  think_first: "summary" | "summary_call";
  handover: { large_group: number | null; discount: boolean; offers_ignored: boolean };
  phrases: string[];
  opening: Opening;
}
type Preset = Omit<CloseFlow, "phrases" | "style" | "opening">;

export type OpeningKey = "greet" | "confirm" | "seats" | "itinerary" | "value" | "ask_price" | "custom";
export interface OpeningStep { key: OpeningKey; on: boolean; text: string }
export interface Opening { on: boolean; price_after_yes: boolean; steps: OpeningStep[] }

/** Mirror of DEFAULT_OPENING on the server. */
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

export const STEP_INFO: Record<OpeningKey, { label: string; does: string; wording: boolean }> = {
  greet: { label: "Greeting", does: "Says salam and introduces itself by name.", wording: true },
  confirm: { label: "Confirm package and pax", does: "Repeats the package and travellers from the form. If the form has no date, asks which month and waits.", wording: true },
  seats: { label: "Check seats", does: "Checks live seats in the CRM for that date. If it is full or short, suggests the nearest dates that fit.", wording: true },
  itinerary: { label: "Send the itinerary PDF", does: "Attaches the itinerary file uploaded for this agent, and says this line with it. The file arrives right after the text messages. The same line is used whenever a customer asks for the itinerary.", wording: true },
  value: { label: "About the package", does: "One short line after the itinerary. Only says what the package knowledge supports.", wording: true },
  ask_price: { label: "Ask before giving the price", does: "Asks if it is clear and whether to continue with the price, then waits.", wording: true },
  custom: { label: "Your own line", does: "Says this line, adapted to the customer.", wording: true },
};

export function toOpening(raw: unknown): Opening {
  const r = (raw && typeof raw === "object" ? raw : null) as Partial<Opening> | null;
  if (!r || !Array.isArray(r.steps)) return structuredClone(DEFAULT_OPENING);
  return { on: r.on !== false, price_after_yes: r.price_after_yes !== false, steps: r.steps.map((s) => ({ key: s.key, on: s.on !== false, text: s.text ?? "" })) };
}

export const PRESETS: Record<Exclude<FlowStyle, "custom">, Preset> = {
  soft: { nudge: "on_ask", max_offers: 1, ask_details: "after_agree", think_first: "summary", handover: { large_group: 10, discount: true, offers_ignored: false } },
  balanced: { nudge: "every", max_offers: 2, ask_details: "after_agree", think_first: "summary", handover: { large_group: null, discount: false, offers_ignored: false } },
  active: { nudge: "every", max_offers: 3, ask_details: "after_date", think_first: "summary_call", handover: { large_group: null, discount: false, offers_ignored: true } },
};

export const STYLE_INFO: Record<Exclude<FlowStyle, "custom">, { label: string; blurb: string }> = {
  soft: { label: "Soft", blurb: "Answers and waits. Offers the booking once, only when the customer shows interest." },
  balanced: { label: "Balanced", blurb: "Answers, then one light next step. Offers the booking up to twice." },
  active: { label: "Active", blurb: "Leads to the booking: asks for details as soon as a date is picked, up to three offers." },
};

export function styleOf(f: Preset): FlowStyle {
  for (const [name, p] of Object.entries(PRESETS) as [Exclude<FlowStyle, "custom">, Preset][]) {
    if (p.nudge === f.nudge && p.max_offers === f.max_offers && p.ask_details === f.ask_details && p.think_first === f.think_first
      && p.handover.large_group === f.handover.large_group && p.handover.discount === f.handover.discount && p.handover.offers_ignored === f.handover.offers_ignored) return name;
  }
  return "custom";
}

/** What is stored on the agent ({} for agents never edited) → a complete flow for the form. */
export function toFlow(raw: unknown): CloseFlow {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<CloseFlow>;
  const base = PRESETS[r.style && r.style !== "custom" ? r.style : "balanced"];
  const f = {
    nudge: r.nudge ?? base.nudge, max_offers: r.max_offers ?? base.max_offers, ask_details: r.ask_details ?? base.ask_details, think_first: r.think_first ?? base.think_first,
    handover: { ...base.handover, ...(r.handover ?? {}) }, phrases: Array.isArray(r.phrases) ? r.phrases : [],
    opening: toOpening(r.opening),
  };
  return { ...f, style: styleOf(f) };
}
