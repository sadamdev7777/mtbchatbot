/** Bot review: one item at a time, each with the chat it came from. */
export interface Line { who: "customer" | "bot" | "staff"; text: string; mark?: boolean }
export interface ReviewItem { id: string; kind: string; title: string; payload: any; evidence: any[]; status: string; auto_applied: boolean; team_id: string | null; created_at: string; decided_at: string | null }
export type Step = "answer" | "fix" | "tell" | "learned";
export const STEPS: { key: Step; label: string; one: string; many: string }[] = [
  { key: "answer", label: "Answer", one: "question", many: "questions" },
  { key: "fix", label: "Fix", one: "mistake", many: "mistakes" },
  { key: "tell", label: "Tell the customer", one: "chat", many: "chats" },
  { key: "learned", label: "Approve", one: "new answer", many: "new answers" },
];

/** Which step an item belongs to. Anything without a kind of its own is a proposal to approve. */
export const stepOf = (s: Pick<ReviewItem, "payload">): Step => (["answer", "fix", "tell"].includes(s.payload?.review) ? s.payload.review : "learned");

/** The step to show: the one asked for while it has something, otherwise the next with work, otherwise the first. */
export function stepToShow(items: Pick<ReviewItem, "payload">[], asked: Step | null): Step {
  const has = (k: Step) => items.some((s) => stepOf(s) === k);
  if (asked && has(asked)) return asked;
  return STEPS.find((s) => has(s.key))?.key ?? asked ?? "answer";
}

/** WhatsApp lets a business write freely for 24 hours after the customer's last message. */
export const canWrite = (lastInbound: string | null | undefined, now = Date.now()) => !!lastInbound && now - Date.parse(lastInbound) < 24 * 3600_000 - 60_000;

export const conversationOf = (s: Pick<ReviewItem, "payload" | "evidence">): string | null => s.payload?.conversation_id ?? s.evidence?.find((e) => e?.conversation_id)?.conversation_id ?? null;
