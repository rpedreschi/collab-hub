"use client";
import { useState } from "react";
import type { RoomState } from "@/lib/state";
import { METHOD_LABEL, type ReactionValue, type RecommendPayload } from "@/lib/types";
import { AttributedText, Contributions, Dots } from "./Attribution";
import type { Action } from "./useRoom";
import { colorFor } from "./colors";

type Act = (a: Action) => Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string }>;

const PRIVATE_NOTE = "🔒 Only you see what you write. Others only see the AI's combined version.";

// ---------------------------------------------------------------- shared bits

/** "Step 2 of 3" for the main steps; compromise and tiebreak are extra rounds. */
function stepLabel(s: RoomState, key: "problem" | "parts" | "options" | "pick" | "discuss" | "extra"): string {
  const round = s.room.round > 1 ? `Round ${s.room.round} · ` : "";
  if (key === "extra") return `${round}Extra round`;
  const narrowing = s.room.round > 1 && s.outputs.round?.payload.mode === "narrow";
  // The "agree on" step happens unless the decision turned out to have no parts.
  const hasParts = !narrowing && (s.room.stage === "problem" || !!s.outputs.parts);
  const steps = [
    ...(narrowing ? [] : ["problem"]),
    ...(hasParts ? ["parts"] : []),
    ...(s.room.options_source === "ai_all" ? [] : ["options"]),
    "pick",
    "discuss",
  ];
  return `${round}Step ${steps.indexOf(key) + 1} of ${steps.length}`;
}

export function StepHeader({
  s,
  step,
  title,
  children,
}: {
  s: RoomState;
  step: Parameters<typeof stepLabel>[1];
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="space-y-1">
      <div className="text-xs font-medium uppercase tracking-wide text-stone-400">{stepLabel(s, step)}</div>
      <h2 className="text-lg font-semibold leading-snug">{title}</h2>
      {children && <div className="text-sm text-stone-600">{children}</div>}
    </div>
  );
}

