'use strict';
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const { seed } = require('./db.js');
const A = require('./api.js');

seed();

const PORT = Number(process.env.PORT || 3300);
const HOST = process.env.HOST || '';
const PUBLIC = path.join(__dirname, 'public');
const SCANNER_BUNDLE = path.join(__dirname, 'node_modules', 'html5-qrcode', 'html5-qrcode.min.js');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.ico': 'image/x-icon', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
};

function send(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
      if (raw.length > 5e6) { reject(new A.HttpError(413, '요청 본문이 너무 큽니다.')); req.destroy(); }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new A.HttpError(400, 'JSON 형식이 올바르지 않습니다.')); }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname === '/scanner' ? 'scanner.html' : pathname.replace(/^\/+/, '');
  const file = pathname === '/vendor/html5-qrcode.min.js' ? SCANNER_BUNDLE : path.join(PUBLIC, path.normalize(rel));
  if ((file !== SCANNER_BUNDLE && !file.startsWith(PUBLIC + path.sep)) ||
      !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('찾을 수 없습니다.');
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}

async function route(req, res, url) {
  const p = url.pathname;
  const q = Object.fromEntries(url.searchParams);
  const method = req.method;
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const scannerToken = (req.headers.authorization || '').match(/^Scanner\s+(\S+)$/i)?.[1] || '';

  if (method === 'POST' && p === '/api/login') return send(res, 200, A.login(await readBody(req)));
  if (method === 'POST' && p === '/api/signup') return send(res, 200, A.registerSignup(await readBody(req)));
  if (method === 'POST' && p === '/api/attendance/scan')
    return send(res, 200, A.scanAttendance(scannerToken, await readBody(req)));
  if (method === 'POST' && p === '/api/scanner/logout')
    return send(res, 200, A.logoutScanner(scannerToken));

  const user = A.userFromToken(token);
  if (!user) return send(res, 401, { error: '로그인이 필요합니다.' });
  if (process.env.DENTAL_DEMO_VIEW_PASSWORD && user.username === 'demo_view' &&
      ((method !== 'GET' && !(method === 'POST' && p === '/api/logout')) ||
       /^\/api\/staff\/\d+\/badge$/.test(p)))
    return send(res, 403, { error: '데모 조회 계정은 변경할 수 없습니다.' });

  const body = method === 'GET' ? {} : await readBody(req);
  const seg = p.split('/').filter(Boolean); // ['api', ...]
  const id = Number(seg[2]);

  switch (`${method} ${p}`) {
    case 'POST /api/logout':          return send(res, 200, A.logout(token, user));
    case 'POST /api/scanner/session': return send(res, 200, A.createScannerSession(user));
    case 'POST /api/scanner/revoke-all': return send(res, 200, A.revokeAllScannerSessions(user));
    case 'GET /api/me':               return send(res, 200, { user: A.publicUser(user), canApprove: A.canApprove(user) });
    case 'GET /api/dashboard':        return send(res, 200, A.dashboard(user, q));
    case 'GET /api/staff':            return send(res, 200, A.listStaff(user, q));
    case 'POST /api/staff':           return send(res, 200, A.createStaff(user, body));
    case 'GET /api/signup-requests':  return send(res, 200, A.listSignupRequests(user));
    case 'GET /api/leave':            return send(res, 200, A.listLeave(user, q));
    case 'POST /api/leave':           return send(res, 200, A.createLeave(user, body));
    case 'GET /api/overtime':         return send(res, 200, A.listOvertime(user, q));
    case 'POST /api/overtime':        return send(res, 200, A.createOvertime(user, body));
    case 'GET /api/attendance':       return send(res, 200, A.listAttendance(user, q));
    case 'POST /api/attendance':      return send(res, 200, A.upsertAttendance(user, body));
    case 'POST /api/attendance/check-in':  return send(res, 200, A.checkIn(user, body));
    case 'POST /api/attendance/check-out': return send(res, 200, A.checkOut(user, body));
    case 'GET /api/stats':            return send(res, 200, A.listStats(user, q));
    case 'POST /api/stats':           return send(res, 200, A.saveStat(user, body));
    case 'POST /api/stats/import':    return send(res, 200, A.importStats(user, body));
    case 'GET /api/stats/monthly':    return send(res, 200, A.monthlyStats(user, q));
    case 'GET /api/settings':         return send(res, 200, A.getSettings(user));
    case 'PUT /api/settings':         return send(res, 200, A.putSettings(user, body));
    case 'GET /api/audit':            return send(res, 200, A.auditLog(user, q));
  }

  // 동적 경로
  if (seg[1] === 'staff' && id) {
    if (method === 'GET' && seg[3] === 'badge' && seg.length === 4)
      return send(res, 200, await A.getBadge(user, id));
    if (method === 'POST' && seg[3] === 'badge' && seg[4] === 'rotate' && seg.length === 5)
      return send(res, 200, await A.rotateBadge(user, id));
    if (method === 'PUT' && seg.length === 3) return send(res, 200, A.updateStaff(user, id, body));
    if (method === 'POST' && seg[3] === 'password') return send(res, 200, A.changePassword(user, id, body));
  }
  if (seg[1] === 'signup-requests' && id && seg.length === 4 && method === 'POST') {
    if (seg[3] === 'approve') return send(res, 200, A.approveSignup(user, id, body));
    if (seg[3] === 'reject') return send(res, 200, A.rejectSignup(user, id));
  }
  if ((seg[1] === 'leave' || seg[1] === 'overtime') && id && method === 'POST') {
    if (seg[3] === 'decide') return send(res, 200, A.decide(seg[1], user, id, body));
    if (seg[3] === 'cancel') return send(res, 200, A.cancelRequest(seg[1], user, id));
  }

  return send(res, 404, { error: '없는 경로입니다.' });
}

const keyFile = process.env.HTTPS_KEY_FILE;
const certFile = process.env.HTTPS_CERT_FILE;
if (Boolean(keyFile) !== Boolean(certFile))
  throw new Error('HTTPS_KEY_FILE과 HTTPS_CERT_FILE을 함께 지정하세요.');
const protocol = keyFile ? 'https' : 'http';
const listener = (req, res) => {
  const url = new URL(req.url, `${protocol}://${req.headers.host || 'localhost'}`);
  if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, url.pathname);

  route(req, res, url).catch((err) => {
    const status = err instanceof A.HttpError ? err.status : 500;
    if (status === 500) console.error(err);
    send(res, status, { error: err.message || '서버 오류가 발생했습니다.' });
  });
};
const server = keyFile
  ? https.createServer({ key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile) }, listener)
  : http.createServer(listener);

const onListen = () => {
  console.log(`\n  치과 운영관리 페이지: ${protocol}://${HOST || 'localhost'}:${server.address().port}`);
  console.log('  관리자 계정: wonjang\n');
};
if (HOST) server.listen(PORT, HOST, onListen);
else server.listen(PORT, onListen);

module.exports = server;
