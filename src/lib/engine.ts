import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  buildOptions,
  extractParts,
  finalCall,
  frameRound,
  mergeProblem,
  recommend,
  summarizeReactions,
  type MemberRef,
} from "@/lib/ai";
import { entryWithFollowups, type Followup } from "@/lib/followups";
import { agreeParts } from "@/lib/tally";
import { favourites, tallyPicks, tallyReactions, type Reaction } from "@/lib/tally";
import type {
  Contribution,
  DiscussionPayload,
  ProblemPayload,
  RecommendPayload,
  ResolveMethod,
  RoomResult,
  RoundPayload,
  AgreedPayload,
  PartsPayload,
  Stage,
  StageLogEntry,
} from "@/lib/types";

// The stage machine. Only server code calls this, with the service-role key.

export interface RoomRow {
  id: string;
  title: string;
  stage: Stage;
  mode: "live" | "async";
  add_policy: "direct" | "nominate";
  options_source: "fill" | "ai_all";
  deadline_hours: number;
  stage_deadline: string | null;
  busy: boolean;
  busy_since: string | null;
  stage_log: StageLogEntry[];
  created_by: string;
  use_case: string;
  round: number;
}

export interface MemberRow {
  id: string;
  room_id: string;
  user_id: string;
  display_name: string;
  role: "creator" | "member" | "tiebreaker";
  color: number;
  done_inviting: boolean;
  joined_at: string;
}

/** The step a participant must complete in a stage, if any. */
export function stepFor(stage: Stage, role: MemberRow["role"]): string | null {
  if (role === "tiebreaker") return stage === "tiebreak" ? "pick2" : null;
  switch (stage) {
    case "problem":
      return "problem";
    case "parts":
      return "parts";
    case "options":
      return "options";
    case "pick":
      return "react";
    case "discuss":
      return "discuss_ready";
    case "compromise":
      return "compromise";
    case "tiebreak":
      return "tiebreak_done";
    default:
      return null;
  }
}

export const isParticipant = (m: MemberRow) => m.role !== "tiebreaker";

const LOCK_TIMEOUT_MS = 3 * 60 * 1000;

/** Lock the room. Decided rooms are skipped unless `includeDone` (starting a new round). */
async function claim(db: SupabaseClient, roomId: string, includeDone = false): Promise<RoomRow | null> {
  const staleBefore = new Date(Date.now() - LOCK_TIMEOUT_MS).toISOString();
  let q = db.from("rooms").update({ busy: true, busy_since: new Date().toISOString() }).eq("id", roomId);
  if (!includeDone) q = q.neq("stage", "done");
  const { data } = await q
    .or(`busy.eq.false,busy_since.lt.${staleBefore}`)
    .select("*")
    .maybeSingle();
  return (data as RoomRow) ?? null;
}

async function release(db: SupabaseClient, roomId: string, error: string | null) {
  await db.from("rooms").update({ busy: false, busy_since: null, last_error: error }).eq("id", roomId);
}

interface Ctx {
  db: SupabaseClient;
  room: RoomRow;
  members: MemberRow[];
  submitted: Set<string>; // `${memberId}:${step}`
}

async function loadCtx(db: SupabaseClient, room: RoomRow): Promise<Ctx> {
  const [{ data: members }, { data: subs }] = await Promise.all([
    db.from("members").select("*").eq("room_id", room.id).order("joined_at"),
    db.from("submissions").select("member_id, step").eq("room_id", room.id),
  ]);
  return {
    db,
    room,
    members: (members ?? []) as MemberRow[],
    submitted: new Set((subs ?? []).map((s) => `${s.member_id}:${s.step}`)),
  };
}

function missingFor(ctx: Ctx): string[] {
  return ctx.members
    .filter((m) => {
      const step = stepFor(ctx.room.stage, m.role);
      return step && !ctx.submitted.has(`${m.id}:${step}`);
    })
    .map((m) => m.id);
}

type Readiness = { ready: false } | { ready: true; reason: StageLogEntry["reason"] };

