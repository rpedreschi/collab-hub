"use client";
import { useState } from "react";
import type { RoomState } from "@/lib/state";
import { METHOD_LABEL } from "@/lib/types";
import { AttributedText } from "./Attribution";
import type { Action } from "./useRoom";

type Act = (a: Action) => Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string }>;

/** Shown at the top of a new round: what it's about and who started it. */
export function RoundBanner({ s }: { s: RoomState }) {
  const r = s.outputs.round?.payload;
  if (s.room.round < 2 || !r) return null;
  const by = r.startedBy === s.me.id ? "You" : r.startedByName;
  if (r.mode === "restart") {
    return (
      <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
        <b>Round {r.round}: starting over.</b> {by} went back to the beginning. Earlier rounds are saved at the bottom of
        this page.
      </div>
    );
  }
  return (
    <div className="space-y-2 rounded-xl bg-violet-50 p-3 text-sm text-violet-900">
      <div>
        <b>Round {r.round}: narrowing it down.</b> {by} carried these forward:
      </div>
      <div className="flex flex-wrap gap-1">
        {r.shortlist.map((o) => (
          <span key={o.id} className="rounded-full bg-white px-2 py-0.5 text-xs">
            {o.text}
          </span>
        ))}
      </div>
      {r.question && (
        <div>
          <b>This round:</b> {r.question}
        </div>
      )}
      {r.segments.length > 0 && <AttributedText segments={r.segments} members={s.members} />}
    </div>
  );
}

/**
 * "Not there yet?" Two ways to keep going: narrow down from a shortlist, or
 * go back to the beginning. Original members only.
 */
export function AnotherRound({ s, act }: { s: RoomState; act: Act }) {
  const vetoed = (id: string) => s.reactions.some((r) => r.option_id === id && r.value === "no");
  const loved = (id: string) => s.reactions.some((r) => r.option_id === id && r.value === "love");
  const suggested = [
    ...(s.room.result?.optionId ? [s.room.result.optionId] : []),
    ...(s.outputs.discussion?.payload.agree ?? []),
    ...s.options.filter((o) => loved(o.id) && !vetoed(o.id)).map((o) => o.id),
  ];
  const [open, setOpen] = useState<"narrow" | "restart" | null>(null);
  const [sel, setSel] = useState<string[]>([...new Set(suggested)].slice(0, 4));
  const [busy, setBusy] = useState(false);
  if (s.me.role === "tiebreaker") return null;

  const go = async (a: Action) => {
    setBusy(true);
    const r = await act(a);
    setBusy(false);
    if (r.ok) setOpen(null);
  };

  return (
    <section className="card space-y-3">
      <div>
        <h3 className="font-semibold">Not there yet?</h3>
        <p className="text-sm text-stone-600">Everyone in the room keeps going together. Earlier rounds are kept.</p>
      </div>

      {open !== "narrow" ? (
        <button className="btn-secondary w-full" onClick={() => setOpen("narrow")}>
          Narrow it down: another round
        </button>
      ) : (
        <div className="space-y-2 rounded-xl border border-stone-200 p-3">
          <div className="text-sm text-stone-700">
            Pick what to carry forward. The AI asks a sharper question and suggests specific choices within these.
          </div>
          <ul className="space-y-1">
            {s.options.map((o) => (
              <li key={o.id}>
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={sel.includes(o.id)}
                    onChange={(e) => setSel(e.target.checked ? [...sel, o.id] : sel.filter((x) => x !== o.id))}
                  />
                  <span className={vetoed(o.id) ? "text-stone-400" : ""}>{o.text}</span>
                </label>
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <button
              className="btn-primary flex-1"
              disabled={busy || sel.length === 0}
              onClick={() => go({ type: "narrow", optionIds: sel })}
            >
              {busy ? "Starting…" : `Start round ${s.room.round + 1}`}
            </button>
            <button className="btn-secondary px-4" onClick={() => setOpen(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {open !== "restart" ? (
        <button className="w-full text-sm text-stone-500 underline" onClick={() => setOpen("restart")}>
          Start over from the beginning
        </button>
      ) : (
        <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <div>
            Everyone writes what matters to them again, then you get fresh options. This round&apos;s options and
            reactions stay saved below.
          </div>
          <div className="flex gap-2">
            <button className="btn-primary flex-1" disabled={busy} onClick={() => go({ type: "restart" })}>
              {busy ? "Starting…" : "Yes, start over"}
            </button>
            <button className="btn-secondary px-4" onClick={() => setOpen(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

/** Earlier rounds, collapsed. */
export function RoundHistory({ s }: { s: RoomState }) {
  const [open, setOpen] = useState(false);
  if (s.history.length === 0) return null;
  return (
    <section className="card space-y-2">
      <button className="flex w-full items-center justify-between font-semibold" onClick={() => setOpen(!open)}>
        <span>Earlier rounds ({s.history.length})</span>
        <span className="text-sm text-stone-400">{open ? "Hide" : "Show"}</span>
      </button>
      {open && (
        <ol className="space-y-3">
          {s.history.map((h) => {
            const decided = h.result ? h.options.find((o) => o.id === h.result!.optionId) : undefined;
            return (
              <li key={h.round} className="space-y-1 border-t border-stone-100 pt-2 text-sm">
                <div className="font-medium">
                  Round {h.round}
                  {h.start?.mode === "narrow" && h.start.question ? `: ${h.start.question}` : ""}
                </div>
                {decided && h.result && (
                  <div className="text-stone-700">
                    Landed on <b>{decided.text}</b> ({METHOD_LABEL[h.result.method].toLowerCase()})
                  </div>
                )}
                {h.options.length > 0 && (
                  <div className="text-stone-500">Options: {h.options.map((o) => o.text).join(" · ")}</div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
