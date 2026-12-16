-- Collaboration Hub: initial schema, privacy rules (RLS) and realtime.
--
-- Design notes
-- * Clients never write directly. Every write goes through a Next.js server
--   route that checks the caller and then uses the service-role key. That is
--   how "stage advances on the server only" is enforced: there are no
--   INSERT/UPDATE/DELETE policies for the anon/authenticated roles at all.
-- * Reads go through RLS. Private inputs (problem entries, option
--   submissions) are only ever readable by their author. Picks become
--   readable to the room only after their round is revealed, and only to
--   members who had joined before the reveal.
-- * "submissions" is a non-sensitive "who has submitted what" table so the UI
--   can show "2 of 3 have submitted" and get realtime updates without seeing
--   anyone's content.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- profiles
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  created_at timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(nullif(split_part(new.email, '@', 1), ''), 'Someone'))
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------- rooms
create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 200),
  use_case text not null default 'other',
  created_by uuid not null references auth.users(id),
  stage text not null default 'problem'
    check (stage in ('problem','options','pick','compromise','tiebreak','done')),
  mode text not null check (mode in ('live','async')),
  add_policy text not null check (add_policy in ('direct','nominate')),
  options_source text not null check (options_source in ('fill','ai_all')),
  deadline_hours int not null default 24 check (deadline_hours between 1 and 720),
  stage_deadline timestamptz,
  -- lock so only one server process advances a room at a time
  busy boolean not null default false,
  busy_since timestamptz,
  last_error text,
  -- reveal timestamps for picks (round 1 = everyone, round 2 = tiebreakers)
  picks_revealed_at timestamptz,
  tiebreak_revealed_at timestamptz,
  -- [{stage, at, reason, missing: [member ids]}]
  stage_log jsonb not null default '[]'::jsonb,
  -- {optionId, method, tally:{optionId:count}, aiOutputId?}
  result jsonb,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- members
create table public.members (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null,
  role text not null check (role in ('creator','member','tiebreaker')),
  color int not null default 0,
  done_inviting boolean not null default false,
  joined_at timestamptz not null default now(),
  unique (room_id, user_id)
);
create index on public.members (user_id);