async function readiness(ctx: Ctx, force: boolean): Promise<Readiness> {
  const { room, db } = ctx;
  const deadlinePassed = !!room.stage_deadline && new Date(room.stage_deadline) <= new Date();

  if (room.stage === "compromise") {
    const rec = await latestOutput(db, room.id, "recommend", room.round);
    if (rec) {
      const { data: resp } = await db
        .from("compromise_responses")
        .select("accept")
        .eq("room_id", room.id)
        .eq("ai_output_id", rec.id);
      if ((resp ?? []).some((r) => !r.accept)) return { ready: true, reason: "rejected" };
    }
  }

  if (room.stage === "tiebreak") {
    const participantsDone = ctx.members
      .filter(isParticipant)
      .every((m) => ctx.submitted.has(`${m.id}:tiebreak_done`));
    const tiebreakers = ctx.members.filter((m) => m.role === "tiebreaker");
    const tiebreakersDone = tiebreakers.every((m) => ctx.submitted.has(`${m.id}:pick2`));
    let pendingInvites = 0;
    if (tiebreakers.length === 0) {
      const { count } = await db
        .from("invites")
        .select("id", { count: "exact", head: true })
        .eq("room_id", room.id)
        .eq("role", "tiebreaker")
        .eq("status", "pending");
      pendingInvites = count ?? 0;
    }
    if (participantsDone && tiebreakersDone && (tiebreakers.length > 0 || pendingInvites === 0))
      return { ready: true, reason: "all_submitted" };
  } else if (missingFor(ctx).length === 0 && ctx.members.length > 0) {
    return { ready: true, reason: room.stage === "compromise" ? "accepted" : "all_submitted" };
  }

  if (force) return { ready: true, reason: "forced" };
  if (deadlinePassed) return { ready: true, reason: "deadline" };
  return { ready: false };
}

/** Latest AI output of a kind; pass `round` for per-round kinds (everything but "problem"). */
async function latestOutput(db: SupabaseClient, roomId: string, kind: string, round?: number) {
  let q = db.from("ai_outputs").select("*").eq("room_id", roomId).eq("kind", kind);
  if (round !== undefined) q = q.eq("round", round);
  const { data } = await q.order("created_at", { ascending: false }).limit(1).maybeSingle();
  return data as { id: string; payload: unknown } | null;
}

const ref = (m: MemberRow): MemberRef => ({ id: m.id, name: m.display_name });

async function moveTo(ctx: Ctx, next: Stage, reason: StageLogEntry["reason"], extra: Record<string, unknown> = {}) {
  const { room, db } = ctx;
  const log: StageLogEntry = {
    stage: room.stage,
    at: new Date().toISOString(),
    reason,
    missing: missingFor(ctx),
  };
  const deadline =
    room.mode === "async" && next !== "done"
      ? new Date(Date.now() + room.deadline_hours * 3600 * 1000).toISOString()
      : null;
  const { error } = await db
    .from("rooms")
    .update({
      stage: next,
      stage_deadline: deadline,
      stage_log: [...(room.stage_log ?? []), log],
      ...extra,
    })
    .eq("id", room.id);
  if (error) throw new Error(error.message);
}

async function saveOutput(db: SupabaseClient, roomId: string, kind: string, payload: unknown, round = 1) {
  const { data, error } = await db
    .from("ai_outputs")
    .insert({ room_id: roomId, kind, payload, round })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  return data.id as string;
}

async function finish(ctx: Ctx, reason: StageLogEntry["reason"], result: RoomResult, extra: Record<string, unknown> = {}) {
  await moveTo(ctx, "done", reason, { result, ...extra });
}

// ---------------------------------------------------------------- stage handlers

