import { PGlite } from 'npm:@electric-sql/pglite@0.3.13';

Deno.test('private HR migration creates core tables and enforces daily overtime uniqueness', async()=>{
  const db=new PGlite();
  try {
    await db.exec('create role anon; create role authenticated;');
    const migration=await Deno.readTextFile(new URL('./20261203041148_initial_hr.sql',import.meta.url));
    await db.exec(migration);
    const hours=await db.query<{n:number}>('select count(*)::integer as n from dental_hr.clinic_weekly_hours');
    if (hours.rows[0].n!==7) throw new Error('clinic reference hours missing');
    const exposed=await db.query<{allowed:boolean}>(
      "select has_schema_privilege('anon','dental_hr','usage') as allowed");
    if (exposed.rows[0].allowed) throw new Error('HR schema exposed to anon');
    const tables=await db.query<{n:number}>(
      "select count(*)::integer as n from information_schema.tables where table_schema='dental_hr'");
    if (tables.rows[0].n<15) throw new Error('HR tables missing');
    await db.exec("insert into dental_hr.users (username,name,role,hire_date,pw_salt,pw_hash) values ('sample','샘플','staff','2026-01-01','salt','hash')");
    const overtime="insert into dental_hr.overtime_requests (user_id,work_date,start_time,end_time,minutes) values (1,'2026-12-03','18:00','19:00',60)";
    await db.exec(overtime);
    let duplicateRejected=false;
    try { await db.exec(overtime); } catch { duplicateRejected=true; }
    if (!duplicateRejected) throw new Error('same-day overtime duplicate accepted');
  } finally { await db.close(); }
});
