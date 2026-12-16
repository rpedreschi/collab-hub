import { redirect } from "next/navigation";
import { getUser } from "@/lib/supabase/server";
import { RoomView } from "@/components/room/RoomView";

export default async function RoomPage({ params }: PageProps<"/rooms/[id]">) {
  const { id } = await params;
  const { user } = await getUser();
  if (!user) redirect(`/login?next=/rooms/${id}`);
  return <RoomView roomId={id} />;
}