async function fromProblem(ctx: Ctx, reason: StageLogEntry["reason"]) {
  const { db, room } = ctx;
  const { data: entries } = await db
    .from("problem_entries")
    .select("member_id, text, followups")
    .eq("room_id", room.id);
  const byId = new Map(ctx.members.map((m) => [m.id, m]));
  const merged = await mergeProblem({
    title: room.title,
    entries: (entries ?? [])
      .filter((e) => byId.has(e.member_id))
      .map((e) => ({ member: ref(byId.get(e.member_id)!), text: entryWithFollowups(e.text, (e.followups ?? []) as Followup[]) })),
  });
  const payload: ProblemPayload = { ...merged, missing: missingFor(ctx) };
  await saveOutput(db, room.id, "problem", payload, room.round);

  // "What do we need to agree on?" If the decision has parts to settle first
  // (area, type, budget...), do that before building specific options.
  const found = await extractParts({
    kind: room.use_case,
    title: room.title,
    statement: merged.statement,
    members: ctx.members.filter(isParticipant).map(ref),
  });
  if (found.parts.length) {
    const parts: PartsPayload = {
      parts: found.parts.map((p, i) => ({
        id: `P${i + 1}`,
        question: p.question,
        choices: p.choices.map((text, j) => ({ id: `P${i + 1}C${j + 1}`, text })),
        memberIds: p.memberIds,
      })),
      contributions: found.contributions,
    };
    await saveOutput(db, room.id, "parts", parts, room.round);
    await moveTo(ctx, "parts", reason, { parts_revealed_at: null });
    return;
  }
  await toOptions(ctx, merged.statement, reason);
}

/** After the problem (and parts): build options now (AI-only) or let people suggest some. */
async function toOptions(ctx: Ctx, statement: string, reason: StageLogEntry["reason"], extra: Record<string, unknown> = {}) {
  if (ctx.room.options_source === "ai_all") {
    await createOptions(ctx, statement, []);
    await moveTo(ctx, "pick", reason, extra);
  } else {
    await moveTo(ctx, "options", reason, extra);
  }
}

/** Everyone has reacted to the parts: reveal, settle each part, move on to options. */
async function fromParts(ctx: Ctx, reason: StageLogEntry["reason"]) {
  const { db, room } = ctx;
  const parts = (await latestOutput(db, room.id, "parts", room.round))?.payload as PartsPayload | undefined;
  const { data: rx } = await db
    .from("part_reactions")
    .select("member_id, choice_id, value")
    .eq("room_id", room.id)
    .eq("round", room.round);
  const participants = new Set(ctx.members.filter(isParticipant).map((m) => m.id));
  const agreed: AgreedPayload = {
    parts: agreeParts(
      parts?.parts ?? [],
      (rx ?? [])
        .filter((r) => participants.has(r.member_id))
        .map((r) => ({ memberId: r.member_id, choiceId: r.choice_id, value: r.value })),
    ),
  };
  await saveOutput(db, room.id, "agreed", agreed, room.round);
  const problem = (await latestOutput(db, room.id, "problem"))?.payload as ProblemPayload | undefined;
  await toOptions(ctx, problem?.statement ?? room.title, reason, { parts_revealed_at: new Date().toISOString() });
}

async function createOptions(ctx: Ctx, statement: string, memberOptions: { member: MemberRef; text: string }[]) {
  const { db, room } = ctx;
  const framing = (await latestOutput(db, room.id, "round", room.round))?.payload as RoundPayload | undefined;
  const agreed = (await latestOutput(db, room.id, "agreed", room.round))?.payload as AgreedPayload | undefined;
  const built = await buildOptions({
    kind: room.use_case,
    title: room.title,
    statement,
    members: ctx.members.filter(isParticipant).map(ref),
    memberOptions,
    mode: room.options_source,
    agreed: agreed?.parts.map((p) => ({ question: p.question, status: p.status, kept: p.kept.map((c) => c.text) })),
    round:
      framing?.mode === "narrow"
        ? { question: framing.question, shortlist: framing.shortlist.map((o) => o.text) }
        : undefined,
  });
  await db.from("options").delete().eq("room_id", room.id).eq("round", room.round);
  const { data: rows, error } = await db
    .from("options")
    .insert(
      built.options.map((o, i) => ({
        room_id: room.id,
        position: i,
        text: o.text,
        detail: o.detail || null,
        source: o.source,
        merged_from: o.mergedFrom,
        url: o.url,
        round: room.round,
      })),
    )
    .select("id, text, source, merged_from, position")
    .order("position");
  if (error) throw new Error(error.message);
  await saveOutput(db, room.id, "options", {
    options: (rows ?? []).map((r) => ({ id: r.id, text: r.text, source: r.source, mergedFrom: r.merged_from })),
    contributions: built.contributions,
    missing: room.stage === "options" ? missingFor(ctx) : [],
  }, room.round);
}

