'use strict';
/**
 * 화면 확인용 예시 데이터 생성기.
 *   node seed-demo.js
 * 실제 운영 데이터가 들어간 뒤에는 실행하지 마세요. (같은 날짜의 지표를 덮어씁니다)
 */
const { db, seed } = require('./db.js');
const L = require('./lib.js');

seed();

const pad = (n) => String(n).padStart(2, '0');
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));

const owner = db.prepare("SELECT * FROM users WHERE role='owner'").get();
const manager = db.prepare("SELECT * FROM users WHERE role='manager'").get();
const staff = db.prepare("SELECT * FROM users WHERE role='staff' ORDER BY id").all();

/* ---------- 최근 6개월 환자 운영지표 ---------- */
const base = new Date();
let statCount = 0;
for (let back = 5; back >= 0; back--) {
  const d = new Date(base.getFullYear(), base.getMonth() - back, 1);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const growth = 1 + (5 - back) * 0.04; // 완만한 성장 추세
  for (let day = 1; day <= last; day++) {
    const cur = new Date(d.getFullYear(), d.getMonth(), day);
    if (cur > base) break;
    const wd = cur.getDay();
    if (wd === 0) continue;               // 일요일 휴진
    const half = wd === 6;                // 토요일 반일
    const date = `${cur.getFullYear()}-${pad(cur.getMonth() + 1)}-${pad(day)}`;
    const registered = Math.round(rnd(half ? 22 : 42, half ? 34 : 62) * growth);
    const noshow = rnd(0, 2);
    const canceled = rnd(1, 4);
    const visited = registered - noshow;
    const nw = Math.round(rnd(2, 7) * growth);
    const ch = [0, 0, 0, 0, 0];
    for (let i = 0; i < nw; i++) ch[[0, 0, 0, 1, 1, 2, 3, 4][rnd(0, 7)]]++;
    db.prepare(`INSERT INTO patient_stats
      (stat_date,new_patients,registered,visited,canceled,noshow,revisit,ch_naver,ch_referral,ch_sign,ch_ad,ch_etc,memo,updated_by,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,datetime('now','localtime'))
      ON CONFLICT(stat_date) DO UPDATE SET
        new_patients=excluded.new_patients, registered=excluded.registered, visited=excluded.visited,
        canceled=excluded.canceled, noshow=excluded.noshow, revisit=excluded.revisit,
        ch_naver=excluded.ch_naver, ch_referral=excluded.ch_referral, ch_sign=excluded.ch_sign,
        ch_ad=excluded.ch_ad, ch_etc=excluded.ch_etc, updated_by=excluded.updated_by`)
      .run(date, nw, registered, visited, canceled, noshow, visited - nw,
        ch[0], ch[1], ch[2], ch[3], ch[4], half ? '토요일 반일 진료' : '', manager.id);
    statCount++;
  }
}

/* ---------- 이번 달 근태 ---------- */
const month = L.thisMonth();
const daysInMonth = new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
let attCount = 0, lateCount = 0;
for (const u of staff) {
  for (let day = 1; day <= Math.min(daysInMonth, base.getDate()); day++) {
    const cur = new Date(base.getFullYear(), base.getMonth(), day);
    const wd = cur.getDay();
    if (wd === 0) continue;
    const date = `${month}-${pad(day)}`;
    const lateMin = Math.random() < 0.12 ? rnd(6, 25) : 0;
    const inTime = `09:${pad(lateMin ? lateMin : rnd(0, 5) === 0 ? 0 : rnd(0, 4))}`;
    const late = L.calcLate(u.work_start, inTime);
    db.prepare(`INSERT OR IGNORE INTO attendance
      (user_id,work_date,scheduled_in,actual_in,actual_out,late_minutes,late_reason)
      VALUES (?,?,?,?,?,?,?)`)
      .run(u.id, date, u.work_start, inTime, wd === 6 ? '14:10' : '18:0' + rnd(0, 9), late,
        late ? ['대중교통 지연', '개인 사정', ''][rnd(0, 2)] : '');
    attCount++;
    if (late) lateCount++;
  }
}

/* ---------- 연차 · 초과근무 신청 ---------- */
const mk = (u, off, type, reason) => {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + off);
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const days = type === 'annual' ? 1 : 0.5;
  return db.prepare(`INSERT INTO leave_requests (user_id,type,start_date,end_date,days,reason)
                     VALUES (?,?,?,?,?,?)`).run(u.id, type, date, date, days, reason).lastInsertRowid;
};
if (db.prepare('SELECT COUNT(*) c FROM leave_requests').get().c === 0) {
  const a = mk(staff[0], -6, 'annual', '병원 진료');
  db.prepare(`UPDATE leave_requests SET status='approved', decided_by=?, decided_at=datetime('now','localtime') WHERE id=?`).run(owner.id, a);
  mk(staff[1], 5, 'annual', '가족 행사');
  mk(staff[2], 3, 'half_pm', '개인 일정');
}
if (db.prepare('SELECT COUNT(*) c FROM overtime_requests').get().c === 0) {
  const ot = (u, off, s, e, reason) => {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + off);
    const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    return db.prepare(`INSERT INTO overtime_requests (user_id,work_date,start_time,end_time,minutes,reason)
                       VALUES (?,?,?,?,?,?)`).run(u.id, date, s, e, L.diffMinutes(s, e), reason).lastInsertRowid;
  };
  for (const [u, off, s, e, r] of [[staff[0], -9, '18:00', '20:30', '임플란트 수술 보조'],
    [staff[1], -7, '18:00', '19:40', '재고 정리'], [staff[0], -3, '18:00', '21:00', '야간 진료']]) {
    const id = ot(u, off, s, e, r);
    db.prepare(`UPDATE overtime_requests SET status='approved', decided_by=?, decided_at=datetime('now','localtime') WHERE id=?`).run(owner.id, id);
  }
  ot(staff[2], -1, '18:00', '19:30', '데스크 마감 지원');
}

console.log(`예시 데이터 생성 완료 — 환자지표 ${statCount}일, 근태 ${attCount}건(지각 ${lateCount}), 연차·초과근무 신청 포함`);
