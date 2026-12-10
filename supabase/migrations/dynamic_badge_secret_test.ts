import { PGlite } from 'npm:@electric-sql/pglite@0.3.13';

Deno.test('dynamic badge migration separates printed tokens from private secrets', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated;');
    await db.exec(await Deno.readTextFile(new URL('./20261203041148_initial_hr.sql', import.meta.url)));
    await db.exec(`insert into dental_hr.users (username,name,role,hire_date,pw_salt,pw_hash)
      values ('staff_one','직원 1','staff','2026-01-01','salt','hash'),
             ('staff_two','직원 2','staff','2026-01-01','salt','hash'),
             ('staff_three','직원 3','staff','2026-01-01','salt','hash')`);
    await db.exec(`insert into dental_hr.attendance_badges (user_id,token)
      values (1,'DBA1.printed-first'),(2,'DBA1.printed-second')`);
    await db.exec(await Deno.readTextFile(new URL('./20261210221500_dynamic_badge_secret.sql', import.meta.url)));
    const badges = await db.query<{token:string;qr_secret:string}>(
      'select token,qr_secret from dental_hr.attendance_badges order by user_id');
    if (badges.rows.length !== 2 || badges.rows[0].token !== 'DBA1.printed-first' ||
        badges.rows[1].token !== 'DBA1.printed-second') throw new Error('printed tokens were changed');
    if (badges.rows.some((badge) => !/^[0-9a-f]{64}$/.test(badge.qr_secret) ||
        badge.qr_secret === badge.token)) throw new Error('private secret missing or exposed');
    if (badges.rows[0].qr_secret === badges.rows[1].qr_secret)
      throw new Error('staff share a private secret');
    await db.exec(`insert into dental_hr.attendance_badges (user_id,token)
      values (3,'DBA1.new-printed-token')`);
    const fresh = await db.query<{qr_secret:string}>(
      'select qr_secret from dental_hr.attendance_badges where user_id=3');
    if (!/^[0-9a-f]{64}$/.test(fresh.rows[0]?.qr_secret))
      throw new Error('new badge missing default secret');
  } finally { await db.close(); }
});
