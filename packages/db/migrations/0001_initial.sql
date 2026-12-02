create table if not exists users (
  id uuid primary key,
  username text not null unique,
  password_hash text not null,
  role text not null default 'user' check (role in ('user', 'admin')),
  display_name text,
  status text not null default 'active' check (status in ('active', 'disabled')),
  monthly_cap_minutes integer not null default 60 check (monthly_cap_minutes >= 0),
  created_at timestamptz not null default now(),
  last_login_at timestamptz
);

create table if not exists auth_sessions (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists auth_sessions_user_idx on auth_sessions(user_id);

create table if not exists questions (
  id uuid primary key,
  set_key text not null,
  version integer not null default 1,
  owner_user_id uuid references users(id) on delete cascade,
  mode text not null check (mode in ('daily_mix', 'conversation', 'interview', 'shadowing')),
  prompt_en text not null,
  reference_answer text,
  objective jsonb not null,
  tags text[] not null default '{}',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique(set_key, version, owner_user_id, id)
);
create index if not exists questions_pool_idx on questions(set_key, mode, active);

create table if not exists sessions (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  mode text not null check (mode in ('daily_mix', 'conversation', 'interview', 'shadowing')),
  kind text not null default 'training' check (kind in ('training', 'diagnostic', 'review')),
  status text not null default 'active' check (status in ('active', 'paused', 'completed')),
  cursor jsonb not null,
  total integer not null default 6 check (total > 0),
  assessor text not null,
  coach text not null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  active_seconds integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists sessions_user_created_idx on sessions(user_id, created_at desc);

create table if not exists session_questions (
  id uuid primary key,
  session_id uuid not null references sessions(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  question_id uuid references questions(id),
  question_snapshot jsonb not null,
  origin text not null check (origin in ('seed', 'generated', 'retest')),
  objective jsonb not null,
  generated_from_attempt_id uuid,
  seq integer not null,
  status text not null default 'in_progress' check (status in ('pending', 'in_progress', 'done', 'parked')),
  correction_rounds integer not null default 0 check (correction_rounds between 0 and 2),
  first_answer_independent boolean not null default true,
  shown_hint boolean not null default false,
  created_at timestamptz not null default now(),
  unique(session_id, seq)
);
create index if not exists session_questions_user_idx on session_questions(user_id, session_id, seq);

create table if not exists attempts (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  session_id uuid not null references sessions(id) on delete cascade,
  session_question_id uuid not null references session_questions(id) on delete cascade,
  attempt_no integer not null,
  answer_type text not null check (answer_type in ('first_answer', 'post_hint', 'reanswer', 'transfer_retest')),
  hint_requested boolean not null default false,
  client_attempt_id text not null,
  audio_key text,
  audio_mime text,
  audio_ms integer,
  eval_audio_ms integer,
  text_answer text,
  raw_transcript text,
  revised_transcript text,
  transcript_state text not null default 'raw' check (transcript_state in ('raw', 'revised', 'unverified')),
  suspected_misjudgement boolean not null default false,
  eval_mode text not null check (eval_mode in ('unscripted', 'scripted')),
  eval_config jsonb not null default '{}',
  eval_status text not null default 'queued' check (eval_status in ('queued', 'running', 'done', 'failed', 'quota_blocked', 'skipped')),
  scores jsonb,
  billing_status text not null default 'not_billed' check (billing_status in ('billable', 'not_billed', 'unknown')),
  provider text not null default 'pending',
  coach jsonb,
  error_message text,
  submitted_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(session_question_id, client_attempt_id)
);
create unique index if not exists attempts_one_active_idx on attempts(session_question_id) where eval_status in ('queued', 'running');
create index if not exists attempts_user_created_idx on attempts(user_id, created_at desc);
create index if not exists attempts_session_idx on attempts(session_id, session_question_id, attempt_no);

create table if not exists attempt_evals (
  attempt_id uuid primary key references attempts(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  words jsonb not null default '[]',
  fluency jsonb,
  raw_result jsonb,
  azure_request_id text
);
create index if not exists attempt_evals_user_idx on attempt_evals(user_id);

create table if not exists jobs (
  id uuid primary key,
  kind text not null,
  payload jsonb not null,
  dedupe_key text not null,
  status text not null default 'pending' check (status in ('pending', 'running', 'done', 'failed')),
  attempts integer not null default 0,
  max_attempts integer not null default 3,
  run_after timestamptz not null default now(),
  lease_until timestamptz,
  locked_by text,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(kind, dedupe_key)
);
create index if not exists jobs_claim_idx on jobs(status, run_after);

create table if not exists usage_ledger (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  attempt_id uuid not null unique references attempts(id) on delete cascade,
  period text not null,
  source text not null check (source in ('assess', 'transcribe_retry', 'shadowing')),
  audio_ms integer not null check (audio_ms >= 0),
  request_count integer not null default 1,
  est_cost_usd numeric(10,4),
  created_at timestamptz not null default now()
);
create index if not exists usage_period_user_idx on usage_ledger(period, user_id);

create table if not exists error_items (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  kind text not null,
  fingerprint text not null,
  label text not null,
  mastery text not null default 'shaky' check (mastery in ('shaky', 'stable')),
  first_seen timestamptz not null,
  last_seen timestamptz not null,
  stable_since timestamptz,
  occurrences integer not null default 0,
  unique(user_id, fingerprint)
);
create index if not exists error_items_user_idx on error_items(user_id, mastery, last_seen desc);

create table if not exists error_occurrences (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  error_item_id uuid not null references error_items(id) on delete cascade,
  attempt_id uuid not null references attempts(id) on delete cascade,
  quote text,
  correction text,
  evidence text not null check (evidence in ('text', 'audio', 'unverified')),
  created_at timestamptz not null default now(),
  unique(error_item_id, attempt_id, quote)
);
create index if not exists error_occurrences_user_idx on error_occurrences(user_id, attempt_id);

create table if not exists review_schedule (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  item_type text not null check (item_type in ('error', 'chunk', 'question', 'pronunciation')),
  item_id uuid not null,
  stage integer not null check (stage between 0 and 3),
  due_date date not null,
  status text not null default 'pending' check (status in ('pending', 'done', 'skipped', 'rescheduled')),
  last_result text check (last_result in ('remembered', 'again')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id, item_type, item_id, stage)
);
create index if not exists review_due_idx on review_schedule(user_id, status, due_date);

create table if not exists handbooks (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  session_id uuid references sessions(id) on delete set null,
  day_no integer not null default 0,
  generated_at timestamptz not null default now(),
  source_session_ids uuid[] not null,
  markdown text not null,
  model text not null default 'template'
);
create index if not exists handbooks_user_idx on handbooks(user_id, generated_at desc);

create table if not exists settings (
  id integer primary key default 1 check (id = 1),
  global_monthly_cap_minutes integer not null default 270 check (global_monthly_cap_minutes >= 0),
  retention_days integer not null default 30,
  prosody_enabled boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists templates (
  key text primary key,
  content text not null,
  active boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists audit_logs (
  id uuid primary key,
  admin_user_id uuid not null references users(id),
  action text not null,
  target_type text not null,
  target_id text not null,
  before_value jsonb,
  after_value jsonb,
  created_at timestamptz not null default now()
);
create index if not exists audit_logs_created_idx on audit_logs(created_at desc);

insert into settings(id, global_monthly_cap_minutes) values (1, 270) on conflict(id) do nothing;
