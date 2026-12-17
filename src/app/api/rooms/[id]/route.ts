import { NextResponse, after } from "next/server";
import { z } from "zod";
import { getUser } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadRoomState } from "@/lib/state";
import { advance, isParticipant, RoundError, startRound, type MemberRow, type RoomRow } from "@/lib/engine";
import { createInvite } from "@/lib/invites";
import { followupQuestions, nominationAdvice } from "@/lib/ai";
import type { Followup } from "@/lib/followups";
import type { PartsPayload, ProblemPayload } from "@/lib/types";

export const maxDuration = 300; // AI steps run in after() on this function

type Ctx = { params: Promise<{ id: string }> };

// ---------------------------------------------------------------- GET: room state for the caller

export async function GET(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const { supabase, user } = await getUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const state = await loadRoomState(supabase, id, user.id);
  if (!state) return NextResponse.json({ error: "Room not found." }, { status: 404 });

  // Lazy deadline check: whoever opens the room nudges it forward.
  const r = state.room;
  if (r.stage !== "done" && r.stage_deadline && new Date(r.stage_deadline) <= new Date())
    after(() => advance(id));
  return NextResponse.json(state);
}

// ---------------------------------------------------------------- POST: actions

const Action = z.discriminatedUnion("type", [
  z.object({ type: z.literal("submit_problem"), text: z.string().trim().min(1).max(4000) }),
  z.object({ type: z.literal("submit_options"), texts: z.array(z.string().trim().min(1).max(500)).max(10) }),
  z.object({ type: z.literal("pick"), optionId: z.string().uuid() }),
  z.object({ type: z.literal("react"), optionId: z.string().uuid(), value: z.enum(["love", "fine", "no"]) }),
  z.object({ type: z.literal("comment"), text: z.string().trim().min(1).max(1000) }),
  z.object({ type: z.literal("ready"), ready: z.boolean() }),
  z.object({ type: z.literal("narrow"), optionIds: z.array(z.string().uuid()).min(1).max(20) }),
  z.object({ type: z.literal("restart") }),
  z.object({ type: z.literal("react_part"), choiceId: z.string().max(20), value: z.enum(["love", "fine", "no"]) }),
  z.object({ type: z.literal("answer_followups"), answers: z.array(z.string().max(500)).max(2) }),
  z.object({ type: z.literal("respond_compromise"), accept: z.boolean() }),
  z.object({ type: z.literal("invite"), email: z.string().email().optional().or(z.literal("")), name: z.string().max(60).optional() }),
  z.object({ type: z.literal("tiebreak_done") }),
  z.object({ type: z.literal("nominate"), name: z.string().trim().min(1).max(60), email: z.string().email().optional().or(z.literal("")), reason: z.string().max(500).optional() }),
  z.object({ type: z.literal("vote_nomination"), nominationId: z.string().uuid(), approve: z.boolean() }),
  z.object({ type: z.literal("decide_nomination"), nominationId: z.string().uuid(), approve: z.boolean() }),
  z.object({ type: z.literal("advance"), force: z.boolean().default(false) }),
]);

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const { user } = await getUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });

  const parsed = Action.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Bad request" }, { status: 400 });

  const db = createAdminClient();
  const [{ data: room }, { data: members }] = await Promise.all([
    db.from("rooms").select("*").eq("id", id).maybeSingle(),
    db.from("members").select("*").eq("room_id", id),
  ]);
  const me = (members as MemberRow[] | null)?.find((m) => m.user_id === user.id);
  if (!room || !me) return NextResponse.json({ error: "Room not found." }, { status: 404 });

  try {
    const result = await handle(db, room as RoomRow, me, (members ?? []) as MemberRow[], parsed.data);
    // After any action, see if the room can move on. Runs after the response.
    after(() => advance(id, { force: parsed.data.type === "advance" && parsed.data.force }));
    return NextResponse.json(result ?? { ok: true });
  } catch (e) {
    if (e instanceof HttpError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error(e);
    return NextResponse.json({ error: "Something went wrong." }, { status: 500 });
  }
}

type Db = ReturnType<typeof createAdminClient>;

