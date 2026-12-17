"use client";
import { useState } from "react";
import type { RoomState } from "@/lib/state";
import type { ReactionValue } from "@/lib/types";
import { Contributions, Dots } from "./Attribution";
import { colorFor } from "./colors";
import { EMOJI, NextUp, ReactButtons, StepHeader } from "./Stages";
import type { Action } from "./useRoom";

type Act = (a: Action) => Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string }>;

/** "What do we need to agree on?": react privately to a few choices for each part. */
export function PartsStage({ s, act }: { s: RoomState; act: Act }) {
  const [mine, setMine] = useState<Record<string, ReactionValue>>(s.mine.partReactions);
  const p = s.outputs.parts?.payload;
  if (!p) return null;
  if (s.me.role === "tiebreaker") return null;

  const react = async (choiceId: string, value: ReactionValue) => {
    const before = mine[choiceId];
    setMine({ ...mine, [choiceId]: value });
    const r = await act({ type: "react_part", choiceId, value });
    if (!r.ok) setMine((m) => ({ ...m, [choiceId]: before }));
  };
  const total = p.parts.reduce((n, part) => n + part.choices.length, 0);
  const answered = Object.keys(mine).filter((id) => p.parts.some((x) => x.choices.some((c) => c.id === id))).length;

  return (
    <div className="space-y-4">
      <div className="card space-y-2">
        <StepHeader s={s} step="parts" title="What do we need to agree on?">
          Before suggesting specific options, settle these first. Tap 👍 Love it, 👌 Fine or 👎 No for each choice.
          &ldquo;Fine&rdquo; on everything means it doesn&apos;t matter to you. 🔒 Nobody sees anyone&apos;s reactions until
          everyone is done.
        </StepHeader>
        <NextUp>everyone&apos;s reactions are shown together, then the AI suggests specific options that fit what you agreed.</NextUp>
        <Contributions contributions={p.contributions} members={s.members} meId={s.me.id} />
      </div>

      {p.parts.map((part) => (
        <section key={part.id} className="card space-y-3">
          <div className="flex items-start justify-between gap-2">
            <h3 className="font-semibold">{part.question}</h3>
            <Dots ids={part.memberIds} members={s.members} />
          </div>
          {part.choices.map((c) => (
            <div key={c.id} className="border-t border-stone-100 pt-3 first-of-type:border-0">
              <div className="text-sm font-medium">{c.text}</div>
              <ReactButtons value={mine[c.id]} onChange={(v) => react(c.id, v)} />
            </div>
          ))}
        </section>
      ))}

      <div className="sticky bottom-4 rounded-2xl bg-white p-3 text-center text-sm text-stone-600 shadow-lg">
        {answered < total ? `${answered} of ${total} answered` : "All answered ✓ You can still change them until everyone is done."}
      </div>
    </div>
  );
}

/** Once revealed: what the group settled for each part, and how everyone reacted. */
export function AgreedSummary({ s }: { s: RoomState }) {
  const [open, setOpen] = useState(false);
  const agreed = s.outputs.agreed?.payload;
  const parts = s.outputs.parts?.payload.parts ?? [];
  if (!agreed?.parts.length) return null;
  return (
    <section className="card space-y-2">
      <h3 className="font-semibold">What you agreed on</h3>
      <ul className="space-y-1 text-sm">
        {agreed.parts.map((a) => (
          <li key={a.partId}>
            <span className="text-stone-500">{a.question}</span>{" "}
            {a.status === "agreed" ? (
              <b>✓ {a.kept[0].text}</b>
            ) : a.status === "either" ? (
              <b>{a.kept.map((c) => c.text).join(" or ")}</b>
            ) : (
              <span className="text-amber-800">No agreement yet, so the options vary on this.</span>
            )}
          </li>
        ))}
      </ul>
      {s.partReactions.length > 0 && (
        <button className="text-sm text-stone-500 underline" onClick={() => setOpen(!open)}>
          {open ? "Hide" : "Show"} how everyone reacted
        </button>
      )}
      {open && (
        <div className="space-y-3 pt-1">
          {parts.map((part) => (
            <div key={part.id} className="space-y-1 text-sm">
              <div className="font-medium">{part.question}</div>
              {part.choices.map((c) => (
                <div key={c.id} className="flex flex-wrap items-center gap-1">
                  <span className="mr-1 text-stone-700">{c.text}</span>
                  {s.partReactions
                    .filter((r) => r.choice_id === c.id)
                    .map((r) => {
                      const m = s.members.find((x) => x.id === r.member_id);
                      return (
                        <span
                          key={r.member_id}
                          className="rounded-full px-2 py-0.5 text-xs"
                          style={{ background: m ? colorFor(m.color).soft : undefined }}
                        >
                          {EMOJI[r.value as ReactionValue]} {m?.id === s.me.id ? "You" : m?.display_name}
                        </span>
                      );
                    })}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
