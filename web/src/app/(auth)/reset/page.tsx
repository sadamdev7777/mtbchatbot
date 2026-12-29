"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { MIN_PASSWORD, passwordError } from "@/lib/password";
import { homeFor, type Role } from "@/lib/roles";
import { supabaseBrowser } from "@/lib/supabase/client";

/** Opened from the reset email. The token is used on a button press, so mail scanners and link previews cannot use it up. */
export default function ResetPasswordPage() {
  const [step, setStep] = useState<"loading" | "link" | "form" | "bad">("loading");
  const [token, setToken] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("token_hash") ?? "";
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setToken(t); setStep(t ? "link" : "bad");
  }, []);

  async function begin() {
    setBusy(true);
    const { error: e } = await supabaseBrowser().auth.verifyOtp({ token_hash: token, type: "recovery" });
    history.replaceState(null, "", window.location.pathname);
    setBusy(false);
    setStep(e ? "bad" : "form");
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pw.length < MIN_PASSWORD) return setError(`Use at least ${MIN_PASSWORD} characters.`);
    if (pw !== pw2) return setError("Passwords do not match.");
    setBusy(true); setError("");
    const sb = supabaseBrowser();
    const { error: err } = await sb.auth.updateUser({ password: pw });
    if (err) { setError(passwordError(err.message)); setBusy(false); return; }
    // Whoever knew the old password is signed out everywhere else.
    await sb.auth.signOut({ scope: "others" });
    const { data: state } = await sb.rpc("rpc_login_state");
    if (!state || state.status === "disabled") { await sb.auth.signOut(); window.location.replace("/login?error=no_access"); return; }
    window.location.replace(state.needs_2fa ? "/login/verify" : homeFor(state.role as Role));
  }

  if (step === "loading") return <p className="text-sm text-muted">Checking your link…</p>;
  if (step === "bad") return (
    <div className="flex flex-col gap-4">
      <div role="alert">
        <h1 className="text-xl font-bold text-ink">This link no longer works</h1>
        <p className="mt-1 text-sm text-muted">It was already used or has expired. Ask for a new one.</p>
      </div>
      <Link href="/forgot" className="text-sm font-semibold text-brand">Send a new link</Link>
      <Link href="/login" className="text-sm font-semibold text-brand">Back to log in</Link>
    </div>
  );
  if (step === "link") return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-bold text-ink">Set a new password</h1>
        <p className="mt-1 text-sm text-muted">Continue to choose a new password for MTB Inbox.</p>
      </div>
      <Button size="lg" onClick={begin} disabled={busy}>{busy ? "Checking…" : "Continue"}</Button>
    </div>
  );
  const type = show ? "text" : "password";
  return (
    <form onSubmit={submit} className="flex flex-col gap-4" aria-label="Set a new password">
      <div>
        <h1 className="text-xl font-bold text-ink">Set a new password</h1>
        <p className="mt-1 text-sm text-muted">At least {MIN_PASSWORD} characters. Common passwords such as 12345678 are refused. Three unrelated words and a number work well.</p>
      </div>
      <Field label="New password" htmlFor="pw">
        <div className="relative">
          <Input id="pw" type={type} autoComplete="new-password" className="pr-16" value={pw} onChange={(e) => setPw(e.target.value)} required />
          <button type="button" aria-pressed={show} onClick={() => setShow(!show)} className="absolute inset-y-0 right-1 px-3 text-[13px] font-semibold text-brand">{show ? "Hide" : "Show"}</button>
        </div>
      </Field>
      <Field label="Repeat password" htmlFor="pw2"><Input id="pw2" type={type} autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} required /></Field>
      {error ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
      <Button type="submit" size="lg" disabled={busy}>{busy ? "Saving…" : "Save new password"}</Button>
    </form>
  );
}
