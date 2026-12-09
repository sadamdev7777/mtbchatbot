"use client";
import { useState } from "react";
import { TeachForm } from "@/components/ai/teach-form";
import { Select } from "@/components/ui/input";
import type { Directory } from "@/lib/directory";
import type { Message } from "@/lib/types";

const strip = (b: string | null) => (b ?? "").replace(/^\*[^*\n]+\*\n/, "");

/** Opens from "Teach" under a reply. Finds the customer message that reply was answering and pre-fills the lesson. */
export function TeachDialog({ m, messages, dir, agentId, onClose }: { m: Message; messages: Message[]; dir: Directory; agentId: string | null; onClose: () => void }) {
  const idx = messages.findIndex((x) => x.id === m.id);
  // The customer's messages right before this reply (several in a row count as one question).
  const asked: string[] = [];
  for (let i = idx - 1; i >= 0; i--) {
    const x = messages[i];
    if (x.type === "event" || x.type === "tool" || x.is_internal_note) continue;
    if (x.direction !== "in") { if (asked.length) break; else continue; }
    if (x.body) asked.unshift(x.body);
  }
  // A bot reply split over several messages: the lesson starts from the tapped message only; staff can pull in the rest.
  const parts: string[] = [strip(m.body)];
  if (m.sender_type === "ai") {
    for (let i = idx - 1; i >= 0 && messages[i].sender_type === "ai" && messages[i].direction === "out"; i--) if (messages[i].type === "text") parts.unshift(strip(messages[i].body));
    for (let i = idx + 1; i < messages.length && messages[i].sender_type === "ai" && messages[i].direction === "out"; i++) if (messages[i].type === "text") parts.push(strip(messages[i].body));
  }
  const [whole, setWhole] = useState(false);
  const one = strip(m.body);
  const [agent, setAgent] = useState(agentId ?? m.sender_agent_id ?? dir.agents[0]?.id ?? "");
  const name = dir.agent(agent)?.name ?? "the bot";

  return (
    <div role="dialog" aria-modal="true" aria-label="Teach the bot" className="fixed inset-0 z-[65] flex items-end justify-center bg-black/40 md:items-center" onClick={onClose}>
      <div className="flex max-h-[92dvh] w-full max-w-lg flex-col gap-3 overflow-y-auto rounded-t-2xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] md:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div>
          <h2 className="text-base font-semibold">{m.sender_type === "ai" ? "Teach a better reply" : "Teach the bot this reply"}</h2>
          <p className="mt-0.5 text-sm text-muted">{m.sender_type === "ai" ? "Rewrite the reply the way it should have been." : "Check the reply reads well on its own, then save."} It becomes a lesson on the Train tab.</p>
        </div>
        {dir.agents.length > 1 ? (
          <label className="flex flex-col gap-1 text-sm font-semibold">Teach
            <Select value={agent} onChange={(e) => setAgent(e.target.value)}>{dir.agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select>
          </label>
        ) : null}
        {parts.filter(Boolean).length > 1 ? (
          <label className="flex items-center gap-2 text-sm text-muted">
            <input type="checkbox" checked={whole} onChange={(e) => setWhole(e.target.checked)} className="h-4 w-4 accent-[#0E7C66]" />
            Include the other {parts.filter(Boolean).length - 1 === 1 ? "message" : `${parts.filter(Boolean).length - 1} messages`} the bot sent with this one
          </label>
        ) : null}
        <TeachForm key={`${agent}-${whole}`} agentId={agent} agentName={name} messageId={m.id} canSave onSaved={() => setTimeout(onClose, 1200)} onCancel={onClose}
          initial={{ kind: "example", customer_text: asked.join(" ").slice(0, 400), reply_text: whole ? parts.filter(Boolean).join("\n\n") : one }} />
      </div>
    </div>
  );
}