async function fromOptions(ctx: Ctx, reason: StageLogEntry["reason"]) {
  const { db, room } = ctx;
  const problem = await latestOutput(db, room.id, "problem");
  const statement = (problem?.payload as ProblemPayload | undefined)?.statement ?? room.title;
  const { data: subs } = await db
    .from("option_submissions")
    .select("member_id, text")
    .eq("room_id", room.id)
    .order("created_at");
  const byId = new Map(ctx.members.map((m) => [m.id, m]));
  await createOptions(
    ctx,
    statement,
    (subs ?? []).filter((s) => byId.has(s.member_id)).map((s) => ({ member: ref(byId.get(s.member_id)!), text: s.text })),
  );
  await moveTo(ctx, "pick", reason);
}

async function decisionInputs(ctx: Ctx) {
  const { db, room } = ctx;
  const problem = (await latestOutput(db, room.id, "problem"))?.payload as ProblemPayload | undefined;
  const [{ data: options }, { data: picks }, { data: reactions }, { data: comments }] = await Promise.all([
    db.from("options").select("id, text, detail").eq("room_id", room.id).eq("round", room.round).order("position"),
    db.from("picks").select("member_id, option_id, round").eq("room_id", room.id),
    db.from("reactions").select("member_id, option_id, value").eq("room_id", room.id),
    db.from("comments").select("member_id, text").eq("room_id", room.id).eq("round", room.round).order("created_at"),
  ]);
  const participants = new Set(ctx.members.filter(isParticipant).map((m) => m.id));
  const current = new Set((options ?? []).map((o) => o.id));
  return {
    statement: problem?.statement ?? room.title,
    priorities: (problem?.contributions ?? []) as Contribution[],
    options: options ?? [],
    picks: (picks ?? []).map((p) => ({ memberId: p.member_id, optionId: p.option_id, round: p.round })),
    reactions: (reactions ?? [])
      .filter((r) => participants.has(r.member_id) && current.has(r.option_id))
      .map((r): Reaction => ({ memberId: r.member_id, optionId: r.option_id, value: r.value })),
    comments: (comments ?? []).map((c) => ({ memberId: c.member_id, text: c.text })),
  };
}

/** Everyone has reacted: reveal, then discuss (or finish if it's already unanimous). */
async function fromPick(ctx: Ctx, reason: StageLogEntry["reason"]) {
  const { db, room } = ctx;
  const now = new Date().toISOString();
  const inputs = await decisionInputs(ctx);
  if (inputs.options.length === 0) throw new Error("No options to react to.");
  const outcome = tallyReactions(inputs.reactions, inputs.options.map((o) => o.id));
  if (outcome.kind === "unanimous") {
    await finish(ctx, reason, { optionId: outcome.optionId, method: "unanimous", tally: outcome.tally }, { picks_revealed_at: now });
    return;
  }
  const summary = await summarizeReactions({
    statement: inputs.statement,
    members: ctx.members.filter(isParticipant).map(ref),
    options: inputs.options,
    reactions: inputs.reactions,
  });
  const payload: DiscussionPayload = { ...summary, missing: missingFor(ctx) };
  await saveOutput(db, room.id, "discussion", payload, room.round);
  await moveTo(ctx, "discuss", reason, { picks_revealed_at: now });
}

/** Everyone is ready to decide: agreement wins, otherwise the AI suggests a compromise. */
async function fromDiscuss(ctx: Ctx, reason: StageLogEntry["reason"]) {
  const { db, room } = ctx;
  const inputs = await decisionInputs(ctx);
  const outcome = tallyReactions(inputs.reactions, inputs.options.map((o) => o.id));
  if (outcome.kind !== "split") {
    await finish(ctx, reason, { optionId: outcome.optionId, method: outcome.kind, tally: outcome.tally });
    return;
  }
  const rec = await recommend({ ...inputs, members: ctx.members.filter(isParticipant).map(ref) });
  const payload: RecommendPayload = { ...rec, missing: missingFor(ctx) };
  await saveOutput(db, room.id, "recommend", payload, room.round);
  await moveTo(ctx, "compromise", reason);
}

