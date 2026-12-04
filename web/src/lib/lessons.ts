export const SITUATIONS = [
  ["greeting", "Greeting"], ["price", "Price"], ["dates", "Dates"], ["hesitating", "Hesitating"],
  ["closing", "Closing"], ["after_sales", "After-sales"], ["other", "Other"],
] as const;
export type Situation = (typeof SITUATIONS)[number][0];
export const SITUATION_LABEL = Object.fromEntries(SITUATIONS) as Record<Situation, string>;

export interface Lesson {
  id: string; agent_id: string; kind: "example" | "rule"; situation: Situation; customer_text: string | null; reply_text: string;
  status: "live" | "off"; source: "manual" | "inbox"; created_by: string | null; created_at: string;
}
export interface LessonDraft { kind: "example" | "rule"; situation: Situation; customer_text: string; reply_text: string }
export const MAX_LIVE = 40;
