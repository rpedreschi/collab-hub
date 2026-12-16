# Collaboration Hub

Two or more people make a decision together. Each person privately describes the problem and adds options; the AI merges them; everyone picks privately; the app finds agreement or recommends a compromise, and shows how each person's input shaped the result.

Stack: Next.js 16 (App Router, TypeScript), Tailwind 4, Supabase (Postgres, magic-link auth, Realtime, RLS), Anthropic API (`claude-sonnet-5-5`, server-side only), Vercel.

## How it works

| Stage | What happens | Moves on when |
|---|---|---|
| `problem` | Each member privately writes what they're deciding and what matters | everyone submitted, deadline, or creator "Move on now" → AI `mergeProblem` |
| `options` | Members privately add options (skipped in "AI creates all" rooms) | same → AI `buildOptions` |
| `pick` | Everyone picks privately | same → unanimous/majority = **done**, else AI `recommend` |
| `compromise` | Everyone accepts or rejects the AI's compromise | any reject → `tiebreak`; all accept or deadline → **done** |
| `tiebreak` | Each member may invite tiebreakers, who see the problem + options and pick | all members done inviting and all tiebreakers picked → majority = **done**, else AI `finalCall` → **done** |

Key code:

- `supabase/migrations/` – schema, RLS policies, realtime publication
- `src/lib/engine.ts` – the stage machine (server only, with a row lock so concurrent submits don't double-advance)
- `src/lib/ai.ts` – the AI calls: Zod-validated structured output, one retry on invalid JSON, member text passed as data, attribution mapped back to member ids
- `src/lib/state.ts` – what one member may see (read with *their* Supabase session, so RLS decides)
- `src/app/api/rooms/[id]/route.ts` – all room actions (submit, pick, accept/reject, invite, nominate, vote, advance)
- `src/components/room/` – the room screen (one screen that changes by stage), attribution highlights, people panel

### Privacy model

- Clients can **only read**. There are no insert/update/delete grants for browser roles; every write goes through a server route that checks the caller, then uses the service-role key. So stages only advance on the server.
- Problem entries and option submissions are readable **only by their author, ever**. Everyone else sees the AI-merged version plus "what we kept from your input".
- Picks are readable by others only after their round is revealed, and only by people who were members at reveal time (late joiners and tiebreakers can't see earlier picks).
- `submissions` holds only "who has submitted which step", so the UI can show "2 of 3 have submitted" live without exposing content.

## Local setup

You need Node 20+ and a Supabase project (free tier is fine). Docker isn't required: these steps use a hosted project.

1. **Install**

   ```bash
   npm install
   ```

2. **Create a Supabase project** at [supabase.com](https://supabase.com), then copy `.env.example` to `.env.local` and fill in the values from Project Settings → API.

3. **Apply the database migration.** Either paste `supabase/migrations/20261216000000_init.sql` into the Supabase SQL editor and run it, or use the CLI:

   ```bash
   npx supabase login
   npx supabase link --project-ref YOUR_PROJECT_REF
   npm run db:push
   ```

4. **Configure auth** in Supabase → Authentication:
   - **URL Configuration**: Site URL = `http://localhost:3000` (your Vercel URL in production). Add `http://localhost:3000/**` and `https://YOUR-APP.vercel.app/**` to Redirect URLs.
   - **Email Templates** (optional; Supabase only lets you edit them after setting up custom SMTP). Recommended once you have SMTP, so links work even if the email opens in a different browser than the one you signed in from, which is common on phones):
     - *Magic Link*: link to `{{ .RedirectTo }}&token_hash={{ .TokenHash }}&type=email` and include `{{ .Token }}` as a 6-digit code.
     - *Invite user*: link to `{{ .RedirectTo }}&token_hash={{ .TokenHash }}&type=invite`.
   - The sign-in screen also accepts the 6-digit code, which always works.
   - Supabase's built-in email sender is limited to a few emails per hour. For real use, set up custom SMTP (e.g. Resend) under Authentication → SMTP Settings. Invite links can always be shared by hand.

5. **Anthropic key**: put `ANTHROPIC_API_KEY` in `.env.local`. Without one (or with `AI_STUB=1`) the app uses canned AI outputs so you can click through the whole flow.

6. **Run**

   ```bash
   npm run dev
   ```

   To try it on your phone on the same Wi-Fi, use your computer's LAN IP (e.g. `http://192.168.1.20:3000`) and add it to Supabase's Redirect URLs.

## Tests

```bash
npm test          # vote-counting unit tests
npm run test:rls  # privacy test against your Supabase project (creates and deletes 3 throwaway users)
npm run test:e2e  # full decision flow against a running app (start npm run dev first)
```

The RLS test signs in as "Rachel" and "Andy" and checks that neither can read the other's problem entry, option submissions or picks before reveal, that outsiders see nothing, and that members can't change picks or stages directly.

## Environment variables

| Name | Where | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | browser + server | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | browser + server | Supabase anon key (safe to expose; RLS protects data) |
| `SUPABASE_SERVICE_ROLE_KEY` | server only | Writes and stage changes. Never expose. |
| `ANTHROPIC_API_KEY` | server only | AI calls |
| `AI_STUB` | server | `1` = canned AI outputs |
| `NEXT_PUBLIC_SITE_URL` | server | Base URL for invite links |
| `CRON_SECRET` | server | Protects `/api/cron/deadlines` |

## Deploy (Vercel)

1. Push this repo to GitHub and import it in Vercel.
2. Add all the env vars above in Vercel → Settings → Environment Variables (set `NEXT_PUBLIC_SITE_URL` to your Vercel URL).
3. In Supabase, set Site URL and Redirect URLs to the Vercel URL (step 4 above).
4. Deploy.

### Async deadlines

Deadlines are enforced three ways:

- When anyone opens a room after its deadline, it advances.
- `vercel.json` schedules `/api/cron/deadlines` once a day (the most the Vercel Hobby plan allows; on Pro you can change it to `*/5 * * * *`).
- **Recommended**: have Supabase call it every 5 minutes. In the SQL editor (enable the `pg_cron` and `pg_net` extensions first):

  ```sql
  select cron.schedule('advance-deadlines', '*/5 * * * *', $$
    select net.http_get(
      url := 'https://YOUR-APP.vercel.app/api/cron/deadlines',
      headers := jsonb_build_object('Authorization', 'Bearer YOUR_CRON_SECRET')
    );
  $$);
  ```

## Notes and limits (v1)

- The AI uses `claude-sonnet-5-5` with structured outputs and server-side refusal fallbacks (`fallbacks: "default"`), so if the model declines a request, the API retries it on a fallback model automatically.
- Presence ("Andy is typing", online dots) uses a Realtime presence channel keyed by the room's unguessable id. It carries only member ids and a typing flag.
- "Elections and voting" is a disabled placeholder on the Create screen.
