"use client";
import type { RealtimeChannel, RealtimeChannelOptions, SupabaseClient } from "@supabase/supabase-js";

let n = 0;

/**
 * A live connection that does not quietly go stale. It opens only once the sign-in is known (a screen that connected
 * earlier was treated as a guest and got nothing), and `refresh` reads the data again whenever something may have been
 * missed: each time the connection is (re)made, when the screen comes back into view, when the internet returns, and
 * every `everyMs` while the screen is open. Returns the clean-up.
 */
export function live(sb: SupabaseClient, topic: string, o: {
  listen: (ch: RealtimeChannel) => RealtimeChannel;
  /** full is false for the regular check, true when updates may really have been missed. */
  refresh: (full: boolean) => void;
  onReady?: (ch: RealtimeChannel) => void;
  everyMs?: number;
  options?: RealtimeChannelOptions;
  /** The same topic on every device: needed for presence ("who is viewing"). */
  shared?: boolean;
}): () => void {
  let ch: RealtimeChannel | null = null;
  let over = false, last = 0;
  const catchUp = (full = true) => {
    if (over || document.visibilityState !== "visible" || Date.now() - last < 1500) return;
    last = Date.now();
    o.refresh(full);
  };
  const wake = () => catchUp();
  (async () => {
    const { data } = await sb.auth.getSession();
    if (over || !data.session) return;
    await sb.realtime.setAuth();
    if (over) return;
    // A shared topic that is still closing (the same chat opened again) is closed properly first.
    const old = o.shared ? sb.getChannels().find((c) => c.topic === `realtime:${topic}`) : null;
    if (old) await sb.removeChannel(old);
    if (over) return;
    // A topic still closing would be handed back dead, so every opening gets its own name unless devices must share it.
    ch = o.listen(sb.channel(o.shared ? topic : `${topic}-${++n}`, o.options)).subscribe((status) => {
      if (over || status !== "SUBSCRIBED") return;
      o.onReady?.(ch!);
      catchUp();
    });
  })().catch((e) => console.error("live", topic, e));
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("online", wake);
  window.addEventListener("focus", wake);
  const t = setInterval(() => catchUp(false), o.everyMs ?? 60_000);
  return () => {
    over = true;
    clearInterval(t);
    document.removeEventListener("visibilitychange", wake);
    window.removeEventListener("online", wake);
    window.removeEventListener("focus", wake);
    if (ch) sb.removeChannel(ch);
  };
}
