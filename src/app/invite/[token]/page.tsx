import { getUser } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { LoginForm } from "@/components/LoginForm";
import { AcceptInvite } from "@/components/AcceptInvite";

// Per-user page (reads the session): render per request.
export const instant = false;

export default async function InvitePage({ params }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  const { supabase, user } = await getUser();

  // Show the room title to the invitee. They aren't a member yet, so read with
  // the service role, exposing only the title and who invited them.
  const db = createAdminClient();
  const { data: invite } = await db
    .from("invites")
    .select("status, role, name, rooms(title, stage), members(display_name)")
    .eq("token", token)
    .maybeSingle();

  if (!invite || invite.status === "revoked")
    return <p className="pt-6 text-stone-600">This invite link isn&apos;t valid any more.</p>;

  const room = invite.rooms as unknown as { title: string; stage: string } | null;
  const inviter = (invite.members as unknown as { display_name: string } | null)?.display_name;

  let defaultName = invite.name ?? "";
  if (user) {
    const { data: p } = await supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle();
    defaultName = defaultName || p?.display_name || "";
  }

  return (
    <div className="space-y-4 pt-6">
      <p className="text-sm text-stone-500">{inviter ? `${inviter} invited you to` : "You're invited to"}</p>
      <h1 className="text-2xl font-semibold">{room?.title}</h1>
      {invite.role === "tiebreaker" && (
        <p className="rounded-xl bg-violet-50 p-3 text-sm text-violet-900">
          You&apos;re here to break a tie. You&apos;ll see the shared problem and the options, then make one pick.
        </p>
      )}
      {user ? <AcceptInvite token={token} defaultName={defaultName} /> : <LoginForm next={`/invite/${token}`} />}
    </div>
  );
}
