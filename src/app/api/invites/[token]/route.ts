import { NextResponse } from "next/server";
import { z } from "zod";
import { getUser } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

const Accept = z.object({ displayName: z.string().trim().min(1).max(60) });

export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const { user } = await getUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const parsed = Accept.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Add your name." }, { status: 400 });

  const db = createAdminClient();
  const { data: invite } = await db.from("invites").select("*").eq("token", token).maybeSingle();
  if (!invite || invite.status === "revoked")
    return NextResponse.json({ error: "This invite link isn't valid any more." }, { status: 404 });

  const { data: existing } = await db
    .from("members")
    .select("id")
    .eq("room_id", invite.room_id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (existing) return NextResponse.json({ roomId: invite.room_id });

  // A plain link (no email or name) is reusable, for a group chat. Links made
  // for a specific person, and all tiebreaker links, work once.
  const singleUse = !!invite.email || !!invite.name || invite.role === "tiebreaker";
  if (singleUse && invite.status === "accepted")
    return NextResponse.json({ error: "This invite was already used." }, { status: 409 });

  const { data: room } = await db.from("rooms").select("stage").eq("id", invite.room_id).single();
  if (room?.stage === "done")
    return NextResponse.json({ error: "This decision is already made." }, { status: 409 });

  const role = room?.stage === "tiebreak" ? "tiebreaker" : invite.role;
  const { count } = await db
    .from("members")
    .select("id", { count: "exact", head: true })
    .eq("room_id", invite.room_id);

  const { error } = await db.from("members").insert({
    room_id: invite.room_id,
    user_id: user.id,
    display_name: parsed.data.displayName,
    role,
    color: count ?? 0,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  if (singleUse)
    await db.from("invites").update({ status: "accepted", accepted_by: user.id }).eq("id", invite.id);
  await db.from("profiles").update({ display_name: parsed.data.displayName }).eq("id", user.id);
  return NextResponse.json({ roomId: invite.room_id });
}
