// Web push for this device: one place for the settings screen and the phone's first-run prompt.
import type { SupabaseClient } from "@supabase/supabase-js";

export type PushState = "unknown" | "unsupported" | "ios_install" | "denied" | "off" | "on" | "no_key";

function urlB64ToUint8Array(b64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** Opened from the home-screen icon (no browser bar). */
export function isInstalled(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches || !!(navigator as unknown as { standalone?: boolean }).standalone;
}
export const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);

export async function pushState(): Promise<PushState> {
  // iOS only allows web push for an app added to the home screen.
  if (isIos() && !isInstalled()) return "ios_install";
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  return sub ? "on" : "off";
}

/** Asks permission and registers this device. Returns the new state and an error message, if any. */
export async function enablePush(sb: SupabaseClient, me: { company_id: string; member_id: string }): Promise<{ state: PushState; error?: string }> {
  const { data: key } = await sb.rpc("rpc_push_public_key");
  if (!key) return { state: "no_key" };
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return { state: "denied" };
  const reg = await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8Array(key as string) });
  const j = sub.toJSON();
  const { error } = await sb.from("push_subscriptions").upsert({
    company_id: me.company_id, member_id: me.member_id, endpoint: j.endpoint!, p256dh: j.keys!.p256dh, auth: j.keys!.auth, user_agent: navigator.userAgent,
  }, { onConflict: "endpoint" });
  return { state: error ? "off" : "on", error: error?.message };
}
