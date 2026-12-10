-- 기존에 출력된 DBA1 토큰과 독립적인 동적 QR 서명 비밀값.
alter table dental_hr.attendance_badges add column qr_secret text;

update dental_hr.attendance_badges
set qr_secret = replace(gen_random_uuid()::text, '-', '') ||
                replace(gen_random_uuid()::text, '-', '')
where qr_secret is null;

alter table dental_hr.attendance_badges
  alter column qr_secret set not null,
  alter column qr_secret set default (
    replace(gen_random_uuid()::text, '-', '') ||
    replace(gen_random_uuid()::text, '-', '')
  );

alter table dental_hr.attendance_badges
  add constraint attendance_badges_qr_secret_key unique (qr_secret);
