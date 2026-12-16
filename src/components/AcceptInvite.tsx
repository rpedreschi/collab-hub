"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

export function AcceptInvite({ token, defaultName }: { token: string; defaultName: string }) {
  const router = useRouter();
  const [name, setName] = useState(defaultName);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function join(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const res = await fetch(`/api/invites/${token}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: name }),
    });
    const body = await res.json();
    setBusy(false);
    if (!res.ok) return setErr(body.error ?? "Couldn't join.");
    router.replace(`/rooms/${body.roomId}`);
  }

  return (
    <form onSubmit={join} className="card space-y-3">
      <label className="label" htmlFor="name">
        Your name, as others will see it
      </label>
      <input id="name" className="input" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
      {err && <p className="text-sm text-red-600">{err}</p>}
      <button className="btn-primary w-full" disabled={busy}>
        {busy ? "Joining…" : "Join"}
      </button>
    </form>
  );
}
