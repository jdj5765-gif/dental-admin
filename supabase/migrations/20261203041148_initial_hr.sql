-- Private HR schema. Only the server-side Edge Function connects with SUPABASE_DB_URL.
create schema if not exists dental_hr;
revoke all on schema dental_hr from public, anon, authenticated;
grant usage on schema dental_hr to postgres;

create table dental_hr.users (
  id bigint generated always as identity primary key,
  username text not null unique check (username ~ '^[A-Za-z0-9_]{3,20}$'),
  name text not null check (char_length(name) between 2 and 50),
  role text not null check (role in ('owner','director','manager','staff')),
  position text not null default '',
  hire_date date not null,
  status text not null default 'active' check (status in ('active','leave','resigned')),
  work_start text not null default '09:00',
  work_end text not null default '18:00',
  work_days text not null default '1,2,3,4,5',
  annual_total numeric(6,2) not null default 0,
  pw_salt text not null,
  pw_hash text not null,
  pw_iterations integer not null default 210000,
  must_change_password boolean not null default false,
  created_at timestamptz not null default now(),
  constraint user_work_start_format check (work_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  constraint user_work_end_format check (work_end ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
);

create table dental_hr.signup_requests (
  id bigint generated always as identity primary key,
  username text not null unique check (username ~ '^[A-Za-z0-9_]{3,20}$'),
  name text not null check (char_length(name) between 2 and 50),
  pw_salt text not null,
  pw_hash text not null,
  pw_iterations integer not null default 210000,
  created_at timestamptz not null default now()
);

create table dental_hr.sessions (
  token_hash text primary key,
  user_id bigint not null references dental_hr.users(id) on delete cascade,
  expires_at timestamptz not null
);
create index sessions_user_idx on dental_hr.sessions(user_id);

create table dental_hr.leave_entitlements (
  user_id bigint not null references dental_hr.users(id) on delete cascade,
  year text not null check (year ~ '^[0-9]{4}$'),
  days numeric(6,2) not null check (days between 0 and 365),
  confirmed_by bigint references dental_hr.users(id) on delete set null,
  confirmed_at timestamptz,
  primary key (user_id, year)
);

create table dental_hr.leave_requests (
  id bigint generated always as identity primary key,
  user_id bigint not null references dental_hr.users(id) on delete cascade,
  type text not null check (type in ('annual','half_am','half_pm','hourly')),
  start_date date not null,
  end_date date not null,
  hours numeric(5,2) not null default 0,
  days numeric(6,2) not null default 0,
  reason text not null default '',
  status text not null default 'pending' check (status in ('pending','approved','rejected','canceled')),
  decided_by bigint references dental_hr.users(id) on delete set null,
  decided_at timestamptz,
  decide_note text not null default '',
  created_at timestamptz not null default now(),
  check (end_date >= start_date)
);
create index leave_user_status_idx on dental_hr.leave_requests(user_id, status);
create index leave_dates_idx on dental_hr.leave_requests(start_date, end_date);

create table dental_hr.overtime_requests (
  id bigint generated always as identity primary key,
  user_id bigint not null references dental_hr.users(id) on delete cascade,
  work_date date not null,
  start_time text not null check (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  end_time text not null check (end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  minutes integer not null default 0 check (minutes between 1 and 1440),
  reason text not null default '',
  source text not null default 'manual' check (source in ('manual','qr')),
  approval_path text not null default 'two_stage' check (approval_path in ('two_stage','owner_only','none')),
  status text not null default 'pending' check (status in ('pending','approved','rejected','canceled','recorded')),
  manager_confirmed_by bigint references dental_hr.users(id) on delete set null,
  manager_confirmed_at timestamptz,
  decided_by bigint references dental_hr.users(id) on delete set null,
  decided_at timestamptz,
  decide_note text not null default '',
  created_at timestamptz not null default now(),
  unique (user_id, work_date)
);
create index overtime_user_status_idx on dental_hr.overtime_requests(user_id, status);

create table dental_hr.clinic_holidays (
  work_date date primary key,
  name text not null,
  closed boolean not null default true,
  note text not null default '',
  source text not null default 'manual' check (source in ('manual','kasi')),
  source_url text,
  fetched_at timestamptz,
  updated_by bigint references dental_hr.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table dental_hr.holiday_years (
  year text primary key check (year ~ '^[0-9]{4}$'),
  source_url text,
  fetched_at timestamptz,
  import_count integer not null default 0,
  provisional boolean not null default false,
  ever_reviewed boolean not null default false,
  reviewed_by bigint references dental_hr.users(id) on delete set null,
  reviewed_at timestamptz
);

create table dental_hr.clinic_weekly_hours (
  weekday integer primary key check (weekday between 1 and 7),
  is_open boolean not null,
  open_time text,
  close_time text,
  lunch_start text,
  lunch_end text
);
insert into dental_hr.clinic_weekly_hours
  (weekday,is_open,open_time,close_time,lunch_start,lunch_end) values
  (1,true,'10:00','21:00','13:00','14:30'),
  (2,true,'10:00','19:00','13:00','14:30'),
  (3,true,'10:00','19:00','13:00','14:30'),
  (4,true,'10:00','21:00','13:00','14:30'),
  (5,true,'10:00','18:30','13:00','14:30'),
  (6,true,'09:30','14:00',null,null),
  (7,false,null,null,null,null);

create table dental_hr.staff_weekly_schedules (
  user_id bigint not null references dental_hr.users(id) on delete cascade,
  weekday integer not null check (weekday between 1 and 7),
  is_workday boolean not null,
  work_start text,
  work_end text,
  primary key (user_id,weekday),
  check (not is_workday or (work_start is not null and work_end is not null)),
  check (work_start is null or work_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  check (work_end is null or work_end ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
);

create table dental_hr.work_overrides (
  id bigint generated always as identity primary key,
  user_id bigint not null references dental_hr.users(id) on delete cascade,
  work_date date not null,
  is_workday boolean not null,
  work_start text,
  work_end text,
  note text not null default '',
  updated_by bigint references dental_hr.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (user_id, work_date),
  check (not is_workday or (work_start is not null and work_end is not null)),
  check (work_start is null or work_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  check (work_end is null or work_end ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
);
create index work_overrides_date_idx on dental_hr.work_overrides(work_date);

create table dental_hr.attendance (
  id bigint generated always as identity primary key,
  user_id bigint not null references dental_hr.users(id) on delete cascade,
  work_date date not null,
  scheduled_in text not null check (scheduled_in ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  actual_in text check (actual_in is null or actual_in ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  actual_out text check (actual_out is null or actual_out ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  actual_in_at timestamptz,
  actual_out_at timestamptz,
  late_minutes integer not null default 0 check (late_minutes >= 0),
  late_reason text not null default '',
  excused boolean not null default false,
  note text not null default '',
  updated_by bigint references dental_hr.users(id) on delete set null,
  updated_at timestamptz,
  unique (user_id, work_date)
);
create index attendance_date_idx on dental_hr.attendance(work_date);

create table dental_hr.late_reviews (
  attendance_id bigint primary key references dental_hr.attendance(id) on delete cascade,
  approval_path text not null default 'two_stage' check (approval_path in ('two_stage','owner_only','none')),
  status text not null default 'pending' check (status in ('pending','approved','rejected','recorded')),
  manager_confirmed_by bigint references dental_hr.users(id) on delete set null,
  manager_confirmed_at timestamptz,
  final_confirmed_by bigint references dental_hr.users(id) on delete set null,
  final_confirmed_at timestamptz,
  note text not null default ''
);

create table dental_hr.attendance_badges (
  user_id bigint primary key references dental_hr.users(id) on delete cascade,
  token text not null unique,
  issued_at timestamptz not null default now()
);

create table dental_hr.scanner_sessions (
  token_hash text primary key,
  created_by bigint not null references dental_hr.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);

create table dental_hr.attendance_scans (
  id bigint generated always as identity primary key,
  user_id bigint not null references dental_hr.users(id) on delete cascade,
  scanner_token_hash text references dental_hr.scanner_sessions(token_hash) on delete set null,
  action text not null check (action in ('check-in','check-out')),
  scanned_at timestamptz not null
);
create index attendance_scans_user_time_idx on dental_hr.attendance_scans(user_id, scanned_at desc);

create table dental_hr.settings (
  key text primary key,
  value text not null
);
insert into dental_hr.settings (key, value) values
  ('clinic_name','닥터배치과'),
  ('work_start','09:00'),
  ('work_end','18:00'),
  ('work_days','1,2,3,4,5'),
  ('late_grace_minutes','5'),
  ('annual_default','15'),
  ('annual_hours_per_day','8'),
  ('approver_role','owner');

create table dental_hr.audit_log (
  id bigint generated always as identity primary key,
  actor_id bigint references dental_hr.users(id) on delete set null,
  actor_name text not null default '',
  action text not null,
  target_type text not null default '',
  target_id text not null default '',
  detail text not null default '',
  created_at timestamptz not null default now()
);
create index audit_log_created_idx on dental_hr.audit_log(created_at desc);

create table dental_hr.rate_limits (
  key text primary key,
  window_start timestamptz not null default now(),
  attempts integer not null default 0 check (attempts >= 0)
);

revoke all on all tables in schema dental_hr from public, anon, authenticated;
revoke all on all sequences in schema dental_hr from public, anon, authenticated;
alter default privileges in schema dental_hr revoke all on tables from public, anon, authenticated;
alter default privileges in schema dental_hr revoke all on sequences from public, anon, authenticated;

