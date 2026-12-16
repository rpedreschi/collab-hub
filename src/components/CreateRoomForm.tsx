"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

const USE_CASES = [
  { key: "dinner", label: "🍝 Dinner" },
  { key: "movie", label: "🎬 Movie" },
  { key: "weekend", label: "🏕️ Weekend plans" },
  { key: "purchase", label: "🛋️ Something to buy" },
  { key: "other", label: "✨ Something else" },
];

function Choice<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; hint: string }[];
}) {
  return (
    <div className="grid gap-2">
      {options.map((o) => (
        <button
          type="button"
          key={o.value}
          onClick={() => onChange(o.value)}
          className={`rounded-xl border p-3 text-left ${
            value === o.value ? "border-stone-900 bg-stone-50 ring-1 ring-stone-900" : "border-stone-300 bg-white"
          }`}
        >
          <div className="font-medium">{o.label}</div>
          <div className="text-sm text-stone-500">{o.hint}</div>
        </button>
      ))}
    </div>
  );
}

export function CreateRoomForm({ defaultName }: { defaultName: string }) {
  const router = useRouter();
  const [useCase, setUseCase] = useState("dinner");
  const [title, setTitle] = useState("");
  const [displayName, setDisplayName] = useState(defaultName);
  const [mode, setMode] = useState<"live" | "async">("live");
  const [deadlineHours, setDeadlineHours] = useState(24);
  const [addPolicy, setAddPolicy] = useState<"direct" | "nominate">("direct");
  const [optionsSource, setOptionsSource] = useState<"fill" | "ai_all">("fill");
  const [emails, setEmails] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const invites = emails
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((email) => ({ email }));
    const res = await fetch("/api/rooms", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title, useCase, displayName, mode, deadlineHours, addPolicy, optionsSource, invites }),
    });
    const body = await res.json();
    setBusy(false);
    if (!res.ok) return setErr(body.error ?? "Couldn't create the room.");
    router.push(`/rooms/${body.id}?new=1${body.unsent ? `&unsent=${body.unsent}` : ""}`);
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <h1 className="text-2xl font-semibold">New decision</h1>

      <section className="space-y-2">
        <span className="label">What kind of decision?</span>
        <div className="flex flex-wrap gap-2">
          {USE_CASES.map((u) => (
            <button
              type="button"
              key={u.key}
              onClick={() => setUseCase(u.key)}
              className={`rounded-full border px-3 py-2 text-sm ${
                useCase === u.key ? "border-stone-900 bg-stone-900 text-white" : "border-stone-300 bg-white"
              }`}
            >
              {u.label}
            </button>
          ))}
          <button
            type="button"
            disabled
            aria-disabled="true"
            title="Coming soon"
            className="cursor-not-allowed rounded-full border border-dashed border-stone-300 px-3 py-2 text-sm text-stone-400"
          >
            🗳️ Elections and voting: coming soon
          </button>
        </div>
      </section>

      <section className="space-y-3">
        <div>
          <label className="label" htmlFor="title">
            Name it
          </label>
          <input
            id="title"
            className="input"
            required
            maxLength={200}
            placeholder="Where should we eat Friday?"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
        <div>
          <label className="label" htmlFor="me">
            Your name
          </label>
          <input
            id="me"
            className="input"
            required
            maxLength={60}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
          />
        </div>
      </section>

      <section className="space-y-2">
        <span className="label">How will you decide?</span>
        <Choice
          value={mode}
          onChange={setMode}
          options={[
            { value: "live", label: "Live", hint: "Everyone's around now. Moves on as soon as all have answered." },
            { value: "async", label: "Over time", hint: "Each step has a deadline. Moves on with whoever answered." },
          ]}
        />
        {mode === "async" && (
          <div className="flex items-center gap-2 pt-1">
            <label htmlFor="hours" className="text-sm text-stone-700">
              Hours per step
            </label>
            <input
              id="hours"
              type="number"
              min={1}
              max={720}
              className="input w-24"
              value={deadlineHours}
              onChange={(e) => setDeadlineHours(Number(e.target.value) || 24)}
            />
          </div>
        )}
      </section>

      <section className="space-y-2">
        <span className="label">Where do options come from?</span>
        <Choice
          value={optionsSource}
          onChange={setOptionsSource}
          options={[
            { value: "fill", label: "We add, AI fills in", hint: "Everyone suggests options; the AI adds 2 to 4 more." },
            { value: "ai_all", label: "AI suggests them all", hint: "Skip suggesting; the AI proposes 5 to 7 options." },
          ]}
        />
      </section>

      <section className="space-y-2">
        <span className="label">Adding people later</span>
        <Choice
          value={addPolicy}
          onChange={setAddPolicy}
          options={[
            { value: "direct", label: "Anyone can invite", hint: "Any member can bring someone in." },
            { value: "nominate", label: "Nominate and vote", hint: "Others vote; if split, the AI advises and the nominator decides." },
          ]}
        />
      </section>

      <section className="space-y-2">
        <label className="label" htmlFor="emails">
          Invite by email (optional)
        </label>
        <textarea
          id="emails"
          className="input min-h-20"
          placeholder="andy@example.com"
          value={emails}
          onChange={(e) => setEmails(e.target.value)}
        />
        <p className="text-sm text-stone-500">You&apos;ll also get a link to share in any chat.</p>
      </section>

      {err && <p className="text-sm text-red-600">{err}</p>}
      <button className="btn-primary w-full" disabled={busy}>
        {busy ? "Creating…" : "Create room"}
      </button>
    </form>
  );
}
