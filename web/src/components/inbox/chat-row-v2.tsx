"use client";
import { Avatar } from "@/components/ui/misc";
import type { Directory } from "@/lib/directory";
import { tripInfo } from "@/lib/trip";
import { NOT_CUSTOMER, type Conversation, type Label } from "@/lib/types";
import { cn, timeAgo, waitLabel } from "@/lib/utils";

/** New design: one chat as three lines — who, which trip, the last message — with at most one alert (how long they have waited). */
export function ChatRowV2({ r, dir, mineOnly, temp, now, unread, waitedMin, active, from, preview, onClick }: {
  r: Conversation; dir: Directory; mineOnly?: boolean; temp?: Label; now: number; unread: boolean; waitedMin: number; active: boolean; from: string | null; preview: string; onClick: () => void;
}) {
  const name = r.contact?.name ?? `+${r.contact?.wa_id ?? ""}`;
  const trip = tripInfo(r).line;
  // The bot answers within a minute or two; only a real wait is worth a second look.
  const late = !r.needs_staff && !r.not_customer && waitedMin >= 5;
  const staff = r.holder_type === "staff" ? dir.member(r.holder_member_id)?.display_name : null;
  // Whose lead it is while the bot answers; staff see only their own, so there it says nothing new.
  const lead = !staff && !mineOnly && !r.not_customer ? dir.member(r.owner_member_id)?.display_name : null;
  const kind = NOT_CUSTOMER.find((t) => t.key === r.not_customer)?.label;
  return (
    <button type="button" onClick={onClick} aria-current={active ? "true" : undefined}
      className={cn("flex w-full gap-3 px-4 py-2.5 text-left", active ? "bg-brand-soft" : "bg-white hover:bg-panel")}>
      <span className={cn("h-11 shrink-0 rounded-full", active && "ring-2 ring-white")}><Avatar name={name} size={44} light /></span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className={cn("min-w-0 truncate text-[15px] text-ink", unread || r.needs_staff || late ? "font-bold" : "font-semibold")}>{name}</span>
          {temp?.name === "HOT" ? <span className="shrink-0 rounded bg-danger-soft px-1.5 text-[11px] font-bold leading-[18px] text-danger">Hot</span> : null}
          <span className={cn("ml-auto shrink-0 text-xs", r.needs_staff ? "font-bold text-danger" : late ? "font-bold text-warn" : unread ? "font-bold text-brand-darker" : "text-subtle")}>
            {r.needs_staff ? `Waiting ${waitLabel(r.needs_staff_since, now)}` : late ? `Waiting ${waitLabel(r.last_inbound_at, now)}` : timeAgo(r.last_message_at, now)}
          </span>
        </span>
        <span className="flex items-center gap-2 text-xs">
          <span className={cn("min-w-0 flex-1 truncate", trip ? "font-semibold text-brand-darker" : "text-subtle")}>{kind ?? (trip || "No trip yet")}</span>
          {r.status === "closed" ? <span className="shrink-0 font-semibold text-subtle">Closed</span> : null}
          {staff ? <span className="max-w-[45%] shrink-0 truncate font-semibold text-body" title={`${staff} is answering`}>{staff}</span> : lead ? <span className="max-w-[45%] shrink-0 truncate text-muted" title={`${lead}'s lead, the bot is answering`}>{lead}</span> : null}
        </span>
        <span className="mt-0.5 flex items-center gap-2">
          <span className={cn("min-w-0 flex-1 truncate text-[13px]", unread || r.needs_staff ? "text-ink" : "text-muted")}>{from}{preview}</span>
          {unread ? <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-brand" role="img" aria-label="New message" /> : null}
        </span>
      </span>
    </button>
  );
}