async function markSubmitted(db: Db, roomId: string, memberId: string, step: string) {
  await db.from("submissions").upsert({ room_id: roomId, member_id: memberId, step }, { onConflict: "room_id,member_id,step" });
}

function requireStage(room: RoomRow, ...stages: RoomRow["stage"][]) {
  if (!stages.includes(room.stage)) throw new HttpError(409, "The room has moved on. Refresh to catch up.");
  if (room.busy) throw new HttpError(409, "Hang on, the AI is working on the last step.");
}

async function handle(db: Db, room: RoomRow, me: MemberRow, members: MemberRow[], a: z.infer<typeof Action>) {
  const participant = isParticipant(me);
  switch (a.type) {
    case "submit_problem": {
      requireStage(room, "problem");
      if (!participant) throw new HttpError(403, "Tiebreakers only pick.");
      await db.from("problem_entries").upsert(
        {
          room_id: room.id,
          member_id: me.id,
          text: a.text,
          submitted_at: new Date().toISOString(),
          followups: [],
          followup_status: "none",
        },
        { onConflict: "room_id,member_id" },
      );
      // Too vague to give good options? Ask them (privately) first. If the AI
      // is slow or fails, just carry on without questions.
      const questions = await Promise.race([
        followupQuestions({ title: room.title, text: a.text, kind: room.use_case }).catch(() => [] as string[]),
        new Promise<string[]>((r) => setTimeout(() => r([]), 25000)),
      ]);
      if (questions.length) {
        const followups: Followup[] = questions.map((question) => ({ question, answer: null }));
        await db
          .from("problem_entries")
          .update({ followups, followup_status: "asked" })
          .eq("room_id", room.id)
          .eq("member_id", me.id);
        await db.from("submissions").delete().eq("room_id", room.id).eq("member_id", me.id).eq("step", "problem");
        return { followups };
      }
      await markSubmitted(db, room.id, me.id, "problem");
      return;
    }
    case "answer_followups": {
      requireStage(room, "problem");
      const { data: entry } = await db
        .from("problem_entries")
        .select("followups, followup_status")
        .eq("room_id", room.id)
        .eq("member_id", me.id)
        .maybeSingle();
      if (!entry || entry.followup_status !== "asked") throw new HttpError(409, "There's nothing to answer.");
      const followups = (entry.followups as Followup[]).map((f, i) => ({ ...f, answer: a.answers[i]?.trim() || null }));
      await db
        .from("problem_entries")
        .update({ followups, followup_status: "done" })
        .eq("room_id", room.id)
        .eq("member_id", me.id);
      await markSubmitted(db, room.id, me.id, "problem");
      return;
    }
    case "submit_options": {
      requireStage(room, "options");
      if (!participant) throw new HttpError(403, "Tiebreakers only pick.");
      await db.from("option_submissions").delete().eq("room_id", room.id).eq("member_id", me.id);
      if (a.texts.length)
        await db.from("option_submissions").insert(a.texts.map((text) => ({ room_id: room.id, member_id: me.id, text })));
      await markSubmitted(db, room.id, me.id, "options");
      return;
    }
    case "react": {
      requireStage(room, "pick", "discuss");
      if (!participant) throw new HttpError(403, "Tiebreakers pick one option instead.");
      const { data: opts } = await db.from("options").select("id").eq("room_id", room.id).eq("round", room.round);
      if (!(opts ?? []).some((o) => o.id === a.optionId)) throw new HttpError(400, "That option isn't in this round.");
      await db.from("reactions").upsert(
        { room_id: room.id, member_id: me.id, option_id: a.optionId, value: a.value, updated_at: new Date().toISOString() },
        { onConflict: "room_id,member_id,option_id" },
      );
      // Done reacting once every option in this round has a reaction.
      const { count } = await db
        .from("reactions")
        .select("option_id", { count: "exact", head: true })
        .eq("room_id", room.id)
        .eq("member_id", me.id)
        .in("option_id", (opts ?? []).map((o) => o.id));
      if ((count ?? 0) >= (opts ?? []).length) await markSubmitted(db, room.id, me.id, "react");
      return;
    }
    case "react_part": {
      requireStage(room, "parts");
      if (!participant) throw new HttpError(403, "Tiebreakers don't do this step.");
      const { data: out } = await db
        .from("ai_outputs")
        .select("payload")
        .eq("room_id", room.id)
        .eq("kind", "parts")
        .eq("round", room.round)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      const choiceIds = ((out?.payload as PartsPayload | undefined)?.parts ?? []).flatMap((p) => p.choices.map((c) => c.id));
      if (!choiceIds.includes(a.choiceId)) throw new HttpError(400, "That choice isn't in this round.");
      await db.from("part_reactions").upsert(
        { room_id: room.id, member_id: me.id, round: room.round, choice_id: a.choiceId, value: a.value, updated_at: new Date().toISOString() },
        { onConflict: "room_id,member_id,round,choice_id" },
      );
      const { count } = await db
        .from("part_reactions")
        .select("choice_id", { count: "exact", head: true })
        .eq("room_id", room.id)
        .eq("member_id", me.id)
        .eq("round", room.round);
      if ((count ?? 0) >= choiceIds.length) await markSubmitted(db, room.id, me.id, "parts");
      return;
    }
    case "comment": {
      requireStage(room, "discuss", "compromise", "tiebreak");
      await db.from("comments").insert({ room_id: room.id, member_id: me.id, text: a.text, round: room.round });
      return;
    }
    case "narrow":
    case "restart": {
      if (!participant) throw new HttpError(403, "Only original members can do this.");
      try {
        await startRound(room.id, me.id, a.type === "narrow" ? { mode: "narrow", optionIds: a.optionIds } : { mode: "restart" });
      } catch (e) {
        if (e instanceof RoundError) throw new HttpError(409, e.message);
        throw e;
      }
      return;
    }
    case "ready": {
      requireStage(room, "discuss");
      if (!participant) throw new HttpError(403, "Only original members do this.");
      if (a.ready) await markSubmitted(db, room.id, me.id, "discuss_ready");
      else
        await db.from("submissions").delete().eq("room_id", room.id).eq("member_id", me.id).eq("step", "discuss_ready");
      return;
    }
    case "pick": {
      if (participant) throw new HttpError(400, "React to each option instead.");
      const round = 2;
      requireStage(room, "tiebreak");
      const { data: opt } = await db.from("options").select("id").eq("id", a.optionId).eq("room_id", room.id).eq("round", room.round).maybeSingle();
      if (!opt) throw new HttpError(400, "That option isn't in this room.");
      await db.from("picks").upsert(
        { room_id: room.id, member_id: me.id, option_id: a.optionId, round, submitted_at: new Date().toISOString() },
        { onConflict: "room_id,member_id,round" },
      );
      await markSubmitted(db, room.id, me.id, `pick${round}`);
      return;
    }
    case "respond_compromise": {
      requireStage(room, "compromise");
      if (!participant) throw new HttpError(403, "Only original members respond to the compromise.");
      const { data: rec } = await db
        .from("ai_outputs")
        .select("id")
        .eq("room_id", room.id)
        .eq("kind", "recommend")
        .eq("round", room.round)
        .order("created_at", { ascending: false })
        .limit(1)
        .single();
      if (!rec) throw new HttpError(409, "No compromise yet.");
      await db.from("compromise_responses").upsert(
        { room_id: room.id, member_id: me.id, ai_output_id: rec.id, accept: a.accept },
        { onConflict: "room_id,member_id,ai_output_id" },
      );
      await markSubmitted(db, room.id, me.id, "compromise");
      return;
    }
    case "invite": {
      // Anyone can be added at any point, even after a decision (they join the next round).
      // During a tiebreak, new people join as tiebreakers.
      if (!participant) throw new HttpError(403, "Tiebreakers can't invite.");
      const role = room.stage === "tiebreak" ? "tiebreaker" : "member";
      if (role === "member" && room.add_policy === "nominate" && me.role !== "creator")
        throw new HttpError(403, "This room adds people by nomination. Nominate them instead.");
      const inv = await createInvite(db, { roomId: room.id, invitedBy: me.id, email: a.email || null, name: a.name, role });
      return { invite: inv };
    }
    case "tiebreak_done": {
      requireStage(room, "tiebreak");
      if (!participant) throw new HttpError(403, "Only original members do this.");
      await markSubmitted(db, room.id, me.id, "tiebreak_done");
      return;
    }
    case "nominate": {
      if (room.add_policy !== "nominate") throw new HttpError(400, "This room lets people invite directly.");
      if (!participant) throw new HttpError(403, "Tiebreakers can't nominate.");
      if (room.stage === "tiebreak") throw new HttpError(409, "Invite tiebreakers instead while the tiebreak is on.");
      const { data: nom, error } = await db
        .from("nominations")
        .insert({ room_id: room.id, nominated_by: me.id, name: a.name, email: a.email || null, reason: a.reason || null })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      await settleNomination(db, room, members, nom.id);
      return;
    }
    case "vote_nomination": {
      const { data: nom } = await db.from("nominations").select("*").eq("id", a.nominationId).eq("room_id", room.id).maybeSingle();
      if (!nom || nom.status !== "voting") throw new HttpError(409, "Voting on this person is closed.");
      if (nom.nominated_by === me.id || !participant) throw new HttpError(403, "You can't vote on this one.");
      await db.from("nomination_votes").upsert(
        { nomination_id: nom.id, member_id: me.id, approve: a.approve },
        { onConflict: "nomination_id,member_id" },
      );
      await settleNomination(db, room, members, nom.id);
      return;
    }
    case "decide_nomination": {
      const { data: nom } = await db.from("nominations").select("*").eq("id", a.nominationId).eq("room_id", room.id).maybeSingle();
      if (!nom || nom.status !== "split") throw new HttpError(409, "Nothing to decide here.");
      if (nom.nominated_by !== me.id) throw new HttpError(403, "The person who nominated them decides.");
      await finalizeNomination(db, room, nom, a.approve);
      return;
    }
    case "advance": {
      if (a.force && me.role !== "creator") throw new HttpError(403, "Only the room's creator can move things along.");
      return;
    }
  }
}

