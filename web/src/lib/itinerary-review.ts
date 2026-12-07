export interface ReviewRow { agent_id: string; files: number; questions: number; answered: number; applied: boolean; next_itinerary_id: string | null }
export type ReviewState = "done" | "not_sent" | "partly" | "not_started" | "no_file";

/** Where an agent's itinerary review stands. "Done" means every question is answered and the answers reached the bot. */
export function reviewState(r: ReviewRow | undefined): ReviewState {
  if (!r || r.files === 0) return "no_file";
  if (r.answered < r.questions) return r.answered === 0 ? "not_started" : "partly";
  return r.applied ? "done" : "not_sent";
}

export function reviewLabel(r: ReviewRow | undefined): string {
  const s = reviewState(r);
  if (s === "no_file") return "No itinerary yet";
  if (s === "done") return "Itinerary reviewed";
  if (s === "not_sent") return "Answered, not sent to the bot";
  return `Itinerary: ${r!.answered}/${r!.questions} answered`;
}

export function reviewTotals(agentIds: string[], rows: Record<string, ReviewRow>) {
  let done = 0, left = 0;
  for (const id of agentIds) {
    const r = rows[id];
    if (reviewState(r) === "done") done++;
    if (r) left += Math.max(0, r.questions - r.answered);
  }
  return { agents: agentIds.length, done, todo: agentIds.length - done, questionsLeft: left };
}
