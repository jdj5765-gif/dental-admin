import { PGlite } from 'npm:@electric-sql/pglite@0.3.13';

Deno.test('attendance correction migration keeps one pending request per staff day private',async()=>{
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated;');
    for (const file of ['./20261203041148_initial_hr.sql',
      './20261204050108_comp_time_and_today_attendance.sql',
      './20261204121948_retire_director_role.sql',
      './20261210221500_dynamic_badge_secret.sql',
      './20261212153000_attendance_corrections.sql'])
      await db.exec(await Deno.readTextFile(new URL(file,import.meta.url)));
    await db.exec("insert into dental_hr.users (username,name,role,hire_date,pw_salt,pw_hash) values ('test1','직원','staff','2026-01-01','salt','hash')");
    const insert = "insert into dental_hr.attendance_correction_requests (user_id,work_date,requested_in,reason,approval_path) values (1,'2026-12-12','10:00','QR 누락','two_stage')";
    await db.exec(insert);
    let duplicate = false;
    try { await db.exec(insert); } catch { duplicate = true; }
    if (!duplicate) throw new Error('duplicate pending correction allowed');
    await db.exec("update dental_hr.attendance_correction_requests set status='rejected' where user_id=1");
    await db.exec(insert);
    const rows = await db.query<{n:number}>(
      'select count(*)::integer as n from dental_hr.attendance_correction_requests where user_id=1');
    if (rows.rows[0].n !== 2) throw new Error('rejected correction blocks new request');
    const exposed = await db.query<{allowed:boolean}>(
      "select has_table_privilege('anon','dental_hr.attendance_correction_requests','select') as allowed");
    if (exposed.rows[0].allowed) throw new Error('anonymous role can read corrections');
    const authenticated = await db.query<{allowed:boolean}>(
      "select has_table_privilege('authenticated','dental_hr.attendance_correction_requests','select') as allowed");
    if (authenticated.rows[0].allowed) throw new Error('authenticated role can read private corrections');
    await db.exec('delete from dental_hr.users where id=1');
    const remaining = await db.query<{n:number}>(
      'select count(*)::integer as n from dental_hr.attendance_correction_requests');
    if (remaining.rows[0].n !== 0) throw new Error('deleted staff retained correction records');
  } finally { await db.close(); }
});
