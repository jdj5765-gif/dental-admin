'use strict';
/**
 * 예시(데모) 데이터를 전부 지우고, 로그인용 대표원장 계정 하나만 남깁니다.
 *   node clear-demo.js
 * 지우는 대상: 환자 운영지표 · 근태 · QR 배지/스캔/기기 연결 · 가입 신청 · 연차 · 초과근무 · 변경 이력 · 세션 · 대표원장 외 모든 계정
 * 남기는 것  : 설정값(치과 이름, 기본 근무시간 등)과 대표원장 계정 1개
 */
const { db } = require('./db.js');

const before = {};
const tables = ['patient_stats', 'attendance', 'attendance_badges', 'attendance_scans',
  'scanner_sessions', 'signup_requests', 'leave_requests', 'overtime_requests', 'audit_log', 'sessions', 'users'];
for (const t of tables) before[t] = db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c;

// 대표원장 계정 하나만 남긴다 (없으면 만든다)
let owner = db.prepare("SELECT * FROM users WHERE role='owner' ORDER BY id LIMIT 1").get();
if (!owner) {
  const { hashPassword } = require('./db.js');
  const { salt, hash } = hashPassword('1234');
  const today = new Date().toLocaleDateString('sv-SE');
  db.prepare(`INSERT INTO users (username,name,role,position,hire_date,pw_salt,pw_hash)
              VALUES ('wonjang','대표원장','owner','',?,?,?)`).run(today, salt, hash);
  owner = db.prepare("SELECT * FROM users WHERE role='owner' ORDER BY id LIMIT 1").get();
}

db.exec('PRAGMA foreign_keys = OFF;');
for (const t of ['patient_stats', 'attendance', 'attendance_badges', 'attendance_scans',
  'scanner_sessions', 'signup_requests', 'leave_requests', 'overtime_requests', 'audit_log', 'sessions']) {
  db.prepare(`DELETE FROM ${t}`).run();
}
db.prepare('DELETE FROM users WHERE id != ?').run(owner.id);
db.exec('PRAGMA foreign_keys = ON;');

// 예시로 넣어둔 대표원장 정보도 비운다 (이름·직책·입사일은 직접 입력)
db.prepare(`UPDATE users SET name='대표원장', position='', hire_date=? WHERE id=?`)
  .run(new Date().toLocaleDateString('sv-SE'), owner.id);

db.prepare(`INSERT INTO audit_log (actor_name, action, target_type, detail)
            VALUES ('system','data.clear','all','예시 데이터 전체 삭제 — 대표원장 계정 1개만 유지')`).run();

console.log('예시 데이터를 삭제했습니다.\n');
for (const t of tables) {
  const now = db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c;
  console.log(`  ${t.padEnd(20)} ${String(before[t]).padStart(4)}행 → ${now}행`);
}
console.log(`\n남은 계정: ${owner.username} (대표원장) · 비밀번호는 기존 그대로입니다.`);
console.log('설정값(치과 이름, 기본 근무시간, 연차 규칙)은 유지했습니다.');
