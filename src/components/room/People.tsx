"use client";
import { useState } from "react";
import type { RoomState } from "@/lib/state";
import type { Action } from "./useRoom";
import { colorFor } from "./colors";
import { ShareLink } from "./Stages";

type Act = (a: Action) => Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string }>;

const STEP_FOR: Record<string, string> = {
  problem: "problem",
  options: "options",
  pick: "pick1",
  compromise: "compromise",
  tiebreak: "tiebreak_done",
};

export function People({ s, act, online }: { s: RoomState; act: Act; online: string[] }) {
  const { room, me } = s;
  const step = STEP_FOR[room.stage];
  const participant = me.role !== "tiebreaker";
  const canInviteDirect =
    participant && room.stage !== "done" && room.stage !== "tiebreak" &&
    (room.add_policy === "direct" || (me.role === "creator" && room.stage === "problem"));
  const canNominate =
    participant && room.add_policy === "nominate" && !["done", "tiebreak"].includes(room.stage);
  const groupLink = s.invites.find((i) => i.role === "member" && !i.email && !i.name && i.status === "pending");

  return (
    <section className="card space-y-3">
      <h2 className="font-semibold">People</h2>
      <ul className="space-y-1.5">
        {s.members.map((m) => {
          const mStep = m.role === "tiebreaker" ? (room.stage === "tiebreak" ? "pick2" : null) : step;
          const done = mStep ? (s.submitted[mStep] ?? []).includes(m.id) : false;
          return (
            <li key={m.id} className="flex items-center justify-between text-sm">
              <span className="flex items-center gap-2">
                <span className="h-3 w-3 rounded-full" style={{ background: colorFor(m.color).solid }} />
                {m.display_name}
                {m.id === me.id && <span className="text-stone-400">(you)</span>}
                {m.role === "tiebreaker" && <span className="text-xs text-violet-700">tiebreaker</span>}
                {room.mode === "live" && online.includes(m.id) && (
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" title="Here now" />
                )}
              </span>
              {mStep && room.stage !== "done" && (
                <span className={done ? "text-emerald-700" : "text-stone-400"}>{done ? "submitted" : "waiting"}</span>
              )}
            </li>
          );
        })}
      </ul>

      {canInviteDirect && <DirectInvite act={act} groupLink={groupLink?.token} />}
      {canNominate && <Nominate act={act} />}
      <Nominations s={s} act={act} />
    </section>
  );
}

function DirectInvite({ act, groupLink }: { act: Act; groupLink?: string }) {
  const [email, setEmail] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const [emailed, setEmailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return (
    <div className="space-y-2 border-t border-stone-100 pt-3">
      {groupLink && (
        <>
          <div className="text-sm text-stone-600">Invite link for your group chat</div>
          <ShareLink url={`${origin}/invite/${groupLink}`} />
        </>
      )}
      <div className="flex gap-2">
        <input
          className="input"
          type="email"
          placeholder="Or invite by email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <button
          className="btn-secondary shrink-0 px-3"
          disabled={busy || !email.includes("@")}
          onClick={async () => {
            setBusy(true);
            const r = await act({ type: "invite", email });
            setBusy(false);
            const inv = r.data?.invite as { url: string; emailed: boolean } | undefined;
            if (inv) {
              setLink(inv.url);
              setEmailed(inv.emailed);
              setEmail("");
            }
          }}
        >
          Invite
        </button>
      </div>
      {link && (
        <>
          <p className="text-xs text-stone-500">
            {emailed ? "Email sent. You can also share this link:" : "Couldn't send the email. Share this link instead:"}
          </p>
          <ShareLink url={link} />
        </>
      )}
    </div>
  );
}

function Nominate({ act }: { act: Act }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  if (!open)
    return (
      <button className="btn-secondary w-full" onClick={() => setOpen(true)}>
        Nominate someone to join
      </button>
    );
  return (
    <div className="space-y-2 border-t border-stone-100 pt-3">
      <input className="input" placeholder="Their name" value={name} onChange={(e) => setName(e.target.value)} />
      <input className="input" type="email" placeholder="Their email (optional)" value={email} onChange={(e) => setEmail(e.target.value)} />
      <input className="input" placeholder="Why them? (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
      <button
        className="btn-primary w-full"
        disabled={busy || !name.trim()}
        onClick={async () => {
          setBusy(true);
          const r = await act({ type: "nominate", name, email, reason });
          setBusy(false);
          if (r.ok) {
            setOpen(false);
            setName("");
            setEmail("");
            setReason("");
          }
        }}
      >
        Nominate
      </button>
    </div>
  );
}

function Nominations({ s, act }: { s: RoomState; act: Act }) {
  if (!s.nominations.length) return null;
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return (
    <div className="space-y-2 border-t border-stone-100 pt-3">
      <div className="text-sm font-medium">Nominations</div>
      {s.nominations.map((n) => {
        const by = s.members.find((m) => m.id === n.nominated_by)?.display_name;
        const mine = n.nominated_by === s.me.id;
        const myVote = n.votes.find((v) => v.member_id === s.me.id);
        return (
          <div key={n.id} className="rounded-xl bg-stone-50 p-3 text-sm">
            <div>
              <b>{n.name}</b> <span className="text-stone-500">nominated by {by}</span>
            </div>
            {n.reason && <div className="text-stone-600">“{n.reason}”</div>}
            <div className="mt-1 text-stone-500">
              {n.status === "voting" && `Voting: ${n.votes.length} vote(s) in`}
              {n.status === "approved" && "Approved"}
              {n.status === "rejected" && "Not added"}
              {n.status === "split" && "Vote was split"}
            </div>
            {n.status === "voting" && !mine && s.me.role !== "tiebreaker" && (
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button className={myVote?.approve === true ? "btn-primary py-2" : "btn-secondary py-2"} onClick={() => act({ type: "vote_nomination", nominationId: n.id, approve: true })}>
                  Add them
                </button>
                <button className={myVote?.approve === false ? "btn-primary py-2" : "btn-secondary py-2"} onClick={() => act({ type: "vote_nomination", nominationId: n.id, approve: false })}>
                  Not this time
                </button>
              </div>
            )}
            {n.status === "split" && (
              <div className="mt-2 space-y-2">
                {n.ai_advice && (
                  <div className="rounded-lg bg-violet-50 p-2 text-violet-900">
                    <b>AI suggests: {n.ai_advice.recommendation === "add" ? "add them" : "skip"}.</b> {n.ai_advice.reasoning}
                  </div>
                )}
                {mine ? (
                  <div className="grid grid-cols-2 gap-2">
                    <button className="btn-primary py-2" onClick={() => act({ type: "decide_nomination", nominationId: n.id, approve: true })}>
                      Add them
                    </button>
                    <button className="btn-secondary py-2" onClick={() => act({ type: "decide_nomination", nominationId: n.id, approve: false })}>
                      Don&apos;t add
                    </button>
                  </div>
                ) : (
                  <div className="text-stone-500">{by} will decide.</div>
                )}
              </div>
            )}
            {n.status === "approved" && mine && n.invite_token && (
              <div className="mt-2">
                <ShareLink url={`${origin}/invite/${n.invite_token}`} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
