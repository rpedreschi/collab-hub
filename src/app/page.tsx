import Link from "next/link";
import { getUser } from "@/lib/supabase/server";
import { LoginForm } from "@/components/LoginForm";
import { SignOut } from "@/components/SignOut";
import { stepFor, type MemberRow } from "@/lib/engine";
import { STAGES, type Stage } from "@/lib/types";

// Per-user page (reads the session): render per request.
export const instant = false;

export default async function Home() {
  const { supabase, user } = await getUser();

  if (!user)
    return (
      <div className="space-y-6 pt-6">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Decide together.</h1>
          <p className="mt-2 text-stone-600">
            Everyone says what matters privately. The AI merges it, you each pick, and it finds agreement or a fair
            compromise, showing how each person shaped the result.
          </p>
        </div>
        <LoginForm />
      </div>
    );

  const { data: mine } = await supabase
    .from("members")
    .select("*, rooms(*)")
    .eq("user_id", user.id)
    .order("joined_at", { ascending: false });
  const roomIds = (mine ?? []).map((m) => m.room_id);
  const { data: subs } = roomIds.length
    ? await supabase.from("submissions").select("room_id, member_id, step").in("room_id", roomIds)
    : { data: [] };

  const rows = (mine ?? []).map((m) => {
    const room = m.rooms as { id: string; title: string; stage: Stage; busy: boolean; stage_deadline: string | null };
    const step = stepFor(room.stage, (m as MemberRow).role);
    const done = (subs ?? []).some((s) => s.room_id === room.id && s.member_id === m.id && s.step === step);
    return { room, waiting: !!step && !done && !room.busy };
  });
  rows.sort((a, b) => Number(b.waiting) - Number(a.waiting));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Your decisions</h1>
        <SignOut />
      </div>
      <Link href="/rooms/new" className="btn-primary w-full">
        + New decision
      </Link>
      {rows.length === 0 && <p className="text-stone-500">No decisions yet. Start one above.</p>}
      <ul className="space-y-2">
        {rows.map(({ room, waiting }) => (
          <li key={room.id}>
            <Link href={`/rooms/${room.id}`} className="card flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate font-medium">{room.title}</div>
                <div className="text-sm text-stone-500">
                  {STAGES.find((s) => s.key === room.stage)?.label}
                  {room.busy && " · AI is working"}
                </div>
              </div>
              {waiting && (
                <span className="shrink-0 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900">
                  Waiting on you
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
