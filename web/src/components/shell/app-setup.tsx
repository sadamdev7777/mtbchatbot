"use client";
import { useEffect, useState } from "react";
import { useMe } from "@/components/shell/me-context";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/misc";
import { enablePush, isInstalled, isIos, pushState, type PushState } from "@/lib/push";
import { supabaseBrowser } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

/** Chrome and Edge on Android fire this when the site can be installed; keeping it lets us offer one tap. */
interface InstallPrompt extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> }

/**
 * The two things that make MTB Inbox behave like an app on a phone: being on the home screen, and
 * alerts when a customer needs staff. Always visible under More, so it can be done at any time.
 */
export function AppSetupCard() {
  const me = useMe();
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [push, setPush] = useState<PushState>("unknown");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setInstalled(isInstalled());
    pushState().then(setPush).catch(() => setPush("unsupported"));
    const onPrompt = (e: Event) => { e.preventDefault(); setPrompt(e as InstallPrompt); };
    const onInstalled = () => { setInstalled(true); setPrompt(null); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => { window.removeEventListener("beforeinstallprompt", onPrompt); window.removeEventListener("appinstalled", onInstalled); };
  }, []);

  async function install() {
    if (!prompt) return;
    await prompt.prompt();
    const { outcome } = await prompt.userChoice;
    if (outcome === "accepted") { setInstalled(true); setPrompt(null); }
  }
  async function turnOn() {
    setBusy(true); setMsg("");
    const r = await enablePush(supabaseBrowser(), me).catch((e) => ({ state: "off" as PushState, error: (e as Error).message }));
    setBusy(false);
    setPush(r.state);
    setMsg(r.state === "on" ? "Alerts are on for this phone." : r.state === "denied" ? "Alerts are blocked for this app. Allow notifications for MTB Inbox in the phone's settings, then try again."
      : r.state === "no_key" ? "Push is not set up yet. Ask the owner to connect Web Push in Settings." : r.error ?? "Could not turn alerts on.");
  }
  async function test() {
    setBusy(true); setMsg("");
    const { error } = await supabaseBrowser().rpc("rpc_test_push");
    setBusy(false);
    setMsg(error ? error.message : "Test sent. It should arrive within a few seconds. Lock the phone or leave the app to see it as a notification.");
  }

  if (installed === null) return null;
  const Dot = ({ on }: { on: boolean }) => <span aria-hidden className={cn("mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full", on ? "bg-success" : "bg-warn")} />;
  return (
    <Card className="flex flex-col divide-y divide-line">
      <div className="flex items-start gap-3 p-4">
        <Dot on={installed} />
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-semibold text-ink">{installed ? "Installed on this phone" : "Add MTB Inbox to your home screen"}</p>
          {installed ? <p className="text-muted">You are using the app from the home screen.</p>
            : prompt ? <p className="text-muted">It opens full screen like an app, without the browser bar.</p>
            : isIos() ? <p className="text-muted">In Safari, tap the <strong>Share</strong> button, then <strong>Add to Home Screen</strong>. Open MTB Inbox from the new icon. On an iPhone, alerts only work from there.</p>
            : <p className="text-muted">Open the browser menu (⋮), then <strong>Install app</strong> or <strong>Add to Home screen</strong>.</p>}
        </div>
        {!installed && prompt ? <Button size="sm" onClick={install}>Install</Button> : null}
      </div>
      <div className="flex items-start gap-3 p-4">
        <Dot on={push === "on"} />
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-semibold text-ink">{push === "on" ? "Alerts are on" : "Alerts when a customer needs you"}</p>
          <p className="text-muted">{push === "on" ? "This phone is told when a chat needs staff, even with the app closed."
            : push === "ios_install" ? "First add the app to the home screen (above) and open it from there."
            : push === "denied" ? "Notifications are blocked for this app. Allow them in the phone's settings."
            : push === "unsupported" ? "This browser cannot show alerts. Use Chrome on Android, or Safari on an iPhone with the app on the home screen."
            : "Get a notification the moment a chat is handed to staff."}</p>
          {msg ? <p role="status" className="mt-1 font-semibold text-body">{msg}</p> : null}
        </div>
        {push === "off" ? <Button size="sm" onClick={turnOn} disabled={busy}>{busy ? "Turning on…" : "Turn on"}</Button>
          : push === "on" ? <Button size="sm" variant="secondary" onClick={test} disabled={busy}>Test</Button> : null}
      </div>
    </Card>
  );
}
