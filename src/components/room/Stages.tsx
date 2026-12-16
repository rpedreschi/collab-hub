"use client";
import { useState } from "react";
import type { RoomState } from "@/lib/state";
import { METHOD_LABEL, type RecommendPayload } from "@/lib/types";
import { AttributedText, Contributions, Dots } from "./Attribution";
import type { Action } from "./useRoom";
import { colorFor } from "./colors";

type Act = (a: Action) => Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string }>;

const PRIVATE_NOTE = "Only you can see this. Others see the AI's merged version.";

// ---------------------------------------------------------------- shared bits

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
  if (s.me.role === "tiebreaker") return <Waiting>The group is still describing the problem.</Waiting>;

  if (!editing)
    return (
      <section className="card space-y-3">
        <h2 className="font-semibold">Your take is in ✓</h2>
        <p className="whitespace-pre-wrap text-stone-700">{s.mine.problem}</p>
        <p className="text-xs text-stone-500">{PRIVATE_NOTE}</p>
        <button className="btn-secondary w-full" onClick={() => setEditing(true)}>
          Edit
        </button>
      </section>
    );

  return (
    <section className="card space-y-3">
      <h2 className="font-semibold">What are we deciding, and what matters to you?</h2>
      <textarea
        className="input min-h-40"
        placeholder="E.g. Somewhere we can talk, not too pricey, I've had pizza twice this week…"
        value={text}
        maxLength={4000}
        onChange={(e) => {
          setText(e.target.value);
          noteTyping();
        }}
      />
      <p className="text-xs text-stone-500">{PRIVATE_NOTE}</p>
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
        Submit privately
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
        <Waiting>The group is adding options.</Waiting>
      ) : !editing ? (
        <section className="card space-y-3">
          <h2 className="font-semibold">Your options are in ✓</h2>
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
          <button className="btn-secondary w-full" onClick={() => setEditing(true)}>
            Edit
          </button>
        </section>
      ) : (
        <section className="card space-y-3">
          <h2 className="font-semibold">Add your options</h2>
          <p className="text-sm text-stone-600">The AI will merge duplicates and add a few ideas of its own.</p>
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
            {items.some((t) => t.trim()) ? "Submit privately" : "No ideas, let the others decide"}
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
        const pickers = showPicks ? s.picks.filter((p) => p.option_id === o.id) : [];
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

export function PickStage({ s, act }: { s: RoomState; act: Act }) {
  const round = s.me.role === "tiebreaker" ? 2 : 1;
  const [sel, setSel] = useState<string | undefined>(s.mine.picks[round]);
  const [busy, setBusy] = useState(false);
  const submitted = !!s.mine.picks[round];

  if (s.me.role === "tiebreaker") return <Waiting>The group is picking.</Waiting>;
  return (
    <section className="space-y-3">
      <div className="card">
        <h2 className="font-semibold">Pick one</h2>
        <p className="text-sm text-stone-600">Picks stay hidden until everyone has chosen.</p>
        <OptionsAttribution s={s} />
      </div>
      <OptionList s={s} selected={sel} onSelect={setSel} />
      <button
        className="btn-primary sticky bottom-4 w-full shadow-lg"
        disabled={busy || !sel || sel === s.mine.picks[round]}
        onClick={async () => {
          setBusy(true);
          await act({ type: "pick", optionId: sel });
          setBusy(false);
        }}
      >
        {submitted ? (sel === s.mine.picks[round] ? "Pick submitted ✓" : "Change my pick") : "Submit my pick"}
      </button>
    </section>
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
      <p className="text-stone-600">You picked different things, so the AI suggested a compromise.</p>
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
      <p className="text-sm text-stone-500">
        If anyone rejects it, you can each bring in someone to break the tie.
      </p>
      <section className="space-y-2">
        <h3 className="font-semibold">Everyone&apos;s picks</h3>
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
          <h2 className="font-semibold">You&apos;re the tiebreaker</h2>
          <p className="text-sm text-stone-600">Read what the group is deciding, then pick the option you think is best.</p>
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
      <div className="card space-y-1">
        <h2 className="font-semibold">The compromise was rejected</h2>
        <p className="text-sm text-stone-600">
          Each of you can invite someone to break the tie. They&apos;ll see the shared problem and options, then pick. If
          nobody is invited, or it&apos;s still split, the AI makes the final call.
        </p>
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
        <h3 className="font-semibold">How everyone picked</h3>
        <OptionList s={s} showPicks highlight={res.optionId} />
        {s.picks.length === 0 && (
          <p className="text-sm text-stone-500">
            Individual picks aren&apos;t shown to you because you joined after they were revealed.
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
