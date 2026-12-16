import { NextResponse } from "next/server";
import { advanceOverdue } from "@/lib/engine";
import { env } from "@/lib/env";

export const maxDuration = 300;

// Vercel Cron (or Supabase pg_cron + pg_net) calls this with
// "Authorization: Bearer $CRON_SECRET".
export async function GET(req: Request) {
  const secret = env.cronSecret();
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`)
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const advanced = await advanceOverdue();
  return NextResponse.json({ checked: advanced });
}
