import type { Metadata } from "next";
import { hashShareToken, maskPhone, maskSensitive } from "@/lib/share";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
// A private link: search engines must not list it, and the address must not leak to other sites.
export const metadata: Metadata = { title: "Shared chat · MTB Inbox", robots: { index: false, follow: false }, referrer: "no-referrer" };

interface Msg { id: string; direction: string; sender_type: string; type: string; body: string | null; created_at: string; media_filename: string | null; is_internal_note: boolean; meta: Record<string, unknown> | null }

const TZ = "Asia/Kuala_Lumpur";
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { timeZone: TZ, weekday: "short", day: "numeric", month: "short", year: "numeric" });
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const KIND: Record<string, string> = { image: "Photo", video: "Video", audio: "Voice message", document: "Document", sticker: "Sticker", location: "Location" };

function Gone({ why }: { why: string }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-2 p-6 text-center">
      <h1 className="text-xl font-bold">This link no longer works</h1>
      <p className="text-sm text-muted">{why} Ask the person who sent it for a new one.</p>
    </main>
  );
}

/** A chat, read-only, for someone outside MTB Inbox. No sign-in: the long secret in the address is the key. */
export default async function SharedChat({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const admin = supabaseAdmin();
  const { data: share } = await admin.from("conversation_shares").select("id, conversation_id, expires_at, revoked_at, views, created_by:members(display_name)")
    .eq("token_hash", hashShareToken(token)).maybeSingle();
  if (!share) return <Gone why="It is not a valid link." />;
  if (share.revoked_at) return <Gone why="It was switched off." />;
  if (new Date(share.expires_at) < new Date()) return <Gone why="It has expired." />;

  const [{ data: conv }, { data: rows }] = await Promise.all([
    admin.from("conversations").select("id, needs_staff, needs_staff_reason, contact:contacts(name, wa_id), agent:agents(name, destination), team:teams(name)").eq("id", share.conversation_id).maybeSingle(),
    admin.from("messages").select("id, direction, sender_type, type, body, created_at, media_filename, is_internal_note, meta, sender:members(display_name), agent:agents!messages_sender_agent_id_fkey(name)")
      .eq("conversation_id", share.conversation_id).order("created_at", { ascending: true }).limit(600),
  ]);
  if (!conv) return <Gone why="The chat was removed." />;
  await admin.from("conversation_shares").update({ views: (share.views ?? 0) + 1, last_viewed_at: new Date().toISOString() }).eq("id", share.id);

  const contact = conv.contact as unknown as { name: string | null; wa_id: string };
  // Staff notes and the bot's working steps stay inside MTB Inbox; the reader sees what the customer saw, and why the chat went to staff.
  const msgs = ((rows ?? []) as unknown as (Msg & { sender: { display_name: string } | null; agent: { name: string } | null })[])
    .filter((m) => !m.is_internal_note && m.type !== "tool" && m.type !== "note" && (m.type !== "event" || m.meta?.kind === "needs_staff" || m.meta?.kind === "handover"));
  // A day heading before the first message of each day.
  const days = msgs.map((m) => day(m.created_at));
  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col bg-chat-bg">
      <header className="sticky top-0 z-10 border-b border-line bg-white px-4 py-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">MTB Inbox · shared chat, read only</p>
        <h1 className="text-lg font-bold">{contact?.name ?? "Customer"} <span className="text-sm font-normal text-muted">{maskPhone(contact?.wa_id ?? "")}</span></h1>
        <p className="text-xs text-muted">
          {[(conv.agent as unknown as { destination?: string } | null)?.destination, (conv.team as unknown as { name?: string } | null)?.name ? `${(conv.team as unknown as { name: string }).name} team` : ""].filter(Boolean).join(" · ")}
          {(share.created_by as unknown as { display_name?: string } | null)?.display_name ? ` · shared by ${(share.created_by as unknown as { display_name: string }).display_name}` : ""} · link ends {day(share.expires_at)}
        </p>
        {conv.needs_staff && conv.needs_staff_reason ? <p className="mt-1.5 rounded-lg bg-[#FFF8E1] px-2.5 py-1.5 text-[13px] text-[#713B12]"><strong>Waiting for staff:</strong> {conv.needs_staff_reason}</p> : null}
      </header>
      <div className="flex flex-1 flex-col gap-2 p-4">
        {msgs.length === 0 ? <p className="py-10 text-center text-sm text-muted">No messages in this chat.</p> : null}
        {msgs.map((m, i) => {
          const d = days[i];
          const sep = i === 0 || days[i - 1] !== d;
          const inbound = m.direction === "in";
          const text = maskSensitive((m.body ?? "").replace(/^\*[^*\n]+\*\n/, ""));
          const who = inbound ? "" : m.sender_type === "ai" ? `${m.agent?.name ?? "Bot"} (AI)` : m.sender_type === "staff" ? m.sender?.display_name ?? "Staff" : "";
          return (
            <div key={m.id} className="contents">
              {sep ? <p className="self-center rounded-md bg-white px-2.5 py-1 text-xs text-muted">{d}</p> : null}
              {m.type === "event" ? (
                <p className="self-stretch rounded-lg border border-[#F0C36D] bg-[#FFF8E1] px-3 py-2 text-[13px] text-[#713B12]">{text} <span className="text-[11px] opacity-70">{time(m.created_at)}</span></p>
              ) : (
                <div className={`flex max-w-[88%] flex-col gap-0.5 ${inbound ? "self-start" : "items-end self-end"}`}>
                  {who ? <span className="text-[11px] font-semibold text-muted">{who}</span> : null}
                  <div className={`rounded-[10px] px-3 py-2 text-sm leading-normal ${inbound ? "bg-white" : "bg-bubble-out"}`}>
                    {KIND[m.type] ? <p className="text-[13px] italic text-muted">[{KIND[m.type]}{m.media_filename ? `: ${m.media_filename}` : ""}, not included in a shared link]</p> : null}
                    {text ? <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</p> : null}
                    <p className="mt-0.5 text-right text-[11px] text-muted">{time(m.created_at)}</p>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <footer className="border-t border-line bg-white px-4 py-3 text-center text-xs text-muted">
        Read only. Identity and card numbers are hidden, and photos and files are not included. Please do not forward this link.
      </footer>
    </main>
  );
}
