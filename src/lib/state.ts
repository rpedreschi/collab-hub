import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { stepFor, type MemberRow, type RoomRow } from "@/lib/engine";
import type {
  DiscussionPayload,
  OptionsPayload,
  ProblemPayload,
  RecommendPayload,
  RoomResult,
  RoundPayload,
  AgreedPayload,
  PartsPayload,
  NominationAdvicePayload,
  ReactionValue,
} from "@/lib/types";

// Builds everything one member may see about a room. It uses the member's own
// Supabase client, so RLS decides what comes back: other people's private
// entries are never in this payload.

export interface RoomState {
  room: RoomRow & {
    last_error: string | null;
    result: RoomResult | null;
    use_case: string;
    picks_revealed_at: string | null;
    parts_revealed_at: string | null;
  };
  me: MemberRow;
  members: Pick<MemberRow, "id" | "display_name" | "role" | "color" | "joined_at">[];
  submitted: Record<string, string[]>; // step -> member ids
  waitingOnMe: boolean;
  outputs: {
    problem?: { id: string; payload: ProblemPayload };
    options?: { id: string; payload: OptionsPayload };
    recommend?: { id: string; payload: RecommendPayload };
    final?: { id: string; payload: RecommendPayload };
    discussion?: { id: string; payload: DiscussionPayload };
    round?: { id: string; payload: RoundPayload };
    parts?: { id: string; payload: PartsPayload };
    agreed?: { id: string; payload: AgreedPayload };
  };
  /** This round's part reactions: mine, plus everyone's once revealed. */
  partReactions: { member_id: string; choice_id: string; value: ReactionValue }[];
  /** Earlier rounds, oldest first: how each one started and how it ended. */
  history: {
    round: number;
    problem?: ProblemPayload;
    start?: RoundPayload;
    result: RoomResult | null;
    options: { id: string; text: string }[];
  }[];
  options: { id: string; text: string; detail: string | null; source: string; merged_from: string[]; url: string | null }[];
  mine: {
    problem: string | null;
    /** Private AI follow-up questions on my entry, and whether I still owe answers. */
    followups: { question: string; answer: string | null }[];
    followupsPending: boolean;
    partReactions: Record<string, ReactionValue>; options: string[]; picks: Record<number, string>; reactions: Record<string, ReactionValue> };
  picks: { member_id: string; option_id: string; round: number }[]; // only revealed ones (RLS)
  reactions: { member_id: string; option_id: string; value: ReactionValue }[]; // own + revealed (RLS)
  comments: { id: string; member_id: string; text: string; created_at: string }[];
  compromiseResponses: { member_id: string; accept: boolean }[];
  invites: { id: string; token: string; email: string | null; name: string | null; role: string; status: string }[];
  nominations: {
    id: string;
    nominated_by: string;
    name: string;
    reason: string | null;
    status: string;
    ai_advice: NominationAdvicePayload | null;
    invite_token: string | null;
    votes: { member_id: string; approve: boolean }[];
  }[];
}

