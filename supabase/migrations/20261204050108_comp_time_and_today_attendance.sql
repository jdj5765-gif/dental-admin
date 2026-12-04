-- A QR clock-out after a scheduled end is only a candidate for statutory overtime.
-- The representative owner explicitly classifies qualifying minutes at final review.
alter table dental_hr.overtime_requests
  add column qualified_minutes integer not null default 0
  check (qualified_minutes >= 0 and qualified_minutes <= minutes);

create table dental_hr.comp_time_policy (
  singleton boolean primary key default true check (singleton),
  agreement_confirmed_at timestamptz,
  agreement_confirmed_by bigint references dental_hr.users(id) on delete set null,
  agreement_effective_date date,
  check ((agreement_confirmed_at is null and agreement_effective_date is null)
    or (agreement_confirmed_at is not null and agreement_effective_date is not null))
);
insert into dental_hr.comp_time_policy (singleton) values (true);

create table dental_hr.comp_time_requests (
  id bigint generated always as identity primary key,
  user_id bigint not null references dental_hr.users(id) on delete cascade,
  work_date date not null,
  requested_out_at text not null check (requested_out_at ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  requested_minutes integer not null check (requested_minutes between 1 and 1440),
  consumed_minutes integer not null default 0
    check (consumed_minutes >= 0 and consumed_minutes <= requested_minutes),
  reason text not null default '',
  approval_path text not null check (approval_path in ('two_stage','owner_only','none')),
  status text not null default 'pending'
    check (status in ('pending','approved','rejected','canceled','consumed','expired')),
  manager_confirmed_by bigint references dental_hr.users(id) on delete set null,
  manager_confirmed_at timestamptz,
  decided_by bigint references dental_hr.users(id) on delete set null,
  decided_at timestamptz,
  decide_note text not null default '',
  actual_out_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index comp_time_one_active_per_day_idx
  on dental_hr.comp_time_requests(user_id, work_date)
  where status in ('pending','approved','consumed');
create index comp_time_user_date_idx on dental_hr.comp_time_requests(user_id, work_date desc);

revoke all on dental_hr.comp_time_policy, dental_hr.comp_time_requests
  from public, anon, authenticated;
revoke all on sequence dental_hr.comp_time_requests_id_seq
  from public, anon, authenticated;
