-- Stage 1 of "more deliberation":
--   pick     -> everyone privately reacts to every option (love / fine / no)
--   discuss  -> reactions revealed together, short discussion, AI summary,
--               people may change reactions, then "ready to decide"
-- Then the existing compromise -> tiebreak -> AI final call path.
-- As before, clients only read; all writes go through server routes.

-- New stage.
alter table public.rooms drop constraint if exists rooms_stage_check;
alter table public.rooms add constraint rooms_stage_check
  check (stage in ('problem','options','pick','discuss','compromise','tiebreak','done'));

-- New AI output kind: the summary shown when reactions are revealed.
alter table public.ai_outputs drop constraint if exists ai_outputs_kind_check;
alter table public.ai_outputs add constraint ai_outputs_kind_check
  check (kind in ('problem','options','recommend','final','nomination','discussion'));

-- ---------------------------------------------------------------- reactions
create table public.reactions (
  room_id uuid not null references public.rooms(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  option_id uuid not null references public.options(id) on delete cascade,
  value text not null check (value in ('love','fine','no')),
  updated_at timestamptz not null default now(),
  primary key (room_id, member_id, option_id)
);

alter table public.reactions enable row level security;

-- Own always; others only after the reveal, and only for viewers who were
-- already members at reveal time (same rule as picks).
create policy "reactions visible after reveal" on public.reactions
  for select to authenticated using (
    member_id = public.my_member_id(room_id)
    or exists (
      select 1 from public.rooms r
      where r.id = reactions.room_id
        and public.is_room_member(r.id)
        and r.picks_revealed_at is not null
        and public.my_joined_at(r.id) <= r.picks_revealed_at
    )
  );

-- ---------------------------------------------------------------- discussion
create table public.comments (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  text text not null check (char_length(text) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index comments_room_idx on public.comments (room_id, created_at);

alter table public.comments enable row level security;

-- Comments are only written after the reveal, so every member may read them.
create policy "members read comments" on public.comments
  for select to authenticated using (public.is_room_member(room_id));

-- ---------------------------------------------------------------- realtime + grants
alter publication supabase_realtime add table public.reactions, public.comments;

revoke insert, update, delete on public.reactions, public.comments from anon, authenticated;
revoke all on public.reactions, public.comments from anon;
grant select on public.reactions, public.comments to authenticated;
