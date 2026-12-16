import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

// Landing for email links.
// - token_hash links: GET only shows a "Tap to sign in" page (/auth/continue);
//   the one-time token is used by the POST from that page. Link previews
//   (iMessage, Slack, Gmail scanners) only GET, so they can't burn the link.
// - code links (Supabase's default template, same-browser PKCE): exchanged on
//   GET; a preview bot lacks the browser's verifier cookie so it can't use them.

function safeNext(raw: string | null): string {
  const next = raw ?? "/";
  return next.startsWith("/") && !next.startsWith("//") ? next : "/";
}

function fail(origin: string, next: string) {
  return NextResponse.redirect(new URL(`/login?error=link&next=${encodeURIComponent(next)}`, origin), 303);
}

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const next = safeNext(url.searchParams.get("next"));
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type");
  const code = url.searchParams.get("code");

  if (tokenHash && type) {
    const cont = new URL("/auth/continue", url.origin);
    cont.searchParams.set("token_hash", tokenHash);
    cont.searchParams.set("type", type);
    cont.searchParams.set("next", next);
    return NextResponse.redirect(cont);
  }
  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(new URL(next, url.origin));
  }
  return fail(url.origin, next);
}

export async function POST(request: NextRequest) {
  const url = new URL(request.url);
  const form = await request.formData();
  const next = safeNext(form.get("next")?.toString() ?? null);
  // Only accept the form from our own pages (stops cross-site login tricks).
  const origin = request.headers.get("origin");
  if (origin && origin !== url.origin) return fail(url.origin, next);

  const tokenHash = form.get("token_hash")?.toString();
  const type = form.get("type")?.toString() as EmailOtpType | undefined;
  if (!tokenHash || !type) return fail(url.origin, next);

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
  if (error) return fail(url.origin, next);
  return NextResponse.redirect(new URL(next, url.origin), 303);
}
