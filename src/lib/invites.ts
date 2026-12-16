import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";

export const inviteUrl = (token: string) => `${env.siteUrl()}/invite/${token}`;

export async function createInvite(
  db: SupabaseClient,
  args: { roomId: string; invitedBy: string | null; email?: string | null; name?: string | null; role: "member" | "tiebreaker" },
) {
  const { data, error } = await db
    .from("invites")
    .insert({
      room_id: args.roomId,
      invited_by: args.invitedBy,
      email: args.email?.trim().toLowerCase() || null,
      name: args.name?.trim() || null,
      role: args.role,
    })
    .select("id, token, email")
    .single();
  if (error) throw new Error(error.message);
  const url = inviteUrl(data.token);
  const confirmUrl = `${env.siteUrl()}/auth/confirm?next=${encodeURIComponent(`/invite/${data.token}`)}`;
  const emailed = data.email ? await sendInviteEmail(db, data.email, confirmUrl) : false;
  return { id: data.id as string, token: data.token as string, url, email: data.email as string | null, emailed };
}

/**
 * Emails the invite link using Supabase Auth's own emails: an "invite" email
 * for new people, a magic link for people who already have an account. Both
 * land on /auth/confirm and then redirect to the invite page. Returns false if
 * sending failed (the link can still be shared by hand).
 */
async function sendInviteEmail(db: SupabaseClient, email: string, url: string): Promise<boolean> {
  const invited = await db.auth.admin.inviteUserByEmail(email, { redirectTo: url });
  if (!invited.error) return true;
  const otp = await db.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: url, shouldCreateUser: false },
  });
  if (otp.error) console.warn("invite email failed", otp.error.message);
  return !otp.error;
}
