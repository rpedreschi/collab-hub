// Shown when someone opens a sign-in link. Signing in happens only when they
// tap the button, so link previews can't use up the one-time link.
export const instant = false;

export default async function Continue({ searchParams }: PageProps<"/auth/continue">) {
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const tokenHash = one(sp.token_hash);
  const type = one(sp.type);
  const next = one(sp.next) || "/";

  return (
    <div className="mx-auto max-w-md space-y-4 pt-8">
      <h1 className="text-2xl font-semibold">Sign in to Collaboration Hub</h1>
      <form method="post" action="/auth/confirm" className="card space-y-3">
        <input type="hidden" name="token_hash" value={tokenHash} />
        <input type="hidden" name="type" value={type} />
        <input type="hidden" name="next" value={next} />
        <p className="text-stone-600">Tap below to finish signing in on this device.</p>
        <button type="submit" className="btn-primary w-full">
          Tap to sign in
        </button>
      </form>
    </div>
  );
}
