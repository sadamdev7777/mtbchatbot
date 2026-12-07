"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useMe } from "@/components/shell/me-context";
import { useDirectory } from "@/lib/directory";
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
  const router = useRouter();
  const pathname = usePathname();
  const selected = params.get("c");
  // The tab is in the address (?tab=needs) so the phone's bottom bar and links can open a tab directly.
  const tab = (params.get("tab") as InboxTab) ?? (me.role === "owner" || me.role === "admin" ? "all" : "mine");
  function setTab(t: InboxTab) {
    const sp = new URLSearchParams(params.toString());
    sp.set("tab", t);
    router.replace(`${pathname}?${sp.toString()}`, { scroll: false });
  }

  // Phone: opening a chat is a step in the history, so the system Back gesture (edge swipe on iPhone, Back on
  // Android) returns to the list. A chat opened from a link or an alert has no list behind it; Back then goes to the list directly.
  const pushed = useRef(false);
  const selectedNow = useRef(selected);
  useEffect(() => { selectedNow.current = selected; if (!selected) pushed.current = false; }, [selected]);
  function select(id: string | null) {
    const sp = new URLSearchParams(params.toString());
    if (id) sp.set("c", id); else sp.delete("c");
    const url = `${pathname}?${sp.toString()}`;
    const phone = typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;
    if (id && !selected && phone) { pushed.current = true; router.push(url, { scroll: false }); return; }
    if (!id && pushed.current) { pushed.current = false; router.back(); return; }
    router.replace(url, { scroll: false });
  }

  // Our own swipe from the left edge, for phones where the system gesture does not reach the app. The chat follows
  // the finger; letting go past a third of the screen goes back. It waits a moment first so that a system
  // gesture that did work is not followed by a second step back.
  const pane = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; dx: number } | null>(null);
  function touchStart(e: React.TouchEvent) {
    const t = e.touches[0];
    drag.current = selected && t.clientX <= 28 && window.matchMedia("(max-width: 767px)").matches ? { x: t.clientX, y: t.clientY, dx: 0 } : null;
  }
  function touchMove(e: React.TouchEvent) {
    const d = drag.current;
    if (!d) return;
    const t = e.touches[0];
    if (Math.abs(t.clientY - d.y) > 60 && d.dx < 40) { drag.current = null; if (pane.current) pane.current.style.transform = ""; return; }
    d.dx = Math.max(0, t.clientX - d.x);
    if (pane.current) { pane.current.style.transition = "none"; pane.current.style.transform = `translateX(${d.dx}px)`; }
  }
  function touchEnd() {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const go = d.dx > Math.min(140, window.innerWidth / 3);
    if (pane.current) { pane.current.style.transition = "transform 160ms ease-out"; pane.current.style.transform = ""; }
    const open = selected;
    if (go) setTimeout(() => { if (selectedNow.current === open) select(null); }, 250);
  }

  if (!dir) return <div className="p-8 text-sm text-muted">Loading inbox…</div>;
  return (
    <div className="flex h-[calc(100dvh-3.5rem-env(safe-area-inset-bottom)-env(safe-area-inset-top))] min-h-0 md:h-dvh">
      <div className={cn("w-full min-w-0 md:w-[340px] md:shrink-0", selected ? "hidden md:block" : "block")}>
        <ChatList dir={dir} selected={selected} onSelect={select} tab={tab} setTab={setTab} />
      </div>
      {/* Phone: an open chat covers the whole screen (menu included), like a messaging app. */}
      <div ref={pane} onTouchStart={touchStart} onTouchMove={touchMove} onTouchEnd={touchEnd} onTouchCancel={touchEnd} className={cn("min-w-0 flex-1", selected ? "fixed inset-0 z-50 flex overflow-hidden bg-white pt-[env(safe-area-inset-top)] md:static md:z-auto md:overflow-visible md:pt-0" : "hidden md:flex")}>
        {selected ? <ConversationView key={selected} id={selected} dir={dir} flags={flags} onBack={() => select(null)} />
          : <div className="flex flex-1 items-center justify-center bg-canvas text-sm text-muted">Choose a chat on the left.</div>}
      </div>
    </div>
  );
}
