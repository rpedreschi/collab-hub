-- Stage 2 of "more deliberation": go another round.
-- A room can run several rounds. Each round has its own options, reactions
-- (keyed by option), discussion and AI outputs; the problem statement and the
-- members carry over. Earlier rounds stay readable as history.

alter table public.rooms add column round int not null default 1 check (round between 1 and 20);
alter table public.options add column round int not null default 1;
alter table public.comments add column round int not null default 1;
alter table public.ai_outputs add column round int not null default 1;

create index options_room_round_idx on public.options (room_id, round, position);

-- New AI output kind: how the next round is framed.
alter table public.ai_outputs drop constraint if exists ai_outputs_kind_check;
alter table public.ai_outputs add constraint ai_outputs_kind_check
  check (kind in ('problem','options','recommend','final','nomination','discussion','round'));
