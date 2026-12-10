const encoder = new TextEncoder();
const LIFETIME_MS = 30_000;
const CODE_PATTERN = /^DBA2\.([1-9]\d{0,14})\.(\d{10})\.([A-Za-z0-9_-]{43})$/;

async function keyFor(secret: string, usage: KeyUsage[]) {
  return crypto.subtle.importKey('raw', encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, usage);
}

function encode(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decode(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/') + '=');
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function badgeCodeUserId(code: string): number | null {
  const match = CODE_PATTERN.exec(code);
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) ? id : null;
}

export async function issueBadgeCode(secret: string, userId: number, now = Date.now()) {
  const expires = Math.ceil((now + LIFETIME_MS) / 1000);
  const message = `${userId}.${expires}`;
  const key = await keyFor(secret, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(message)));
  return { code: `DBA2.${message}.${encode(signature)}`,
    expires_at: new Date(expires * 1000).toISOString() };
}

export async function verifyBadgeCode(code: string, secret: string, userId: number,
  now = Date.now()): Promise<boolean> {
  const match = CODE_PATTERN.exec(code);
  if (!match || Number(match[1]) !== userId) return false;
  const expires = Number(match[2]) * 1000;
  if (!Number.isSafeInteger(expires) || expires <= now || expires > now + LIFETIME_MS + 1000)
    return false;
  const key = await keyFor(secret, ['verify']);
  return crypto.subtle.verify('HMAC', key, decode(match[3]),
    encoder.encode(`${userId}.${match[2]}`));
}
