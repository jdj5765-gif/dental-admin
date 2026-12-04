import { PGlite } from 'npm:@electric-sql/pglite@0.3.13';

Deno.test('compensatory leave migration defaults off and enforces request limits',async()=>{
  const db=new PGlite();
  try {
    await db.exec('create role anon; create role authenticated;');
    await db.exec(await Deno.readTextFile(new URL('./20261203041148_initial_hr.sql',import.meta.url)));
    await db.exec(await Deno.readTextFile(new URL('./20261204050108_comp_time_and_today_attendance.sql',import.meta.url)));
    const p=await db.query<{n:number}>('select count(*)::integer as n from dental_hr.comp_time_policy where agreement_confirmed_at is null');
    if (p.rows[0].n!==1) throw new Error('agreement gate was enabled by default');
    await db.exec("insert into dental_hr.users (username,name,role,hire_date,pw_salt,pw_hash) values ('sample','샘플','staff','2026-01-01','salt','hash')");
    await db.exec("insert into dental_hr.overtime_requests (user_id,work_date,start_time,end_time,minutes,status,qualified_minutes) values (1,'2026-12-04','19:00','20:00',60,'approved',60)");
    const earned=await db.query<{n:number}>("select ceil(qualified_minutes*1.5)::integer as n from dental_hr.overtime_requests");
    if (earned.rows[0].n!==90) throw new Error('ordinary overtime premium was lost');
    await db.exec("insert into dental_hr.overtime_requests (user_id,work_date,start_time,end_time,minutes,status,qualified_minutes) values (1,'2026-12-03','19:00','20:00',60,'approved',60)");
    await db.exec("update dental_hr.comp_time_policy set agreement_confirmed_at=now(),agreement_effective_date='2026-12-04' where singleton=true");
    const scoped=await db.query<{n:number}>("select coalesce(sum(ceil(qualified_minutes*1.5)),0)::integer as n from dental_hr.overtime_requests where status='approved' and work_date>=(select agreement_effective_date from dental_hr.comp_time_policy)");
    if (scoped.rows[0].n!==90) throw new Error('pre-agreement overtime earned credit');
    let badQualified=false;
    try { await db.exec('update dental_hr.overtime_requests set qualified_minutes=61'); }
    catch { badQualified=true; }
    if (!badQualified) throw new Error('unrecorded time was credited');
    await db.exec("insert into dental_hr.comp_time_requests (user_id,work_date,requested_out_at,requested_minutes,approval_path) values (1,'2026-12-05','18:00',60,'two_stage')");
    const overlapSql="select count(*)::integer as n from dental_hr.comp_time_requests where user_id=1 and work_date between '2026-12-04'::date and '2026-12-06'::date and status in ('pending','approved','consumed')";
    const overlap=await db.query<{n:number}>(overlapSql);
    if (overlap.rows[0].n!==1) throw new Error('multi-day annual leave missed a pending comp request');
    await db.exec("update dental_hr.comp_time_requests set status='consumed',consumed_minutes=30 where user_id=1 and work_date='2026-12-05'");
    const consumed=await db.query<{n:number}>(overlapSql);
    if (consumed.rows[0].n!==1) throw new Error('annual leave overlapped consumed comp time');
    await db.exec("update dental_hr.comp_time_requests set status='canceled' where user_id=1 and work_date='2026-12-05'");
    const released=await db.query<{n:number}>(overlapSql);
    if (released.rows[0].n!==0) throw new Error('canceled request still blocks annual leave');
    await db.exec("update dental_hr.comp_time_requests set status='pending',consumed_minutes=0 where user_id=1 and work_date='2026-12-05'");
    let duplicate=false;
    try { await db.exec("insert into dental_hr.comp_time_requests (user_id,work_date,requested_out_at,requested_minutes,approval_path) values (1,'2026-12-05','18:30',30,'two_stage')"); }
    catch { duplicate=true; }
    if (!duplicate) throw new Error('duplicate active request allowed');
    const exposed=await db.query<{allowed:boolean}>("select has_table_privilege('anon','dental_hr.comp_time_requests','select') as allowed");
    if (exposed.rows[0].allowed) throw new Error('private requests exposed to anon');
  } finally { await db.close(); }
});
