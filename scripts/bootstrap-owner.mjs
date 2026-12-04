import { randomBytes, pbkdf2Sync } from 'node:crypto';

const password = randomBytes(24).toString('base64url');
const salt = randomBytes(16).toString('base64url');
const iterations = 210000;
const hash = pbkdf2Sync(password, Buffer.from(salt, 'base64url'), iterations, 32, 'sha256')
  .toString('base64url');
const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
}).formatToParts(new Date()).map(({ type, value }) => [type, value]));
const hireDate = `${parts.year}-${parts.month}-${parts.day}`;
process.stdout.write(JSON.stringify({ username: 'wonjang', name: '대표원장',
  password, salt, hash, iterations, hireDate }) + '\n');

