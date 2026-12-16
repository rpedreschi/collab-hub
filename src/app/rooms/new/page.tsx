import { redirect } from "next/navigation";
import { getUser } from "@/lib/supabase/server";
import { CreateRoomForm } from "@/components/CreateRoomForm";

export default async function NewRoom() {
  const { supabase, user } = await getUser();
  if (!user) redirect("/login?next=/rooms/new");
  const { data: profile } = await supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle();
  return <CreateRoomForm defaultName={profile?.display_name ?? ""} />;
}