async function settleNomination(db: Db, room: RoomRow, members: MemberRow[], nominationId: string) {
  const { data: nom } = await db.from("nominations").select("*").eq("id", nominationId).single();
  const voters = members.filter((m) => isParticipant(m) && m.id !== nom.nominated_by);
  const { data: votes } = await db.from("nomination_votes").select("member_id, approve").eq("nomination_id", nominationId);
  const v = (votes ?? []).filter((x) => voters.some((m) => m.id === x.member_id));
  if (voters.length > 0 && v.length < voters.length) return; // still voting

  const yes = v.filter((x) => x.approve).length;
  const no = v.length - yes;
  if (voters.length === 0 || yes > no) return finalizeNomination(db, room, nom, true);
  if (no > yes) return finalizeNomination(db, room, nom, false);

  // Split: AI gives advice, the nominator decides.
  const { data: problem } = await db
    .from("ai_outputs")
    .select("payload")
    .eq("room_id", room.id)
    .eq("kind", "problem")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  let advice = null;
  try {
    const out = await nominationAdvice({
      title: room.title,
      statement: (problem?.payload as ProblemPayload | undefined)?.statement ?? null,
      nominee: nom.name,
      reason: nom.reason,
      votes: v.map((x) => ({ name: members.find((m) => m.id === x.member_id)?.display_name ?? "?", approve: x.approve })),
    });
    advice = { nominationId, ...out };
    await db.from("ai_outputs").insert({ room_id: room.id, kind: "nomination", payload: advice });
  } catch (e) {
    console.error("nomination advice failed", e);
  }
  await db.from("nominations").update({ status: "split", ai_advice: advice }).eq("id", nominationId);
}

async function finalizeNomination(
  db: Db,
  room: RoomRow,
  nom: { id: string; nominated_by: string; email: string | null; name: string },
  approve: boolean,
) {
  if (!approve) {
    await db.from("nominations").update({ status: "rejected" }).eq("id", nom.id);
    return;
  }
  const inv = await createInvite(db, { roomId: room.id, invitedBy: nom.nominated_by, email: nom.email, name: nom.name, role: "member" });
  await db.from("nominations").update({ status: "approved", invite_id: inv.id }).eq("id", nom.id);
}
