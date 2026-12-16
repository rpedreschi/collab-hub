import { NextResponse } from "next/server";
import { z } from "zod";
import { getUser } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createInvite } from "@/lib/invites";

const CreateRoom = z.object({
  title: z.string().trim().min(1).max(200),
  useCase: z.string().max(40).default("other"),
  displayName: z.string().trim().min(1).max(60),
  mode: z.enum(["live", "async"]),
  addPolicy: z.enum(["direct", "nominate"]),
  optionsSource: z.enum(["fill", "ai_all"]),
  deadlineHours: z.number().int().min(1).max(720).default(24),
  invites: z
    .array(z.object({ email: z.string().email().optional().or(z.literal("")), name: z.string().max(60).optional() }))
    .max(20)
    .default([]),
});

export async function POST(req: Request) {
  const { user } = await getUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });

  const parsed = CreateRoom.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message }, { status: 400 });
  const b = parsed.data;

  const db = createAdminClient();
  const { data: room, error } = await db
    .from("rooms")
    .insert({
      title: b.title,
      use_case: b.useCase,
      created_by: user.id,
      mode: b.mode,
      add_policy: b.addPolicy,
      options_source: b.optionsSource,
      deadline_hours: b.deadlineHours,
      stage_deadline:
        b.mode === "async" ? new Date(Date.now() + b.deadlineHours * 3600 * 1000).toISOString() : null,
    })
    .select("id")
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const { data: me, error: mErr } = await db
    .from("members")
    .insert({ room_id: room.id, user_id: user.id, display_name: b.displayName, role: "creator", color: 0 })
    .select("id")
    .single();
  if (mErr) return NextResponse.json({ error: mErr.message }, { status: 500 });

  await db.from("profiles").update({ display_name: b.displayName }).eq("id", user.id);

  // Founding invites are always direct, whatever the add policy for later.
  const links = [];
  // One reusable link for a group chat, plus one per named email.
  links.push(await createInvite(db, { roomId: room.id, invitedBy: me.id, role: "member" }));
  for (const inv of b.invites) {
    if (!inv.email && !inv.name) continue;
    links.push(
      await createInvite(db, { roomId: room.id, invitedBy: me.id, email: inv.email || null, name: inv.name, role: "member" }),
    );
  }
  // Emails that didn't go out (e.g. Supabase's hourly email limit), so the
  // creator knows to share the link by hand.
  const unsent = links.filter((l) => l.email && !l.emailed).length;
  return NextResponse.json({ id: room.id, invites: links, unsent });
}
