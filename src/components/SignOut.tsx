"use client";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export function SignOut() {
  const router = useRouter();
  return (
    <button
      className="text-sm text-stone-500 underline"
      onClick={async () => {
        await createClient().auth.signOut();
        router.refresh();
      }}
    >
      Sign out
    </button>
  );
}
