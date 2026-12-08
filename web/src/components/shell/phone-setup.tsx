"use client";
import { useEffect, useState } from "react";
import { useMe } from "@/components/shell/me-context";
import { Button } from "@/components/ui/button";
import { enablePush, isInstalled, isIos, pushState } from "@/lib/push";
import { supabaseBrowser } from "@/lib/supabase/client";

type Step = "none" | "install" | "push";
const KEY = "mtb.phoneSetup"; // which steps this person dismissed on this phone

/** Phone only, one step at a time: add the app to the home screen, then turn on alerts. Each can be dismissed for good. */
export function PhoneSetup() {
  const me = useMe();
  const [step, setStep] = useState<Step>("none");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let dismissed: string[] = [];
    try { dismissed = JSON.parse(localStorage.getItem(KEY) ?? "[]"); } catch { /* storage unavailable */ }
    (async () => {
      if (!isInstalled() && !dismissed.includes("install")) return setStep("install");
      if (dismissed.includes("push")) return;
      const s = await pushState().catch(() => "unsupported" as const);
      if (s === "off") setStep("push");
    })();
  }, []);

  function dismiss(which: "install" | "push") {
    try {
      const d: string[] = JSON.parse(localStorage.getItem(KEY) ?? "[]");
      localStorage.setItem(KEY, JSON.stringify([...new Set([...d, which])]));
    } catch { /* storage unavailable */ }
    setStep("none");
  }

  async function turnOn() {
    setBusy(true);
    const r = await enablePush(supabaseBrowser(), me).catch((e) => ({ state: "off" as const, error: (e as Error).message }));
    setBusy(false);
    if (r.state === "on") {
      // Prove it straight away: a test alert should arrive on this phone within a few seconds.
      const { error } = await supabaseBrowser().rpc("rpc_test_push");
      setMsg(error ? "Alerts are on for this phone." : "Alerts are on. A test alert is on its way to this phone now; if it does not arrive, open More and press Test.");
      setTimeout(() => setStep("none"), 7000);
    }
    else setMsg(r.state === "denied" ? "Alerts are blocked for this site. Allow notifications in the phone's settings, then try again." : r.state === "no_key" ? "Push is not set up yet. Ask the owner to connect Web Push in Settings." : r.error ?? "Could not turn alerts on.");
  }

  if (step === "none") return null;
  return (
    <div className="border-b border-line bg-brand-soft px-4 py-3 text-sm md:hidden">
      {step === "install" ? (
        <>
          <p className="font-semibold text-brand-darker">Add MTB Inbox to your home screen</p>
          <p className="mt-0.5 text-body">{isIos() ? "Tap the Share button, then \"Add to Home Screen\"." : "Open the browser menu, then \"Install app\" or \"Add to Home screen\"."} It opens full screen like an app, and alerts work from there.</p>
          <div className="mt-2 flex justify-end"><Button size="sm" variant="ghost" onClick={() => dismiss("install")}>Got it</Button></div>
        </>
      ) : (
        <>
          <p className="font-semibold text-brand-darker">Get an alert when a customer needs you</p>
          <p className="mt-0.5 text-body">This phone will notify you when a chat needs staff, even with the app closed.</p>
          {msg ? <p role="status" className="mt-1 font-semibold">{msg}</p> : null}
          <div className="mt-2 flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => dismiss("push")}>Not now</Button>
            <Button size="sm" onClick={turnOn} disabled={busy}>{busy ? "Turning on…" : "Turn on alerts"}</Button>
          </div>
        </>
      )}
    </div>
  );
}