async function fromCompromise(ctx: Ctx, reason: StageLogEntry["reason"]) {
  const rec = await latestOutput(ctx.db, ctx.room.id, "recommend", ctx.room.round);
  const payload = rec?.payload as RecommendPayload | undefined;
  if (reason === "rejected") {
    await moveTo(ctx, "tiebreak", reason);
    return;
  }
  const inputs = await decisionInputs(ctx);
  const tally = tallyReactions(inputs.reactions, inputs.options.map((o) => o.id)).tally;
  await finish(ctx, reason, {
    optionId: payload?.optionId ?? null,
    method: "ai_recommendation",
    tally,
    aiOutputId: rec?.id,
  });
}

async function fromTiebreak(ctx: Ctx, reason: StageLogEntry["reason"]) {
  const { db, room } = ctx;
  const now = new Date().toISOString();
  const inputs = await decisionInputs(ctx);
  // Combine each member's single favourite (their only "love") with the tiebreakers' picks.
  const votes = [...favourites(inputs.reactions).values(), ...inputs.picks.filter((p) => p.round === 2).map((p) => p.optionId)];
  const outcome = tallyPicks(votes);
  const hadTiebreakers = inputs.picks.some((p) => p.round === 2);

  if (hadTiebreakers && outcome.kind !== "split") {
    const method: ResolveMethod = outcome.kind === "unanimous" ? "tiebreak_unanimous" : "tiebreak_majority";
    await finish(ctx, reason, { optionId: outcome.optionId, method, tally: outcome.tally }, { tiebreak_revealed_at: now });
    return;
  }
  const rec = (await latestOutput(db, room.id, "recommend", room.round))?.payload as RecommendPayload | undefined;
  const fc = await finalCall({
    ...inputs,
    members: ctx.members.map(ref),
    rejected: rec ? { optionId: rec.optionId, reasoning: rec.reasoning } : null,
  });
  const id = await saveOutput(db, room.id, "final", { ...fc, missing: missingFor(ctx) }, room.round);
  await finish(ctx, reason, { optionId: fc.optionId, method: "ai_final_call", tally: outcome.tally, aiOutputId: id }, {
    tiebreak_revealed_at: now,
  });
}

// ---------------------------------------------------------------- another round

/**
 * Start another round from a shortlist: same people and problem, a sharper
 * question, fresh options. Allowed while discussing or after a decision.
 */
/** A problem the person can fix (shown to them), as opposed to a failure. */
export class RoundError extends Error {}

