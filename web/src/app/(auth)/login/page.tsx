"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { supabaseBrowser } from "@/lib/supabase/client";
import { homeFor, type Role } from "@/lib/roles";

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(params.get("error") === "no_access" ? "Your account has no access. Ask your admin." : "");
  const [busy, setBusy] = useState(false);
  const [remember, setRemember] = useState(true);
  const [show, setShow] = useState(false);
  const next = params.get("next");

  // Already signed in (for example after pressing Back, or reopening the app on this page): go straight in.
  // Otherwise make sure the form is usable again; a page restored from the back cache can come back mid-"Logging in…".
  const resume = useCallback(async () => {
    const sb = supabaseBrowser();
    const { data } = await sb.auth.getSession();
    if (data.session) {
      const { data: state } = await sb.rpc("rpc_login_state");
      if (state && state.status !== "disabled" && !state.needs_2fa) {
        window.location.replace(next ?? homeFor(state.role as Role));
        return;
      }
    }
    setBusy(false);
  }, [next]);
  useEffect(() => {
    try { const saved = localStorage.getItem("mtb_login_email"); if (saved) setEmail(saved); } catch { /* private mode */ }
    resume();
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) resume(); };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, [resume]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const sb = supabaseBrowser();
    // Only the email is kept on the device. The password is left to the phone's own password manager.
    try { if (remember) localStorage.setItem("mtb_login_email", email.trim()); else localStorage.removeItem("mtb_login_email"); } catch { /* private mode */ }
    const { error: err } = await sb.auth.signInWithPassword({ email: email.trim(), password });
    if (err) {
      setError("Wrong email or password.");
      setBusy(false);
      return;
    }
    const { data: state } = await sb.rpc("rpc_login_state");
    if (!state || state.status === "disabled") {
      await sb.auth.signOut();
      setError("Your account has no access. Ask your admin.");
      setBusy(false);
      return;
    }
    if (state.needs_2fa) {
      router.replace(`/login/verify${next ? `?next=${encodeURIComponent(next)}` : ""}`);
      return;
    }
    // replace, not assign: the login page must not stay behind the app in the Back history.
    window.location.replace(next ?? homeFor(state.role as Role));
  }

  return (
    <form aria-label="Log in" onSubmit={submit} className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-bold text-ink">Log in</h1>
        <p className="mt-1 text-sm text-muted">Use the account your admin invited.</p>
      </div>
      <Field label="Email" htmlFor="email">
        <Input id="email" name="email" type="email" inputMode="email" autoCapitalize="none" autoCorrect="off" autoComplete="username" required placeholder="name@muslimtravelbug.com" value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      <Field label="Password" htmlFor="pw">
        <div className="relative">
          <Input id="pw" name="password" type={show ? "text" : "password"} autoComplete="current-password" required placeholder="••••••••" className="pr-16" value={password} onChange={(e) => setPassword(e.target.value)} />
          <button type="button" aria-pressed={show} onClick={() => setShow(!show)} className="absolute inset-y-0 right-1 px-3 text-[13px] font-semibold text-brand">{show ? "Hide" : "Show"}</button>
        </div>
      </Field>
      <label className="flex items-center gap-2 text-sm text-body">
        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />Remember my email on this device
      </label>
      {error ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
      <Button type="submit" size="lg" disabled={busy}>{busy ? "Logging in…" : "Log in"}</Button>
      <p className="text-xs text-muted"><strong className="font-semibold text-body">Forgot your password?</strong> Ask your owner or admin to set a new one for you in Settings › Staff › Edit. No reset email is sent.</p>
      <p className="text-xs text-muted">New staff? Ask your admin to add you in Settings › Staff.</p>
      <p className="text-xs text-muted">You stay signed in on this device until you log out. To have the password filled in for you, let your phone or browser save it when it asks.</p>
    </form>
  );
}

export default function LoginPage() {
  return <Suspense><LoginForm /></Suspense>;
}
