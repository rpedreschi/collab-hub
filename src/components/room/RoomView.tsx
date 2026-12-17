"use client";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { STAGES } from "@/lib/types";
import { useRoom } from "./useRoom";
import { ProblemStage, OptionsStage, ReactStage, DiscussStage, CompromiseStage, TiebreakStage, ResultStage, SharedProblem } from "./Stages";
import { AnotherRound, RoundBanner, RoundHistory } from "./Rounds";
import { AgreedSummary, PartsStage } from "./Parts";
import { People } from "./People";

function useNow(ms = 30000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

function timeLeft(deadline: string, now: number) {
  const ms = new Date(deadline).getTime() - now;
  if (ms <= 0) return "deadline passed, moving on…";
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return h > 0 ? `${h}h ${m}m left` : `${m}m left`;
}

export function RoomView({ roomId }: { roomId: string }) {
  const r = useRoom(roomId);
  const now = useNow();
  const params = useSearchParams();
  const justCreated = params.get("new") === "1";
  const unsent = Number(params.get("unsent") ?? 0);
  const [actErr, setActErr] = useState<string | null>(null);

  if (r.error) return <p className="pt-6 text-stone-600">{r.error}</p>;
  if (!r.state) return <p className="pt-6 text-stone-400">Loading…</p>;
  const s = r.state;
  const { room, me } = s;

  const act: typeof r.act = async (a) => {
    setActErr(null);
    const res = await r.act(a);
    if (!res.ok) setActErr(res.error ?? null);
    return res;
  };

  // Hide tiebreak/compromise steps in the progress bar unless they happen.
  const reached = STAGES.findIndex((x) => x.key === room.stage);
  const visibleStages = STAGES.filter(
    (x, i) => !((x.key === "compromise" || x.key === "tiebreak") && i > reached && room.stage !== "done") &&
      !(room.stage === "done" && (x.key === "compromise" || x.key === "tiebreak") && !s.outputs.recommend),
  ).filter((x) => !(x.key === "tiebreak" && room.stage === "done" && !s.outputs.final && room.result?.method !== "tiebreak_majority" && room.result?.method !== "tiebreak_unanimous"))
   .filter((x) => !(x.key === "options" && room.options_source === "ai_all"))
   .filter((x) => !(x.key === "parts" && room.stage !== "problem" && !s.outputs.parts));

  const participants = s.members.filter((m) => (room.stage === "tiebreak" ? true : m.role !== "tiebreaker"));
  const stepKey: Record<string, string> = { problem: "problem", parts: "parts", options: "options", pick: "react", discuss: "discuss_ready", compromise: "compromise" };
  const step = stepKey[room.stage];
  const doneCount = step ? (s.submitted[step] ?? []).length : 0;
  const typingNames = r.typing.map((id) => s.members.find((m) => m.id === id)?.display_name).filter(Boolean);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold leading-tight">{room.title}</h1>
        <div className="mt-1 text-sm text-stone-500">
          {room.mode === "live" ? "Live" : "Over time"}
          {room.stage_deadline && room.stage !== "done" && ` · ${timeLeft(room.stage_deadline, now)}`}
        </div>
      </div>

      {/* Progress bar */}
      <ol className="flex gap-1">
        {visibleStages.map((x) => {
          const idx = STAGES.findIndex((y) => y.key === x.key);
          const state = idx < reached ? "done" : idx === reached ? "now" : "todo";
          return (
            <li key={x.key} className="flex-1">
              <div
                className={`h-1.5 rounded-full ${
                  state === "done" ? "bg-stone-900" : state === "now" ? "bg-stone-500" : "bg-stone-200"
                }`}
              />
              <div className={`mt-1 truncate text-[11px] ${state === "now" ? "font-semibold" : "text-stone-500"}`}>
                {x.label}
              </div>
            </li>
          );
        })}
      </ol>

      {step && room.stage !== "done" && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-stone-600">
          <span>
            {doneCount} of {participants.filter((m) => m.role !== "tiebreaker").length} {room.stage === "discuss" ? "ready to decide" : "done"}
          </span>
          {room.mode === "live" && typingNames.length > 0 && (
            <span className="text-stone-500">· {typingNames.join(", ")} {typingNames.length > 1 ? "are" : "is"} typing…</span>
          )}
        </div>
      )}

      {justCreated && room.stage === "problem" && (
        <div className="rounded-xl bg-sky-50 p-3 text-sm text-sky-900">
          Room created. Share the invite link below with everyone who&apos;s deciding, then answer the question below.
        </div>
      )}
      {justCreated && unsent > 0 && (
        <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          We couldn&apos;t email {unsent === 1 ? "your invite" : `${unsent} of your invites`}: too many emails were sent
          recently. Send them the invite link below instead (text or chat works).
        </div>
      )}

      {room.busy && (
        <div className="flex items-center gap-2 rounded-xl bg-stone-900 p-3 text-sm text-white">
          <span className="h-2 w-2 animate-pulse rounded-full bg-white" /> The AI is working on the next step…
        </div>
      )}
      {room.last_error && !room.busy && (
        <div className="space-y-2 rounded-xl bg-red-50 p-3 text-sm text-red-800">
          <div>The last AI step failed: {room.last_error}</div>
          <button className="btn-secondary py-2" onClick={() => act({ type: "advance", force: me.role === "creator" })}>
            Try again
          </button>
        </div>
      )}
      {actErr && <div className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{actErr}</div>}

      {(room.stage === "problem" || room.stage === "options" || room.stage === "pick") && <RoundBanner s={s} />}

      {room.stage === "problem" && <ProblemStage s={s} act={act} noteTyping={r.noteTyping} />}
      {room.stage === "parts" && <PartsStage s={s} act={act} />}
      {["options", "pick", "discuss", "compromise", "tiebreak", "done"].includes(room.stage) && <AgreedSummary s={s} />}
      {room.stage === "options" && <OptionsStage s={s} act={act} noteTyping={r.noteTyping} />}
      {room.stage === "pick" && <ReactStage s={s} act={act} />}
      {room.stage === "discuss" && <DiscussStage s={s} act={act} />}
      {room.stage === "compromise" && <CompromiseStage s={s} act={act} />}
      {room.stage === "tiebreak" && <TiebreakStage s={s} act={act} />}
      {room.stage === "done" && <ResultStage s={s} />}
      {(room.stage === "discuss" || room.stage === "done") && !room.busy && <AnotherRound s={s} act={act} />}

      {room.stage !== "problem" && room.stage !== "options" && room.stage !== "done" && s.outputs.problem && (
        <SharedProblem s={s} collapsed />
      )}

      <RoundHistory s={s} />

      <People s={s} act={act} online={r.online} />

      {me.role === "creator" && room.stage !== "done" && !room.busy && (
        <div className="card space-y-2">
          <div className="text-sm text-stone-600">
            Creator controls. Moving on now continues with whoever has answered.
          </div>
          <button
            className="btn-secondary w-full"
            onClick={() => {
              if (confirm("Move to the next step now, with whoever has answered so far?"))
                act({ type: "advance", force: true });
            }}
          >
            Move on now
          </button>
        </div>
      )}
    </div>
  );
}