export async function startRound(
  roomId: string,
  startedBy: string,
  args: { mode: "narrow"; optionIds: string[] } | { mode: "restart" },
): Promise<void> {
  const db = createAdminClient();
  // The room may still be finishing its last step; wait a little for it.
  let room: RoomRow | null = null;
  for (let i = 0; i < 20 && !room; i++) {
    room = await claim(db, roomId, true);
    if (!room) await new Promise((r) => setTimeout(r, 500));
  }
  if (!room) throw new RoundError("The room is busy. Try again in a moment.");
  let error: string | null = null;
  try {
    if (room.round >= 20) throw new RoundError("That's a lot of rounds. Start a new decision instead.");
    const ctx = await loadCtx(db, room);
    const starter = ctx.members.find((m) => m.id === startedBy);
    const next = room.round + 1;

    if (args.mode === "restart") {
      if (room.stage === "problem") throw new RoundError("You're already at the start.");
      const payload: RoundPayload = {
        mode: "restart",
        round: next,
        question: "",
        segments: [],
        contributions: [],
        shortlist: [],
        startedBy,
        startedByName: starter?.display_name ?? "Someone",
        previousResult: null,
      };
      await saveOutput(db, room.id, "round", payload, next);
      for (const t of ["submissions", "problem_entries", "option_submissions", "picks"])
        await db.from(t).delete().eq("room_id", room.id);
      await moveTo(ctx, "problem", "forced", {
        round: next,
        result: null,
        picks_revealed_at: null,
        parts_revealed_at: null,
        tiebreak_revealed_at: null,
      });
      return;
    }

    if (room.stage !== "discuss" && room.stage !== "done")
      throw new RoundError("You can narrow it down while discussing or once decided.");
    const optionIds = args.optionIds;
    const inputs = await decisionInputs(ctx);
    const shortlist = inputs.options.filter((o) => optionIds.includes(o.id));
    if (shortlist.length === 0) throw new RoundError("Pick at least one option to carry forward.");

    const framed = await frameRound({
      kind: room.use_case,
      statement: inputs.statement,
      members: ctx.members.filter(isParticipant).map(ref),
      shortlist,
      reactions: inputs.reactions,
      comments: inputs.comments,
    });
    const payload: RoundPayload = {
      ...framed,
      mode: "narrow",
      round: next,
      shortlist: shortlist.map((o) => ({ id: o.id, text: o.text })),
      startedBy,
      startedByName: starter?.display_name ?? "Someone",
      previousResult: room.stage === "done" ? ((await db.from("rooms").select("result").eq("id", room.id).single()).data?.result ?? null) : null,
    };
    await saveOutput(db, room.id, "round", payload, next);

    // Clear per-round progress and private option ideas; keep the problem and the history.
    await db.from("submissions").delete().eq("room_id", room.id).neq("step", "problem");
    await db.from("option_submissions").delete().eq("room_id", room.id);
    await db.from("picks").delete().eq("room_id", room.id);

    // With AI-only options, build them now and go straight to reacting.
    const fresh = { ...ctx, room: { ...room, round: next } };
    if (room.options_source === "ai_all") await createOptions(fresh, inputs.statement, []);
    await moveTo(fresh, room.options_source === "ai_all" ? "pick" : "options", "forced", {
      round: next,
      result: null,
      picks_revealed_at: null,
      parts_revealed_at: null,
      tiebreak_revealed_at: null,
    });
  } catch (err) {
    if (!(err instanceof RoundError)) error = err instanceof Error ? err.message : String(err);
    throw err;
  } finally {
    await release(db, roomId, error);
  }
}

// ---------------------------------------------------------------- entry point

/**
 * Try to move a room to its next stage. Safe to call often and concurrently:
 * a lock on the room row means only one caller does the work.
 * `force` = creator pressed "move on now".
 */
export async function advance(roomId: string, opts: { force?: boolean } = {}): Promise<void> {
  const db = createAdminClient();
  // Cheap check without the lock first, so ordinary submissions don't briefly
  // lock the room (which would bounce someone else submitting at the same time).
  const { data: peek } = await db.from("rooms").select("*").eq("id", roomId).maybeSingle();
  if (!peek || peek.stage === "done" || peek.busy) return;
  if (!(await readiness(await loadCtx(db, peek as RoomRow), !!opts.force)).ready) return;

  const room = await claim(db, roomId);
  if (!room) return;
  let error: string | null = null;
  try {
    const ctx = await loadCtx(db, room);
    const r = await readiness(ctx, !!opts.force);
    if (!r.ready) return;
    switch (room.stage) {
      case "problem":
        await fromProblem(ctx, r.reason);
        break;
      case "parts":
        await fromParts(ctx, r.reason);
        break;
      case "options":
        await fromOptions(ctx, r.reason);
        break;
      case "pick":
        await fromPick(ctx, r.reason);
        break;
      case "discuss":
        await fromDiscuss(ctx, r.reason);
        break;
      case "compromise":
        await fromCompromise(ctx, r.reason);
        break;
      case "tiebreak":
        await fromTiebreak(ctx, r.reason);
        break;
    }
  } catch (err) {
    console.error("advance failed", roomId, err);
    error = err instanceof Error ? err.message : String(err);
  } finally {
    await release(db, roomId, error);
  }
}

/** Advance every room whose deadline has passed. Called by cron. */
export async function advanceOverdue(): Promise<number> {
  const db = createAdminClient();
  const { data } = await db
    .from("rooms")
    .select("id")
    .neq("stage", "done")
    .lt("stage_deadline", new Date().toISOString())
    .limit(50);
  for (const r of data ?? []) await advance(r.id);
  return data?.length ?? 0;
}
