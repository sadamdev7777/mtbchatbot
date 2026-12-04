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
}
type Preset = Omit<CloseFlow, "phrases" | "style">;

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
  };
  return { ...f, style: styleOf(f) };
}
