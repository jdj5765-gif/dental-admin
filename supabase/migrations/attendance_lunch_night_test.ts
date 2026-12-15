import { PGlite } from 'npm:@electric-sql/pglite@0.3.13';

Deno.test('lunch, night duty and staged leave migration preserves existing records',async()=>{
  const db=new PGlite();
  try {
    await db.exec('create role anon; create role authenticated;');
    for (const file of ['./20261203041148_initial_hr.sql',
      './20261204050108_comp_time_and_today_attendance.sql',
      './20261204121948_retire_director_role.sql',
      './20261210221500_dynamic_badge_secret.sql',
      './20261212153000_attendance_corrections.sql'])
      await db.exec(await Deno.readTextFile(new URL(file,import.meta.url)));
    await db.exec("insert into dental_hr.users (username,name,role,hire_date,pw_salt,pw_hash) values ('staff1','직원','staff','2026-01-01','salt','hash')");
    await db.exec("insert into dental_hr.leave_requests(user_id,type,start_date,end_date,days,status) values (1,'annual','2026-12-16','2026-12-16',1,'approved')");
    await db.exec(await Deno.readTextFile(new URL('./20261215011343_attendance_lunch_night.sql',import.meta.url)));
    const rows=await db.query<{status:string;approval_path:string}>(
      'select status,approval_path from dental_hr.leave_requests where user_id=1');
    if (rows.rows[0].status!=='approved' || rows.rows[0].approval_path!=='two_stage')
      throw new Error('prior approved leave changed');
    await db.exec("insert into dental_hr.attendance (user_id,work_date,scheduled_in,actual_in,lunch_start,lunch_end,night_duty) values (1,'2026-12-17','09:30','09:29','13:20','14:30',true)");
    await db.exec("insert into dental_hr.attendance_scans(user_id,action,scanned_at) values (1,'lunch-start',now())");
    const present=await db.query<{night_duty:boolean}>(
      "select night_duty from dental_hr.attendance where user_id=1 and work_date='2026-12-17'");
    if (!present.rows[0].night_duty) throw new Error('night duty not stored');
  } finally { await db.close(); }
});
