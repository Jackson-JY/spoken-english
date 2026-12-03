alter table attempts add column if not exists analysis jsonb;

create table if not exists chunk_items (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  chunk text not null,
  normalized text not null,
  level integer not null default 1 check (level between 1 and 6),
  uses integer not null default 0 check (uses >= 0),
  first_seen timestamptz not null,
  last_seen timestamptz not null,
  unique(user_id, normalized)
);
create index if not exists chunk_items_user_idx on chunk_items(user_id, level desc, last_seen desc);

create table if not exists chunk_occurrences (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  chunk_item_id uuid not null references chunk_items(id) on delete cascade,
  attempt_id uuid not null references attempts(id) on delete cascade,
  used boolean not null default false,
  level integer not null default 1 check (level between 1 and 6),
  created_at timestamptz not null default now(),
  unique(chunk_item_id, attempt_id)
);
create index if not exists chunk_occurrences_user_idx on chunk_occurrences(user_id, attempt_id);
