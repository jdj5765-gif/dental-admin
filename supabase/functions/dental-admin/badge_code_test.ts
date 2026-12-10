import { badgeCodeUserId, issueBadgeCode, verifyBadgeCode } from './badge_code.ts';

Deno.test('dynamic badge belongs to its staff member and expires', async () => {
  const now = Date.parse('2026-12-10T00:00:00Z');
  const badge = await issueBadgeCode('DBA1.example-secret', 17, now);
  if (badgeCodeUserId(badge.code) !== 17) throw new Error('staff id missing');
  if (!await verifyBadgeCode(badge.code, 'DBA1.example-secret', 17, now + 10_000))
    throw new Error('fresh badge rejected');
  if (await verifyBadgeCode(badge.code, 'DBA1.example-secret', 17, now + 31_000))
    throw new Error('expired badge accepted');
  if (await verifyBadgeCode(badge.code, 'DBA1.example-secret', 18, now))
    throw new Error('badge accepted for another staff member');
});

Deno.test('tampered and old printable badges cannot scan', async () => {
  const now = Date.parse('2026-12-10T00:00:00Z');
  const privateSecret = 'new-private-secret-independent-of-printed-token';
  const printedToken = 'DBA1.old-printed-token';
  const { code } = await issueBadgeCode(privateSecret, 17, now);
  const parts = code.split('.');
  const tampered = `DBA2.17.${Number(parts[2]) + 1}.${parts[3]}`;
  if (await verifyBadgeCode(tampered, privateSecret, 17, now))
    throw new Error('tampered expiry accepted');
  if (await verifyBadgeCode(code, printedToken, 17, now))
    throw new Error('wrong key accepted');
  const forged = await issueBadgeCode(printedToken, 17, now);
  if (await verifyBadgeCode(forged.code, privateSecret, 17, now))
    throw new Error('printed token forged a dynamic badge');
  if (badgeCodeUserId('DBA1.printed-token') !== null)
    throw new Error('old static badge accepted');
});
