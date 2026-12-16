"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export function LoginForm({ next = "/" }: { next?: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const supabase = createClient();
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo: `${location.origin}/auth/confirm?next=${encodeURIComponent(next)}` },
    });
    setBusy(false);
    if (error) setErr(friendly(error));
    else setSent(true);
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const supabase = createClient();
    const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: "email" });
    setBusy(false);
    if (error) setErr(error.message);
    else router.replace(next);
    router.refresh();
  }

  if (sent)
    return (
      <form onSubmit={verify} className="card space-y-3">
        <p className="text-stone-700">
          Check <b>{email}</b> and tap the sign-in link. Open it on this device, in this browser.
        </p>
        <p className="text-sm text-stone-500">If your email shows a 6-digit code instead, enter it here.</p>
        <input
          className="input tracking-widest"
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="6-digit code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        {err && <p className="text-sm text-red-600">{err}</p>}
        <button className="btn-primary w-full" disabled={busy || code.trim().length < 6}>
          Sign in
        </button>
        <button type="button" className="text-sm text-stone-500 underline" onClick={() => setSent(false)}>
          Use a different email
        </button>
      </form>
    );

  return (
    <form onSubmit={send} className="card space-y-3">
      <label className="label" htmlFor="email">
        Your email
      </label>
      <input
        id="email"
        className="input"
        type="email"
        autoComplete="email"
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="you@example.com"
      />
      {err && <p className="text-sm text-red-600">{err}</p>}
      <button className="btn-primary w-full" disabled={busy}>
        {busy ? "Sending…" : "Email me a sign-in link"}
      </button>
    </form>
  );
}

/** Turn Supabase auth errors into plain language. */
function friendly(error: { message: string; status?: number; code?: string }): string {
  const m = error.message.toLowerCase();
  if (error.status === 429 || error.code === "over_email_send_rate_limit" || m.includes("rate limit"))
    return "Too many sign-in emails were sent recently. Please wait a few minutes and try once more.";
  if (m.includes("invalid") && m.includes("email")) return "That email address doesn't look right.";
  return error.message;
}
