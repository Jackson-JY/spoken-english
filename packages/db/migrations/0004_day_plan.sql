alter table sessions add column day_no integer not null default 0;
alter table sessions add column planned_minutes integer not null default 30;
alter table sessions add column intro_summary text;
alter table sessions add column summary jsonb;
