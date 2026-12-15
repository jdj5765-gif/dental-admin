create table dental_hr.attendance_correction_requests (
  id bigint generated always as identity primary key,
  user_id bigint not null references dental_hr.users(id) on delete cascade,
  work_date date not null,
  requested_in text not null check (requested_in ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  requested_out text check (requested_out is null or requested_out ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  base_attendance_id bigint references dental_hr.attendance(id) on delete set null,
  base_in text,
  base_out text,
  reason text not null check (length(reason) between 1 and 500),
  approval_path text not null check (approval_path in ('two_stage','owner_only')),
  status text not null default 'pending' check (status in ('pending','approved','rejected','canceled')),
  manager_confirmed_by bigint references dental_hr.users(id) on delete set null,
  manager_confirmed_at timestamptz,
  decided_by bigint references dental_hr.users(id) on delete set null,
  decided_at timestamptz,
  decision_note text not null default '',
  created_at timestamptz not null default now(),
  check (requested_out is null or requested_out <> requested_in)
);

create unique index attendance_correction_one_pending_day
  on dental_hr.attendance_correction_requests (user_id,work_date)
  where status='pending';
create index attendance_correction_month_idx
  on dental_hr.attendance_correction_requests (work_date desc,id desc);

revoke all on dental_hr.attendance_correction_requests from public, anon, authenticated;
revoke all on sequence dental_hr.attendance_correction_requests_id_seq
  from public, anon, authenticated;