export async function loadRoomState(
  supabase: SupabaseClient,
  roomId: string,
  userId: string,
): Promise<RoomState | null> {
  const { data: room } = await supabase.from("rooms").select("*").eq("id", roomId).maybeSingle();
  if (!room) return null; // not a member (RLS) or doesn't exist

  const [members, subs, outputs, options, problem, optSubs, picks, invites, noms, votes, reactions, comments, partRx] =
    await Promise.all([
      supabase.from("members").select("*").eq("room_id", roomId).order("joined_at"),
      supabase.from("submissions").select("member_id, step").eq("room_id", roomId),
      supabase.from("ai_outputs").select("id, kind, payload, created_at, round").eq("room_id", roomId).order("created_at"),
      supabase.from("options").select("id, text, detail, source, merged_from, url, round").eq("room_id", roomId).order("position"),
      supabase.from("problem_entries").select("member_id, text, followups, followup_status").eq("room_id", roomId),
      supabase.from("option_submissions").select("member_id, text").eq("room_id", roomId).order("created_at"),
      supabase.from("picks").select("member_id, option_id, round").eq("room_id", roomId),
      supabase.from("invites").select("id, token, email, name, role, status").eq("room_id", roomId).order("created_at"),
      supabase.from("nominations").select("*").eq("room_id", roomId).order("created_at"),
      supabase.from("nomination_votes").select("nomination_id, member_id, approve"),
      supabase.from("reactions").select("member_id, option_id, value").eq("room_id", roomId),
      supabase.from("comments").select("id, member_id, text, created_at").eq("room_id", roomId).eq("round", room.round).order("created_at"),
      supabase.from("part_reactions").select("member_id, choice_id, value").eq("room_id", roomId).eq("round", room.round),
    ]);

  const memberRows = (members.data ?? []) as MemberRow[];
  const me = memberRows.find((m) => m.user_id === userId);
  if (!me) return null;

  const submitted: Record<string, string[]> = {};
  for (const s of subs.data ?? []) (submitted[s.step] ??= []).push(s.member_id);

  // Current round's outputs. The problem carries over from earlier rounds
  // unless the group started over (then the new round has its own).
  const out: RoomState["outputs"] = {};
  for (const o of outputs.data ?? []) {
    const perRound = o.kind !== "problem";
    if (o.kind in { problem: 1, options: 1, recommend: 1, final: 1, discussion: 1, round: 1, parts: 1, agreed: 1 } && (perRound ? o.round === room.round : o.round <= room.round))
      (out as Record<string, unknown>)[o.kind] = { id: o.id, payload: o.payload };
  }
  const restarted = (outputs.data ?? []).some((o) => o.kind === "round" && o.round === room.round && (o.payload as RoundPayload).mode === "restart");
  if (restarted && !(outputs.data ?? []).some((o) => o.kind === "problem" && o.round === room.round)) delete out.problem;

  // Earlier rounds. A round's result is recorded on the round that followed it
  // (when it was decided), or it ended undecided.
  const history: RoomState["history"] = [];
  const allOptions = options.data ?? [];
  for (let n = 1; n < room.round; n++) {
    const start = (outputs.data ?? []).find((o) => o.kind === "round" && o.round === n)?.payload as RoundPayload | undefined;
    const nextStart = (outputs.data ?? []).find((o) => o.kind === "round" && o.round === n + 1)?.payload as RoundPayload | undefined;
    const problemOut = [...(outputs.data ?? [])].reverse().find((o) => o.kind === "problem" && o.round <= n);
    history.push({
      round: n,
      problem: problemOut?.payload as ProblemPayload | undefined,
      start,
      result: nextStart?.previousResult ?? null,
      options: allOptions.filter((o) => o.round === n).map((o) => ({ id: o.id, text: o.text })),
    });
  }
  const currentOptions = allOptions.filter((o) => o.round === room.round);
  const myEntry = (problem.data ?? []).find((p) => p.member_id === me.id);
  const currentIds = new Set(currentOptions.map((o) => o.id));

  const rec = out.recommend;
  let compromiseResponses: RoomState["compromiseResponses"] = [];
  if (rec) {
    const { data } = await supabase
      .from("compromise_responses")
      .select("member_id, accept")
      .eq("room_id", roomId)
      .eq("ai_output_id", rec.id);
    compromiseResponses = data ?? [];
  }

  const myPicks: Record<number, string> = {};
  for (const p of picks.data ?? []) if (p.member_id === me.id) myPicks[p.round] = p.option_id;

  const inviteRows = invites.data ?? [];
  const step = stepFor(room.stage, me.role);

  return {
    room,
    me,
    members: memberRows.map(({ id, display_name, role, color, joined_at }) => ({
      id,
      display_name,
      role,
      color,
      joined_at,
    })),
    submitted,
    waitingOnMe: !!step && !(submitted[step] ?? []).includes(me.id) && !room.busy,
    outputs: out,
    history,
    options: currentOptions.map(({ id, text, detail, source, merged_from, url }) => ({ id, text, detail, source, merged_from, url })),
    mine: {
      problem: myEntry?.text ?? null,
      followups: myEntry?.followups ?? [],
      followupsPending: myEntry?.followup_status === "asked",
      partReactions: Object.fromEntries(
        (partRx.data ?? []).filter((r) => r.member_id === me.id).map((r) => [r.choice_id, r.value]),
      ),
      options: (optSubs.data ?? []).filter((o) => o.member_id === me.id).map((o) => o.text),
      picks: myPicks,
      reactions: Object.fromEntries(
        (reactions.data ?? []).filter((r) => r.member_id === me.id && currentIds.has(r.option_id)).map((r) => [r.option_id, r.value]),
      ),
    },
    picks: picks.data ?? [],
    reactions: (reactions.data ?? []).filter((r) => currentIds.has(r.option_id)),
    partReactions: partRx.data ?? [],
    comments: comments.data ?? [],
    compromiseResponses,
    invites: inviteRows,
    nominations: (noms.data ?? []).map((n) => ({
      id: n.id,
      nominated_by: n.nominated_by,
      name: n.name,
      reason: n.reason,
      status: n.status,
      ai_advice: n.ai_advice,
      invite_token: inviteRows.find((i) => i.id === n.invite_id)?.token ?? null,
      votes: (votes.data ?? []).filter((v) => v.nomination_id === n.id),
    })),
  };
}
