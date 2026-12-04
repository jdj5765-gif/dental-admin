import { PGlite } from 'npm:@electric-sql/pglite@0.3.13';

Deno.test('retired director role blocks new accounts and preserves historical users', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated;');
    await db.exec(await Deno.readTextFile(new URL('./20261203041148_initial_hr.sql', import.meta.url)));
    await db.exec(`insert into dental_hr.users (username,name,role,hire_date,pw_salt,pw_hash)
      values ('legacy_director','기존 원장','director','2026-01-01','salt','hash')`);
    await db.exec(await Deno.readTextFile(new URL('./20261204121948_retire_director_role.sql', import.meta.url)));
    const preserved = await db.query<{role: string}>("select role from dental_hr.users where username='legacy_director'");
    if (preserved.rows[0]?.role !== 'director') throw new Error('historical director was changed');
    await db.exec("update dental_hr.users set name='기존 원장 수정',role='director' where username='legacy_director'");
    await db.exec("update dental_hr.users set role='staff' where username='legacy_director'");
    let restored = false;
    try { await db.exec("update dental_hr.users set role='director' where username='legacy_director'"); }
    catch { restored = true; }
    if (!restored) throw new Error('director role can be assigned again');
    let created = false;
    try {
      await db.exec(`insert into dental_hr.users (username,name,role,hire_date,pw_salt,pw_hash)
        values ('new_director','새 원장','director','2026-01-01','salt','hash')`);
    } catch { created = true; }
    if (!created) throw new Error('new director was created');
    for (const role of ['owner', 'manager', 'staff']) {
      await db.exec(`insert into dental_hr.users (username,name,role,hire_date,pw_salt,pw_hash)
        values ('new_${role}','새 직원','${role}','2026-01-01','salt','hash')`);
    }
    const count = await db.query<{n: number}>("select count(*)::integer as n from dental_hr.users where role<>'director'");
    if (count.rows[0].n !== 4) throw new Error('supported roles were rejected');
  } finally { await db.close(); }
});
