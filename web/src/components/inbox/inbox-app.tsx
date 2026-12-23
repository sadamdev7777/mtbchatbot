"use client";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useMe } from "@/components/shell/me-context";
import { useDirectory } from "@/lib/directory";
import { shallow } from "@/lib/shallow";
import { supabaseBrowser } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { ChatList, type InboxTab } from "./chat-list";
import { ConversationView } from "./conversation";

export function useIntegrationFlags(): Record<string, string> {
  const [flags, setFlags] = useState<Record<string, string>>({});
  useEffect(() => {
    supabaseBrowser().rpc("rpc_integration_flags").then(({ data }) => setFlags((data ?? {}) as Record<string, string>));
  }, []);
  return flags;
}

export function InboxApp() {
  const me = useMe();
  const dir = useDirectory();
  const flags = useIntegrationFlags();
  const params = useSearchParams();
  const pathname = usePathname();
  const selected = params.get("c");
  // The tab is in the address (?tab=needs) so the phone's bottom bar and links can open a tab directly.
  const tab = (params.get("tab") as InboxTab) ?? (me.role === "owner" || me.role === "admin" ? "all" : "mine");
  function setTab(t: InboxTab) {
    const sp = new URLSearchParams(params.toString());
    sp.set("tab", t);
    shallow(`${pathname}?${sp.toString()}`);
  }

  // Phone: opening a chat is a step in the history, so the system Back gesture (edge swipe on iPhone, Back on
  // Android) returns to the list. A chat opened from a link or an alert has no list behind it; Back then goes to the list directly.
  const pushed = useRef(false);
  useEffect(() => { if (!selected) pushed.current = false; }, [selected]);
  function select(id: string | null) {
    const sp = new URLSearchParams(params.toString());
    if (id) sp.set("c", id); else sp.delete("c");
    const url = `${pathname}?${sp.toString()}`;
    const phone = typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;
    if (id && !selected && phone) { pushed.current = true; shallow(url, "push"); return; }
    if (!id && pushed.current) { pushed.current = false; window.history.back(); return; }
    shallow(url);
  }

  if (!dir) return <div className="p-8 text-sm text-muted">Loading inbox…</div>;
  return (
    <div className="flex h-[calc(100dvh-3.5rem-env(safe-area-inset-bottom)-env(safe-area-inset-top))] min-h-0 md:h-dvh">
      <div className={cn("w-full min-w-0 md:w-[270px] md:shrink-0 lg:w-[340px]", selected ? "hidden md:block" : "block")}>
        <ChatList dir={dir} selected={selected} onSelect={select} tab={tab} setTab={setTab} />
      </div>
      {/* Phone: an open chat covers the whole screen (menu included), like a messaging app. */}
      <div className={cn("min-w-0 flex-1", selected ? "fixed inset-0 z-50 flex overflow-hidden bg-white pt-[env(safe-area-inset-top)] md:static md:z-auto md:overflow-visible md:pt-0" : "hidden md:flex")}>
        {selected ? <ConversationView key={selected} id={selected} dir={dir} flags={flags} onBack={() => select(null)} />
          : <div className="flex flex-1 items-center justify-center bg-canvas text-sm text-muted">Choose a chat on the left.</div>}
      </div>
    </div>
  );
}
