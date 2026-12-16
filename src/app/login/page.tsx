import { LoginForm } from "@/components/LoginForm";

// Per-user page (reads the session): render per request.
export const instant = false;

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const sp = await searchParams;
  const next = typeof sp.next === "string" && sp.next.startsWith("/") ? sp.next : "/";
  return (
    <div className="space-y-4 pt-6">
      <h1 className="text-2xl font-semibold">Sign in</h1>
      {sp.error === "link" && (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          That link didn&apos;t work (it may have expired or been opened in another browser). Ask for a new one below,
          or use the 6-digit code.
        </p>
      )}
      <LoginForm next={next} />
    </div>
  );
}
