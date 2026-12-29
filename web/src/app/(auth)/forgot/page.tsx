"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    // Same saved email as the login page, so it does not have to be typed again.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    try { const saved = localStorage.getItem("mtb_login_email"); if (saved) setEmail(saved); } catch { /* private mode */ }
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      const r = await fetch("/api/auth/forgot", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email }) });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (r.ok) setSent(true); else setError(j.error ?? "Could not send the email. Try again.");
    } catch {
      setError("No connection. Check your internet and try again.");
    }
    setBusy(false);
  }

  const back = <Link href="/login" className="text-center text-sm font-semibold text-brand">Back to log in</Link>;
  if (sent) return (
    <div className="flex flex-col gap-4">
      <div role="status">
        <h1 className="text-xl font-bold text-ink">Check your email</h1>
        <p className="mt-1 text-sm text-muted">If <b className="break-all font-semibold text-body">{email.trim()}</b> is on the staff list, a link to set a new password is on its way. It works once and expires soon.</p>
        <p className="mt-2 text-sm text-muted">Nothing after a few minutes? Look in Spam, or ask your admin.</p>
      </div>
      <Button variant="secondary" size="lg" onClick={() => setSent(false)}>Use another email</Button>
      {back}
    </div>
  );
  return (
    <form aria-label="Forgot password" onSubmit={submit} className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-bold text-ink">Forgot password?</h1>
        <p className="mt-1 text-sm text-muted">Enter the email you log in with. We will send you a link to set a new password.</p>
      </div>
      <Field label="Email" htmlFor="email">
        <Input id="email" name="email" type="email" inputMode="email" autoCapitalize="none" autoCorrect="off" autoComplete="username" required placeholder="name@muslimtravelbug.com" value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      {error ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
      <Button type="submit" size="lg" disabled={busy}>{busy ? "Sending…" : "Send link"}</Button>
      {back}
    </form>
  );
}
