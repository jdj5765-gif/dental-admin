alter table dental_hr.attendance
  add column lunch_start text check (lunch_start is null or lunch_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  add column lunch_end text check (lunch_end is null or lunch_end ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  add column lunch_start_at timestamptz,
  add column lunch_end_at timestamptz,
  add column night_duty boolean not null default false,
  add constraint attendance_lunch_order check
    (lunch_end_at is null or (lunch_start_at is not null and lunch_end_at >= lunch_start_at));

alter table dental_hr.overtime_requests
  add column lunch_minutes integer not null default 0 check (lunch_minutes between 0 and 90),
  add column after_hours_minutes integer not null default 0 check (after_hours_minutes between 0 and 1440);
update dental_hr.overtime_requests set after_hours_minutes=minutes where source='qr';
alter table dental_hr.overtime_requests
  add constraint overtime_qr_breakdown check
    (source<>'qr' or lunch_minutes+after_hours_minutes=minutes);

alter table dental_hr.attendance_scans
  drop constraint if exists attendance_scans_action_check;
alter table dental_hr.attendance_scans
  add constraint attendance_scans_action_check
    check (action in ('check-in','lunch-start','lunch-end','check-out'));

alter table dental_hr.attendance_correction_requests
  add column requested_lunch_start text
    check (requested_lunch_start is null or requested_lunch_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  add column requested_lunch_end text
    check (requested_lunch_end is null or requested_lunch_end ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  add column base_lunch_start text,
  add column base_lunch_end text,
  add constraint correction_lunch_order check
    (requested_lunch_end is null or requested_lunch_start is not null);

alter table dental_hr.leave_requests
  add column approval_path text not null default 'two_stage'
    check (approval_path in ('two_stage','owner_only')),
  add column manager_confirmed_by bigint references dental_hr.users(id) on delete set null,
  add column manager_confirmed_at timestamptz;
update dental_hr.leave_requests r set approval_path='owner_only'
  from dental_hr.users u where u.id=r.user_id and u.role='manager';
