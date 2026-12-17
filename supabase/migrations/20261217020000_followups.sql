-- Stage 3 of "more deliberation": private AI follow-up questions.
-- When someone's entry is too vague to give good options, the AI asks them
-- (and only them) one or two short questions. They live on the entry itself,
-- so the existing "author reads own problem entry" policy keeps them private.
--   followups: [{ "question": text, "answer": text | null }]
--   followup_status: none (nothing asked) | asked (waiting on them) | done

alter table public.problem_entries
  add column followups jsonb not null default '[]'::jsonb,
  add column followup_status text not null default 'none'
    check (followup_status in ('none','asked','done'));