/** Link to the real place an option is based on (found by the AI's web search). */
export function PlaceLink({ url }: { url: string | null }) {
  if (!url) return null;
  let host = url;
  try {
    host = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
  return (
    <a href={url} target="_blank" rel="noopener noreferrer nofollow" className="mt-1 inline-block text-sm text-violet-700 underline">
      {host} ↗
    </a>
  );
}

export function NextUp({ children }: { children: React.ReactNode }) {
  return <p className="text-xs text-stone-500">Next: {children}</p>;
}

export function SharedProblem({ s, collapsed = false }: { s: RoomState; collapsed?: boolean }) {
  const [open, setOpen] = useState(!collapsed);
  const p = s.outputs.problem?.payload;
  if (!p) return null;
  return (
    <section className="card">
      <button className="flex w-full items-center justify-between text-left" onClick={() => setOpen(!open)}>
        <h2 className="font-semibold">What we&apos;re deciding</h2>
        <span className="text-sm text-stone-400">{open ? "Hide" : "Show"}</span>
      </button>
      {open && (
        <div className="mt-2">
          <AttributedText segments={p.segments} members={s.members} />
          {p.conflicts.length > 0 && (
            <div className="mt-3 rounded-lg bg-amber-50 p-2 text-sm text-amber-900">
              <b>Tension to resolve:</b>
              <ul className="list-disc pl-5">
                {p.conflicts.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </div>
          )}
          <Contributions contributions={p.contributions} members={s.members} meId={s.me.id} missing={p.missing} />
        </div>
      )}
    </section>
  );
}

function SourceTag({ s, source, mergedFrom }: { s: RoomState; source: string; mergedFrom: string[] }) {
  if (source === "ai")
    return <span className="rounded-full bg-violet-100 px-2 py-0.5 text-xs font-medium text-violet-800">AI suggestion</span>;
  const ids = mergedFrom.length ? mergedFrom : [source];
  const names = ids.map((id) => s.members.find((m) => m.id === id)?.display_name).filter(Boolean);
  return (
    <span className="inline-flex items-center text-xs text-stone-500">
      from {names.join(" & ")}
      <Dots ids={ids} members={s.members} />
    </span>
  );
}

function Waiting({ children }: { children: React.ReactNode }) {
  return <div className="card text-center text-stone-600">{children}</div>;
}

// ---------------------------------------------------------------- 1. problem

export function ProblemStage({ s, act, noteTyping }: { s: RoomState; act: Act; noteTyping: () => void }) {
  const [text, setText] = useState(s.mine.problem ?? "");
  const [editing, setEditing] = useState(!s.mine.problem);
  const [busy, setBusy] = useState(false);
  if (s.me.role === "tiebreaker") return <Waiting>The group is still sharing what matters to them.</Waiting>;

  if (!editing && s.mine.followupsPending) return <Followups s={s} act={act} />;

  if (!editing)
    return (
      <section className="card space-y-3">
        <StepHeader s={s} step="problem" title="Your answer is in ✓" />
        <p className="whitespace-pre-wrap rounded-xl bg-stone-50 p-3 text-stone-700">{s.mine.problem}</p>
        {s.mine.followups.some((f) => f.answer) && (
          <ul className="space-y-1 rounded-xl bg-stone-50 p-3 text-sm text-stone-700">
            {s.mine.followups
              .filter((f) => f.answer)
              .map((f, i) => (
                <li key={i}>
                  <span className="text-stone-500">{f.question}</span> {f.answer}
                </li>
              ))}
          </ul>
        )}
        <p className="text-xs text-stone-500">{PRIVATE_NOTE}</p>
        <NextUp>once everyone has answered, the AI writes one shared summary and shows how each answer shaped it.</NextUp>
        <button className="btn-secondary w-full" onClick={() => setEditing(true)}>
          Edit my answer
        </button>
      </section>
    );

  return (
    <section className="card space-y-3">
      <StepHeader s={s} step="problem" title="What matters to you?">
        Tell us what you care about for <b>“{s.room.title}”</b>. Think budget, timing, must-haves, deal-breakers.
      </StepHeader>
      <textarea
        className="input min-h-40"
        placeholder="E.g. Somewhere quiet enough to talk. Under $30 each. Not pizza, I've had it twice this week."
        value={text}
        maxLength={4000}
        onChange={(e) => {
          setText(e.target.value);
          noteTyping();
        }}
      />
      <p className="text-xs text-stone-500">{PRIVATE_NOTE}</p>
      <NextUp>once everyone has answered, the AI combines them into one shared summary of what you&apos;re deciding.</NextUp>
      <button
        className="btn-primary w-full"
        disabled={busy || !text.trim()}
        onClick={async () => {
          setBusy(true);
          const r = await act({ type: "submit_problem", text });
          setBusy(false);
          if (r.ok) setEditing(false);
        }}
      >
        {busy ? "Checking your answer…" : "Submit privately"}
      </button>
    </section>
  );
}

/** The AI's private follow-up questions: answer them or skip. */
function Followups({ s, act }: { s: RoomState; act: Act }) {
  const qs = s.mine.followups;
  const [answers, setAnswers] = useState<string[]>(qs.map(() => ""));
  const [busy, setBusy] = useState(false);
  const send = async (list: string[]) => {
    setBusy(true);
    await act({ type: "answer_followups", answers: list });
    setBusy(false);
  };
  return (
    <section className="card space-y-3">
      <StepHeader s={s} step="problem" title={qs.length > 1 ? "Two quick questions, just for you" : "One quick question, just for you"}>
        A little more detail helps the AI suggest real options instead of general ideas.
      </StepHeader>
      {qs.map((f, i) => (
        <label key={i} className="block space-y-1">
          <span className="text-sm font-medium">{f.question}</span>
          <input
            className="input"
            maxLength={500}
            value={answers[i]}
            onChange={(e) => setAnswers(answers.map((x, j) => (j === i ? e.target.value : x)))}
          />
        </label>
      ))}
      <p className="text-xs text-stone-500">🔒 Only you see these questions and your answers. The AI uses them in the shared summary.</p>
      <button className="btn-primary w-full" disabled={busy || answers.every((x) => !x.trim())} onClick={() => send(answers)}>
        {busy ? "Sending…" : "Send"}
      </button>
      <button className="w-full text-sm text-stone-500 underline" disabled={busy} onClick={() => send([])}>
        Skip, my answer is fine as it is
      </button>
    </section>
  );
}

// ---------------------------------------------------------------- 2. options

export function OptionsStage({ s, act, noteTyping }: { s: RoomState; act: Act; noteTyping: () => void }) {
  const submitted = (s.submitted.options ?? []).includes(s.me.id);
  const [items, setItems] = useState<string[]>(s.mine.options.length ? s.mine.options : [""]);
  const [editing, setEditing] = useState(!submitted);
  const [busy, setBusy] = useState(false);

  return (
    <div className="space-y-4">
      <SharedProblem s={s} />
      {s.me.role === "tiebreaker" ? (
        <Waiting>The group is suggesting options.</Waiting>
      ) : !editing ? (
        <section className="card space-y-3">
          <StepHeader s={s} step="options" title="Your ideas are in ✓" />
          {s.mine.options.length ? (
            <ul className="list-disc pl-5 text-stone-700">
              {s.mine.options.map((o, i) => (
                <li key={i}>{o}</li>
              ))}
            </ul>
          ) : (
            <p className="text-stone-600">You left it to the others and the AI.</p>
          )}
          <p className="text-xs text-stone-500">{PRIVATE_NOTE}</p>
          <NextUp>once everyone has added ideas, you&apos;ll each pick your favorite from the combined list.</NextUp>
          <button className="btn-secondary w-full" onClick={() => setEditing(true)}>
            Edit my ideas
          </button>
        </section>
      ) : (
        <section className="card space-y-3">
          <StepHeader s={s} step="options" title="What are the options?">
            Add any ideas you have, one per box. The summary above is what everyone cares about. No ideas? That&apos;s fine, skip it.
          </StepHeader>
          {items.map((v, i) => (
            <div key={i} className="flex gap-2">
              <input
                className="input"
                value={v}
                maxLength={500}
                placeholder={i === 0 ? "E.g. The new Thai place" : "Another option"}
                onChange={(e) => {
                  const next = [...items];
                  next[i] = e.target.value;
                  setItems(next);
                  noteTyping();
                }}
              />
              {items.length > 1 && (
                <button
                  className="px-2 text-stone-400"
                  aria-label="Remove"
                  onClick={() => setItems(items.filter((_, j) => j !== i))}
                >
                  ✕
                </button>
              )}
            </div>
          ))}
          {items.length < 10 && (
            <button className="text-sm text-stone-600 underline" onClick={() => setItems([...items, ""])}>
              + Add another
            </button>
          )}
          <p className="text-xs text-stone-500">{PRIVATE_NOTE}</p>
          <NextUp>the AI merges duplicates, adds a few ideas of its own, and you each pick one.</NextUp>
          <button
            className="btn-primary w-full"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const texts = items.map((t) => t.trim()).filter(Boolean);
              const r = await act({ type: "submit_options", texts });
              setBusy(false);
              if (r.ok) setEditing(false);
            }}
          >
            {items.some((t) => t.trim()) ? "Submit privately" : "Skip, I have no ideas"}
          </button>
        </section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- 3. pick

function OptionList({
  s,
  selected,
  onSelect,
  highlight,
  showPicks = false,
}: {
  s: RoomState;
  selected?: string;
  onSelect?: (id: string) => void;
  highlight?: string | null;
  showPicks?: boolean;
}) {
  return (
    <ul className="space-y-2">
      {s.options.map((o) => {
        const pickers = showPicks ? s.picks.filter((p) => p.option_id === o.id && p.round === 2) : [];
        const isSel = selected === o.id;
        const isHi = highlight === o.id;
        return (
          <li key={o.id}>
            <button
              disabled={!onSelect}
              onClick={() => onSelect?.(o.id)}
              className={`w-full rounded-2xl border p-3 text-left transition ${
                isSel || isHi ? "border-stone-900 bg-stone-50 ring-1 ring-stone-900" : "border-stone-200 bg-white"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="font-medium">{o.text}</div>
                {isSel && <span className="text-sm">✓</span>}
                {isHi && !isSel && <span className="text-xs font-semibold">★</span>}
              </div>
              {o.detail && <div className="mt-0.5 text-sm text-stone-600">{o.detail}</div>}
              <PlaceLink url={o.url} />
              {showPicks && <ReactionChips s={s} optionId={o.id} />}
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <SourceTag s={s} source={o.source} mergedFrom={o.merged_from} />
                {pickers.length > 0 && (
                  <span className="inline-flex items-center gap-1 text-xs text-stone-600">
                    picked by
                    {pickers.map((p) => {
                      const m = s.members.find((x) => x.id === p.member_id);
                      return m ? (
                        <span
                          key={p.member_id + p.round}
                          className="rounded-full px-1.5 py-0.5"
                          style={{ background: colorFor(m.color).soft, color: colorFor(m.color).solid }}
                        >
                          {m.display_name}
                          {p.round === 2 ? " (tiebreak)" : ""}
                        </span>
                      ) : null;
                    })}
                  </span>
                )}
              </div>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function OptionsAttribution({ s }: { s: RoomState }) {
  const p = s.outputs.options?.payload;
  if (!p) return null;
  return <Contributions contributions={p.contributions} members={s.members} meId={s.me.id} missing={p.missing} />;
}

const REACTIONS: { value: ReactionValue; emoji: string; label: string }[] = [
  { value: "love", emoji: "👍", label: "Love it" },
  { value: "fine", emoji: "👌", label: "Fine" },
  { value: "no", emoji: "👎", label: "No" },
];
export const EMOJI: Record<ReactionValue, string> = { love: "👍", fine: "👌", no: "👎" };

/** Everyone's reactions to one option, once revealed. */
function ReactionChips({ s, optionId }: { s: RoomState; optionId: string }) {
  const rs = s.reactions.filter((r) => r.option_id === optionId && (s.room.picks_revealed_at || r.member_id === s.me.id));
  if (!rs.length) return null;
  const order: ReactionValue[] = ["love", "fine", "no"];
  return (
    <div className="mt-2 flex flex-wrap gap-1">
      {[...rs]
        .sort((a, b) => order.indexOf(a.value) - order.indexOf(b.value))
        .map((r) => {
          const m = s.members.find((x) => x.id === r.member_id);
          if (!m) return null;
          return (
            <span
              key={r.member_id}
              className="rounded-full px-2 py-0.5 text-xs"
              style={{ background: colorFor(m.color).soft, color: colorFor(m.color).solid }}
            >
              {EMOJI[r.value]} {m.id === s.me.id ? "You" : m.display_name}
            </span>
          );
        })}
    </div>
  );
}

/** Love / Fine / No buttons. Saves on tap. */
export function ReactButtons({
  value,
  onChange,
  disabled,
}: {
  value?: ReactionValue;
  onChange: (v: ReactionValue) => void;
  disabled?: boolean;
}) {
  return (
    <div className="mt-3 grid grid-cols-3 gap-2">
      {REACTIONS.map((r) => (
        <button
          key={r.value}
          disabled={disabled}
          onClick={() => onChange(r.value)}
          className={`rounded-xl border px-2 py-2 text-sm transition ${
            value === r.value ? "border-stone-900 bg-stone-900 text-white" : "border-stone-200 bg-white text-stone-700"
          }`}
        >
          {r.emoji} {r.label}
        </button>
      ))}
    </div>
  );
}

function useMyReactions(s: RoomState, act: Act) {
  const [mine, setMine] = useState<Record<string, ReactionValue>>(s.mine.reactions);
  const set = async (optionId: string, value: ReactionValue) => {
    const prev = mine[optionId];
    setMine((m) => ({ ...m, [optionId]: value }));
    const r = await act({ type: "react", optionId, value });
    if (!r.ok) setMine((m) => ({ ...m, [optionId]: prev }));
  };
  return [mine, set] as const;
}

export function ReactStage({ s, act }: { s: RoomState; act: Act }) {
  const [mine, react] = useMyReactions(s, act);
  if (s.me.role === "tiebreaker") return <Waiting>The group is reacting to the options.</Waiting>;
  const answered = s.options.filter((o) => mine[o.id]).length;
  const allDone = answered === s.options.length;

  return (
    <section className="space-y-3">
      <div className="card space-y-2">
        <StepHeader s={s} step="pick" title="How do you feel about each option?">
          Tap 👍 Love it, 👌 Fine or 👎 No for every option. 👎 means &ldquo;I really don&apos;t want this.&rdquo; 🔒 Nobody
          sees anyone&apos;s reactions until everyone is done.
        </StepHeader>
        <NextUp>everyone&apos;s reactions are shown together, the AI sums up where you agree, and you talk it over.</NextUp>
        <OptionsAttribution s={s} />
      </div>
      {s.options.map((o) => (
        <div key={o.id} className="card">
          <div className="font-medium">{o.text}</div>
          {o.detail && <div className="mt-0.5 text-sm text-stone-600">{o.detail}</div>}
              <PlaceLink url={o.url} />
          <div className="mt-1">
            <SourceTag s={s} source={o.source} mergedFrom={o.merged_from} />
          </div>
          <ReactButtons value={mine[o.id]} onChange={(v) => react(o.id, v)} />
        </div>
      ))}
      <div
        className={`sticky bottom-4 rounded-2xl p-3 text-center text-sm shadow-lg ${
          allDone ? "bg-stone-900 text-white" : "bg-white text-stone-700"
        }`}
      >
        {allDone
          ? "All set ✓ Waiting for the others. You can still change your answers."
          : `${answered} of ${s.options.length} answered`}
      </div>
    </section>
  );
}

export function DiscussStage({ s, act }: { s: RoomState; act: Act }) {
  const [mine, react] = useMyReactions(s, act);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const d = s.outputs.discussion?.payload;
  const participant = s.me.role !== "tiebreaker";
  const ready = (s.submitted.discuss_ready ?? []).includes(s.me.id);
  const participants = s.members.filter((m) => m.role !== "tiebreaker");
  const readyCount = (s.submitted.discuss_ready ?? []).length;

  // Options still in play first (per the AI), then by score; vetoed ones last.
  const score = (id: string) =>
    s.reactions.filter((r) => r.option_id === id).reduce((n, r) => n + (r.value === "love" ? 2 : r.value === "fine" ? 1 : 0), 0);
  const vetoed = (id: string) => s.reactions.some((r) => r.option_id === id && r.value === "no");
  const inPlay = d?.agree ?? [];
  const ordered = [...s.options].sort((a, b) => {
    const rank = (id: string) => (inPlay.includes(id) ? inPlay.indexOf(id) : 100 + (vetoed(id) ? 100 : 0) - score(id));
    return rank(a.id) - rank(b.id);
  });

  return (
    <div className="space-y-4">
      <div className="card space-y-2">
        <StepHeader s={s} step="discuss" title="Here's where everyone landed">
          Everyone&apos;s reactions are in. Talk it over, change your reactions if you&apos;ve changed your mind, then tap
          &ldquo;I&apos;m ready to decide&rdquo;.
        </StepHeader>
        {d && (
          <div className="space-y-2 pt-1">
            <AttributedText segments={d.segments} members={s.members} />
            {d.question && (
              <div className="rounded-xl bg-violet-50 p-3 text-sm text-violet-900">
                <b>Worth talking about:</b> {d.question}
              </div>
            )}
            <Contributions contributions={d.contributions} members={s.members} meId={s.me.id} missing={d.missing} />
          </div>
        )}
      </div>

      <section className="space-y-2">
        {ordered.map((o) => {
          const out = vetoed(o.id);
          return (
            <div key={o.id} className={`card ${out ? "opacity-70" : ""}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="font-medium">{o.text}</div>
                {inPlay.includes(o.id) && (
                  <span className="shrink-0 rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800">In the running</span>
                )}
                {out && <span className="shrink-0 rounded-full bg-stone-100 px-2 py-0.5 text-xs text-stone-600">Someone said no</span>}
              </div>
              {o.detail && <div className="mt-0.5 text-sm text-stone-600">{o.detail}</div>}
              <PlaceLink url={o.url} />
              <ReactionChips s={s} optionId={o.id} />
              {participant && !ready && <ReactButtons value={mine[o.id]} onChange={(v) => react(o.id, v)} />}
            </div>
          );
        })}
      </section>

      <section className="card space-y-3">
        <h3 className="font-semibold">Talk it over</h3>
        {s.comments.length === 0 && (
          <p className="text-sm text-stone-500">Say why you said no, or make the case for something.</p>
        )}
        <ul className="space-y-2">
          {s.comments.map((c) => {
            const m = s.members.find((x) => x.id === c.member_id);
            return (
              <li key={c.id} className="text-sm">
                <span className="font-medium" style={{ color: m ? colorFor(m.color).solid : undefined }}>
                  {m?.id === s.me.id ? "You" : (m?.display_name ?? "Someone")}:
                </span>{" "}
                <span className="whitespace-pre-wrap text-stone-800">{c.text}</span>
              </li>
            );
          })}
        </ul>
        <form
          className="flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!text.trim()) return;
            setBusy(true);
            const r = await act({ type: "comment", text });
            setBusy(false);
            if (r.ok) setText("");
          }}
        >
          <input
            className="input"
            placeholder="Add to the discussion…"
            maxLength={1000}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button className="btn-secondary shrink-0 px-4" disabled={busy || !text.trim()}>
            Send
          </button>
        </form>
      </section>

      {participant && (
        <div className="sticky bottom-4 space-y-1 rounded-2xl bg-white p-3 shadow-lg">
          <button
            className={ready ? "btn-secondary w-full" : "btn-primary w-full"}
            onClick={() => act({ type: "ready", ready: !ready })}
          >
            {ready ? "Ready ✓ (tap to keep talking)" : "I'm ready to decide"}
          </button>
          <p className="text-center text-xs text-stone-500">
            {readyCount} of {participants.length} ready. Then: if one option comes out on top, that&apos;s the answer. If
            not, the AI suggests a compromise.
          </p>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- 4. compromise

function Recommendation({ s, payload, title }: { s: RoomState; payload: RecommendPayload; title: string }) {
  const opt = s.options.find((o) => o.id === payload.optionId);
  return (
    <section className="card space-y-2">
      <div className="text-sm font-medium text-violet-700">{title}</div>
      <h2 className="text-xl font-semibold">{opt?.text ?? "—"}</h2>
      {opt?.detail && <p className="text-sm text-stone-600">{opt.detail}</p>}
      <AttributedText segments={payload.segments} members={s.members} />
      <Contributions contributions={payload.contributions} members={s.members} meId={s.me.id} missing={payload.missing} />
    </section>
  );
}

export function CompromiseStage({ s, act }: { s: RoomState; act: Act }) {
  const rec = s.outputs.recommend?.payload;
  const mine = s.compromiseResponses.find((r) => r.member_id === s.me.id);
  const [busy, setBusy] = useState(false);
  if (!rec) return null;
  const respond = async (accept: boolean) => {
    setBusy(true);
    await act({ type: "respond_compromise", accept });
    setBusy(false);
  };
  return (
    <div className="space-y-4">
      <div className="card">
        <StepHeader s={s} step="extra" title="Can you live with this?">
          No single option came out on top, so the AI suggested a compromise based on everyone&apos;s answers,
          reactions and discussion.
        </StepHeader>
      </div>
      <Recommendation s={s} payload={rec} title="AI compromise" />
      {s.me.role !== "tiebreaker" && (
        <div className="grid grid-cols-2 gap-2">
          <button className="btn-primary" disabled={busy || mine?.accept === true} onClick={() => respond(true)}>
            {mine?.accept === true ? "Accepted ✓" : "Accept"}
          </button>
          <button className="btn-secondary" disabled={busy || mine?.accept === false} onClick={() => respond(false)}>
            Reject
          </button>
        </div>
      )}
      <NextUp>if everyone accepts, it&apos;s decided. If anyone rejects it, you can each invite someone to break the tie.</NextUp>
      <section className="space-y-2">
        <h3 className="font-semibold">Everyone&apos;s reactions</h3>
        <OptionList s={s} showPicks highlight={rec.optionId} />
      </section>
    </div>
  );
}

// ---------------------------------------------------------------- 5. tiebreak

export function TiebreakStage({ s, act }: { s: RoomState; act: Act }) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (s.me.role === "tiebreaker") {
    return (
      <div className="space-y-4">
        <div className="card">
          <StepHeader s={s} step="extra" title="You're the tiebreaker">
            The group is split. Read what they&apos;re deciding below, then pick the option you think is best. Your pick
            stays private until the end.
          </StepHeader>
        </div>
        <SharedProblem s={s} />
        <PickForTiebreaker s={s} act={act} />
      </div>
    );
  }

  const doneInviting = (s.submitted.tiebreak_done ?? []).includes(s.me.id);
  const myInvites = s.invites.filter((i) => i.role === "tiebreaker");
  const tiebreakers = s.members.filter((m) => m.role === "tiebreaker");
  const picked = s.submitted.pick2 ?? [];

  return (
    <div className="space-y-4">
      <div className="card space-y-2">
        <StepHeader s={s} step="extra" title="Bring in a tiebreaker?">
          The compromise was rejected. Each of you can invite one person you trust to pick. They see the shared summary
          and the options, but not your private answers.
        </StepHeader>
        <NextUp>once tiebreakers have picked, the most-picked option wins. If it&apos;s still split, or nobody is invited, the AI makes the final call.</NextUp>
      </div>
      {!doneInviting && (
        <section className="card space-y-3">
          <h3 className="font-semibold">Invite a tiebreaker</h3>
          <input className="input" placeholder="Their name" value={name} onChange={(e) => setName(e.target.value)} />
          <input
            className="input"
            type="email"
            placeholder="Their email (optional)"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <button
            className="btn-secondary w-full"
            disabled={busy || !name.trim()}
            onClick={async () => {
              setBusy(true);
              const r = await act({ type: "invite", email, name });
              setBusy(false);
              const inv = r.data?.invite as { url: string } | undefined;
              if (inv) {
                setLink(inv.url);
                setEmail("");
                setName("");
              }
            }}
          >
            Create invite link
          </button>
          {link && <ShareLink url={link} />}
          <button className="btn-primary w-full" onClick={() => act({ type: "tiebreak_done" })}>
            {myInvites.length ? "I'm done inviting" : "I won't invite anyone"}
          </button>
        </section>
      )}
      <section className="card text-sm text-stone-600">
        <div>
          Tiebreakers: {tiebreakers.length ? tiebreakers.map((t) => `${t.display_name}${picked.includes(t.id) ? " ✓" : ""}`).join(", ") : "none yet"}
        </div>
        <div>
          Pending invites: {s.invites.filter((i) => i.role === "tiebreaker" && i.status === "pending").length}
        </div>
        <div>
          Done inviting: {(s.submitted.tiebreak_done ?? []).length} of {s.members.filter((m) => m.role !== "tiebreaker").length}
        </div>
      </section>
    </div>
  );
}

function PickForTiebreaker({ s, act }: { s: RoomState; act: Act }) {
  const [sel, setSel] = useState<string | undefined>(s.mine.picks[2]);
  const [busy, setBusy] = useState(false);
  return (
    <section className="space-y-3">
      <OptionList s={s} selected={sel} onSelect={setSel} />
      <button
        className="btn-primary sticky bottom-4 w-full shadow-lg"
        disabled={busy || !sel || sel === s.mine.picks[2]}
        onClick={async () => {
          setBusy(true);
          await act({ type: "pick", optionId: sel });
          setBusy(false);
        }}
      >
        {s.mine.picks[2] && sel === s.mine.picks[2] ? "Pick submitted ✓" : "Submit my pick"}
      </button>
    </section>
  );
}

// ---------------------------------------------------------------- 6. result

export function ResultStage({ s }: { s: RoomState }) {
  const res = s.room.result;
  if (!res) return null;
  const opt = s.options.find((o) => o.id === res.optionId);
  const ai =
    res.method === "ai_final_call" ? s.outputs.final?.payload : res.method === "ai_recommendation" ? s.outputs.recommend?.payload : null;
  return (
    <div className="space-y-4">
      <section className="card space-y-2 border-stone-900">
        <div className="text-sm font-medium text-stone-500">Decided · {METHOD_LABEL[res.method]}</div>
        <h2 className="text-2xl font-semibold">{opt?.text ?? "No decision"}</h2>
        {opt?.detail && <p className="text-stone-600">{opt.detail}</p>}
        <PlaceLink url={opt?.url ?? null} />
        <div className="pt-1">
          <SourceTag s={s} source={opt?.source ?? "ai"} mergedFrom={opt?.merged_from ?? []} />
        </div>
      </section>
      {ai && (
        <Recommendation
          s={s}
          payload={ai}
          title={res.method === "ai_final_call" ? "Why the AI made this call" : "Why this compromise"}
        />
      )}
      <section className="space-y-2">
        <h3 className="font-semibold">How everyone reacted</h3>
        <OptionList s={s} showPicks highlight={res.optionId} />
        {s.reactions.length === 0 && (
          <p className="text-sm text-stone-500">
            Individual reactions aren&apos;t shown to you because you joined after they were revealed.
          </p>
        )}
      </section>
      <SharedProblem s={s} collapsed />
      {s.outputs.options && (
        <section className="card">
          <h3 className="font-semibold">Who shaped the options</h3>
          <OptionsAttribution s={s} />
        </section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- sharing

export function ShareLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex gap-2">
      <input readOnly className="input text-sm" value={url} onFocus={(e) => e.currentTarget.select()} />
      <button
        className="btn-secondary shrink-0 px-3"
        onClick={async () => {
          if (navigator.share) {
            try {
              await navigator.share({ url });
              return;
            } catch {
              /* fall through to copy */
            }
          }
          await navigator.clipboard.writeText(url);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? "Copied" : "Share"}
      </button>
    </div>
  );
}