-- ---------------------------------------------------------------- private inputs
create table public.problem_entries (
  room_id uuid not null references public.rooms(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  text text not null check (char_length(text) between 1 and 4000),
  submitted_at timestamptz not null default now(),
  primary key (room_id, member_id)
);

create table public.option_submissions (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  text text not null check (char_length(text) between 1 and 500),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- shared outputs
create table public.options (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  position int not null,
  text text not null,
  detail text,
  source text not null,              -- member id or 'ai'
  merged_from uuid[] not null default '{}',  -- member ids
  created_at timestamptz not null default now()
);

create table public.picks (
  room_id uuid not null references public.rooms(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  option_id uuid not null references public.options(id) on delete cascade,
  round int not null check (round in (1,2)),
  submitted_at timestamptz not null default now(),
  primary key (room_id, member_id, round)
);

create table public.ai_outputs (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  kind text not null check (kind in ('problem','options','recommend','final','nomination')),
  payload jsonb not null,
  created_at timestamptz not null default now()
);

create table public.compromise_responses (
  room_id uuid not null references public.rooms(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  ai_output_id uuid not null references public.ai_outputs(id) on delete cascade,
  accept boolean not null,
  created_at timestamptz not null default now(),
  primary key (room_id, member_id, ai_output_id)
);

-- Non-sensitive progress markers: step in ('problem','options','pick1','pick2','compromise','tiebreak_done')
create table public.submissions (
  room_id uuid not null references public.rooms(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  step text not null,
  submitted_at timestamptz not null default now(),
  primary key (room_id, member_id, step)
);

-- ---------------------------------------------------------------- invites & nominations
create table public.invites (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  invited_by uuid references public.members(id) on delete set null,
  email text,
  name text,
  role text not null check (role in ('member','tiebreaker')),
  token text not null unique default encode(gen_random_bytes(18), 'hex'),
  status text not null default 'pending' check (status in ('pending','accepted','revoked')),
  accepted_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create table public.nominations (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  nominated_by uuid not null references public.members(id) on delete cascade,
  name text not null,
  email text,
  reason text,
  status text not null default 'voting'
    check (status in ('voting','split','approved','rejected')),
  ai_advice jsonb,
  invite_id uuid references public.invites(id),
  created_at timestamptz not null default now()
);

create table public.nomination_votes (
  nomination_id uuid not null references public.nominations(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  approve boolean not null,
  created_at timestamptz not null default now(),
  primary key (nomination_id, member_id)
);

-- ---------------------------------------------------------------- helper functions
-- SECURITY DEFINER so they can read members without recursing into RLS.
create or replace function public.my_member_id(p_room uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select id from public.members where room_id = p_room and user_id = auth.uid()
$$;

create or replace function public.is_room_member(p_room uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where room_id = p_room and user_id = auth.uid())
$$;

create or replace function public.my_joined_at(p_room uuid)
returns timestamptz language sql stable security definer set search_path = public as $$
  select joined_at from public.members where room_id = p_room and user_id = auth.uid()
$$;

revoke all on function public.my_member_id(uuid) from public;
revoke all on function public.is_room_member(uuid) from public;
revoke all on function public.my_joined_at(uuid) from public;
grant execute on function public.my_member_id(uuid) to authenticated;
grant execute on function public.is_room_member(uuid) to authenticated;
grant execute on function public.my_joined_at(uuid) to authenticated;

-- ---------------------------------------------------------------- RLS
alter table public.profiles enable row level security;
alter table public.rooms enable row level security;
alter table public.members enable row level security;
alter table public.problem_entries enable row level security;
alter table public.option_submissions enable row level security;
alter table public.options enable row level security;
alter table public.picks enable row level security;
alter table public.ai_outputs enable row level security;
alter table public.compromise_responses enable row level security;
alter table public.submissions enable row level security;
alter table public.invites enable row level security;
alter table public.nominations enable row level security;
alter table public.nomination_votes enable row level security;

create policy "own profile" on public.profiles
  for select to authenticated using (id = auth.uid());

create policy "members read room" on public.rooms
  for select to authenticated using (public.is_room_member(id));

create policy "members read roster" on public.members
  for select to authenticated using (public.is_room_member(room_id));

-- Private: only the author, ever. Others only see the AI-merged result.
create policy "author reads own problem entry" on public.problem_entries
  for select to authenticated using (member_id = public.my_member_id(room_id));

create policy "author reads own option submissions" on public.option_submissions
  for select to authenticated using (member_id = public.my_member_id(room_id));

create policy "members read options" on public.options
  for select to authenticated using (public.is_room_member(room_id));

-- Picks: own always; others only after the round is revealed and only if the
-- viewer was already a member at reveal time (late joiners can't see them).
create policy "picks visible after reveal" on public.picks
  for select to authenticated using (
    member_id = public.my_member_id(room_id)
    or exists (
      select 1 from public.rooms r
      where r.id = picks.room_id
        and public.is_room_member(r.id)
        and (
          (picks.round = 1 and r.picks_revealed_at is not null
             and public.my_joined_at(r.id) <= r.picks_revealed_at)
          or
          (picks.round = 2 and r.tiebreak_revealed_at is not null
             and public.my_joined_at(r.id) <= r.tiebreak_revealed_at)
        )
    )
  );

create policy "members read ai outputs" on public.ai_outputs
  for select to authenticated using (public.is_room_member(room_id));

create policy "members read compromise responses" on public.compromise_responses
  for select to authenticated using (public.is_room_member(room_id));

create policy "members read progress" on public.submissions
  for select to authenticated using (public.is_room_member(room_id));

create policy "members read invites" on public.invites
  for select to authenticated using (public.is_room_member(room_id));

create policy "members read nominations" on public.nominations
  for select to authenticated using (public.is_room_member(room_id));

create policy "members read nomination votes" on public.nomination_votes
  for select to authenticated using (
    exists (select 1 from public.nominations n
            where n.id = nomination_id and public.is_room_member(n.room_id))
  );

-- ---------------------------------------------------------------- realtime
-- Realtime postgres_changes respects the SELECT policies above.
alter publication supabase_realtime add table
  public.rooms, public.members, public.submissions, public.ai_outputs,
  public.options, public.invites, public.nominations, public.nomination_votes,
  public.compromise_responses;

-- ---------------------------------------------------------------- grants
-- Belt and braces: clients may only read (subject to RLS above), never write.
revoke insert, update, delete on all tables in schema public from anon, authenticated;
revoke all on all tables in schema public from anon;
grant select on all tables in schema public to authenticated;
