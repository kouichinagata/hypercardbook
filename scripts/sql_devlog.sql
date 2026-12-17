-- Devlog: what the AI got wrong or did not know in a user's chats, and what worked.
-- All entries of a user go to that user's AI only. What everyone needs is moved into the program by hand, after a review.
-- Server (service role) only: RLS is on with no policies.
create table if not exists devlog (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users (id) on delete cascade,
    feature text not null,
    problem text not null,
    cause text not null default '',
    -- Empty = not solved yet
    solution text not null,
    -- How often this failure has come up. More than 1 = the note alone did not prevent it.
    times integer not null default 1,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create index if not exists devlog_user_idx on devlog (user_id, updated_at desc);

alter table devlog enable row level security;
revoke all on devlog from anon, authenticated;
grant select, insert, update, delete on devlog to service_role;
