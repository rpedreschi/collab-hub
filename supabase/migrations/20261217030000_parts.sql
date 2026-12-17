-- "What do we need to agree on?"
-- After the shared summary, the AI splits the decision into parts (area,
-- type of food, budget...). Everyone privately reacts to a few choices for
-- each part; reactions are revealed together; then specific options are
-- built to fit what was agreed.
--   problem -> parts -> options (suggest) -> pick (react) -> discuss -> ...

alter table public.rooms drop constraint if exists rooms_stage_check;
alter table public.rooms add constraint rooms_stage_check
  check (stage in ('problem','parts','options','pick','discuss','compromise','tiebreak','done'));

alter table public.ai_outputs drop constraint if exists ai_outputs_kind_check;
alter table public.ai_outputs add constraint ai_outputs_kind_check
  check (kind in ('problem','parts','agreed','options','recommend','final','nomination','discussion','round'));

-- When this round's part reactions were revealed (reset each round).
alter table public.rooms add column parts_revealed_at timestamptz;

create table public.part_reactions (
  room_id uuid not null references public.rooms(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  round int not null,
  choice_id text not null check (char_length(choice_id) between 1 and 20),
  value text not null check (value in ('love','fine','no')),
  updated_at timestamptz not null default now(),
  primary key (room_id, member_id, round, choice_id)
);

alter table public.part_reactions enable row level security;

-- Own always; others' only for the current round, after the reveal, and only
-- for viewers who were members at reveal time (same rule as option reactions).
create policy "part reactions visible after reveal" on public.part_reactions
  for select to authenticated using (
    member_id = public.my_member_id(room_id)
    or exists (
      select 1 from public.rooms r
      where r.id = part_reactions.room_id
        and part_reactions.round = r.round
        and public.is_room_member(r.id)
        and r.parts_revealed_at is not null
        and public.my_joined_at(r.id) <= r.parts_revealed_at
    )
  );

alter publication supabase_realtime add table public.part_reactions;
revoke insert, update, delete on public.part_reactions from anon, authenticated;
revoke all on public.part_reactions from anon;
grant select on public.part_reactions to authenticated;
