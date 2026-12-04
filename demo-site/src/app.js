'use strict';

// This preview is intentionally self-contained. All records are fictional.
const SAMPLE_DATE = '2026-12-04';
const DEMO_KEY = 'doctor-bae-fake-demo-session';
const ROLE_LABEL = { owner: '대표원장', manager: '실장', staff: '직원' };
const initialRole = new URLSearchParams(window.location.search).get('role');
let demoRole = Object.hasOwn(ROLE_LABEL, initialRole) ? initialRole : 'owner';
const staff = [
  { id: 1, name: '김가람', role: '대표원장', position: '대표원장', hire: '2021-03-02', total: 20, used: 6, pending: 1, schedule: '월·목 10:00–21:00 / 화·수 10:00–19:00 / 금 10:00–18:30' },
  { id: 2, name: '박지윤', role: '직원', position: '치과위생사', hire: '2023-05-15', total: 15, used: 4, pending: 0, schedule: '월·수·금 10:00–18:30 / 토 09:30–14:00' },
  { id: 3, name: '이서연', role: '실장', position: '실장', hire: '2022-01-03', total: 17, used: 3.5, pending: 0.5, schedule: '월·목 10:00–21:00 / 화·수·금 10:00–19:00' },
  { id: 4, name: '한도윤', role: '직원', position: '치과위생사', hire: '2024-09-02', total: 15, used: 7, pending: 2, schedule: '월·화·목 10:00–19:00 / 금 10:00–18:30 / 토 09:30–14:00' },
  { id: 5, name: '윤서아', role: '직원', position: '데스크', hire: '2025-02-10', total: 15, used: 2, pending: 0, schedule: '화·수·목 10:00–19:00 / 금 10:00–18:30 / 토 09:30–14:00' },
  { id: 6, name: '최하린', role: '직원', position: '진료보조', hire: '2025-06-16', total: 12, used: 1, pending: 0, schedule: '화·수·목·금 10:00–18:30 / 토 09:30–14:00' },
];
const viewer = () => staff.find((person) => person.id === (demoRole === 'owner' ? 1 : demoRole === 'manager' ? 3 : 4));
const demoWeeklyTime = (person, date) => {
  const day = ['일', '월', '화', '수', '목', '금', '토'][new Date(`${date}T00:00:00Z`).getUTCDay()];
  for (const part of person.schedule.split(' / ')) {
    const match = part.match(/^(.+?) (\d{2}:\d{2})–(\d{2}:\d{2})$/);
    if (match && match[1].includes(day)) return { is_workday: true, start: match[2], end: match[3] };
  }
  return { is_workday: false, start: '10:00', end: '19:00' };
};
const ownRows = (rows) => demoRole === 'staff' ? rows.filter((row) => row.name === viewer().name) : rows;
const managedStaff = () => staff.filter((person) => person.role !== '대표원장');
const reviewPending = (rows) => rows.filter((row) => row.status.includes('대기') &&
  (demoRole === 'staff' ? row.name === viewer().name :
    demoRole === 'manager' ? row.status.includes('실장') : row.status.includes('대표원장')));
const leave = [
  { name: '한도윤', period: '12.10 – 12.11', type: '연차', days: 2, status: '실장 확인 대기' },
  { name: '이서연', period: '12.11', type: '오후 반차', days: 0.5, status: '확정' },
  { name: '윤서아', period: '11.27', type: '연차', days: 1, status: '확정' },
  { name: '박지윤', period: '11.20', type: '연차', days: 1, status: '확정' },
];
const overtime = [
  { date: '12.04', name: '한도윤', scheduled: '18:30', out: '19:10', minutes: 40, manager: '대기', owner: '대기', status: '실장 확인 대기' },
  { date: '12.03', name: '윤서아', scheduled: '19:00', out: '20:05', minutes: 65, manager: '이서연 확인', owner: '대기', status: '대표원장 확인 대기' },
  { date: '12.02', name: '이서연', scheduled: '19:00', out: '19:35', minutes: 35, manager: '본인 기록', owner: '김가람 확인', status: '확정' },
  { date: '12.01', name: '최하린', scheduled: '18:30', out: '19:15', minutes: 45, manager: '이서연 확인', owner: '김가람 확인', status: '확정' },
];
const attendance = [
  { date: '12.04', name: '이서연', scheduled: '10:00', in: '09:58', out: '18:59', late: '—', status: '정상' },
  { date: '12.04', name: '한도윤', scheduled: '10:00', in: '10:12', out: '19:10', late: '7분', status: '실장 확인 대기' },
  { date: '12.04', name: '윤서아', scheduled: '10:00', in: '10:02', out: '18:30', late: '—', status: '정상' },
  { date: '12.03', name: '최하린', scheduled: '10:00', in: '10:08', out: '18:29', late: '3분', status: '대표원장 확인 대기' },
  { date: '12.02', name: '윤서아', scheduled: '10:00', in: '10:14', out: '19:00', late: '9분', status: '확정' },
];
const lateReviews = [
  { date: '12.04', name: '한도윤', minutes: '7분', manager: '대기', owner: '대기', status: '실장 확인 대기' },
  { date: '12.03', name: '최하린', minutes: '3분', manager: '이서연 확인', owner: '대기', status: '대표원장 확인 대기' },
  { date: '12.02', name: '윤서아', minutes: '9분', manager: '이서연 확인', owner: '김가람 확인', status: '확정' },
];
const clinicHours = [
  ['월요일', '10:00', '21:00', '13:00–14:30', '야간진료'],
  ['화요일', '10:00', '19:00', '13:00–14:30', '일반진료'],
  ['수요일', '10:00', '19:00', '13:00–14:30', '일반진료'],
  ['목요일', '10:00', '21:00', '13:00–14:30', '야간진료'],
  ['금요일', '10:00', '18:30', '13:00–14:30', '일반진료'],
  ['토요일', '09:30', '14:00', '없음', '주말진료'],
  ['일요일', '휴진', '—', '—', '휴진'],
];

const $ = (selector) => document.querySelector(selector);
const esc = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const status = (label) => {
  const tone = label.includes('확정') || label === '정상' ? 'green'
    : label.includes('대기') ? 'amber' : label.includes('기록') ? 'blue' : 'gray';
  return `<span class="pill ${tone}">${esc(label)}</span>`;
};
const pageHead = (title, desc) => `<div class="page-heading"><div><h1>${title}</h1>${desc ? `<p>${desc}</p>` : ''}</div><span class="date-badge">예시 기준일 ${SAMPLE_DATE}</span></div>`;
const metric = (label, value, foot = '') => `<div class="metric"><span class="label">${label}</span><strong>${value}</strong><span class="foot">${foot}</span></div>`;
const table = (heads, rows) => `<div class="table-wrap"><table><thead><tr>${heads.map((item) => `<th scope="col">${item}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
const demoButton = (label, action, id = '') => `<button type="button" class="demo-action" data-demo-action="${action}" ${id ? `data-staff-id="${id}"` : ''}>${label}</button>`;
const reviewButtons = (kind, row) => {
  if (demoRole === 'staff' || !row.status.includes('대기')) return '';
  const button = (label) => `<button type="button" class="demo-action demo-review" data-demo-review aria-label="${esc(row.name)} ${esc(kind)} ${label}">${label}</button>`;
  if (kind === '연차') return demoRole === 'owner' || staff.find((person) => person.name === row.name)?.role === '직원' ? button('승인') + button('반려') : '';
  if (demoRole === 'manager' && row.status === '실장 확인 대기' && row.name !== viewer().name) return button('실장 확인');
  if (demoRole === 'owner' && row.status === '대표원장 확인 대기')
    return kind === '지각' ? button('지각 확정') + button('예외 처리') : button('최종 확정') + button('반려');
  return '';
};

function dashboard() {
  const shownAttendance = ownRows(attendance.filter((row) => row.date === '12.04'));
  const pendingOvertime = reviewPending(overtime);
  const pendingLate = reviewPending(lateReviews);
  const pendingLeave = ownRows(leave).filter((row) => row.status.includes('대기') && demoRole !== 'staff' && (demoRole === 'owner' || row.name !== viewer().name));
  const pending = pendingOvertime.length + pendingLate.length + pendingLeave.length;
  const summary = demoRole === 'staff'
    ? `${metric('내 잔여 연차', `${viewer().total - viewer().used}일`, '승인된 사용 일수 반영')}${metric('내 지각 기록', '1건', '확인 대기')}${metric('내 초과근무', '40분', '확인 대기')}${metric('내 신청 대기', `${pending}건`, '연차·초과근무·지각')}`
    : `${metric('근태 관리 직원', '5명', '실장 1 · 직원 4')}${metric('이번 달 지각', '3건', '최종 확인 1 · 확인 대기 2')}${metric('초과근무', '1시간 20분', '확정 기록만 포함')}${metric('확인 대기', `${pending}건`, demoRole === 'manager' ? '실장 1차 확인' : '대표원장 최종 확인')}`;
  const pendingRows = [
    ...pendingLeave.map((row) => `<tr><td>연차</td><td class="name">${esc(row.name)}</td><td>${row.period}</td><td>${status(row.status)}${reviewButtons('연차', row)}</td></tr>`),
    ...pendingOvertime.map((row) => `<tr><td>초과근무</td><td class="name">${esc(row.name)}</td><td>${row.date}</td><td>${status(row.status)}${reviewButtons('초과근무', row)}</td></tr>`),
    ...pendingLate.map((row) => `<tr><td>지각</td><td class="name">${esc(row.name)}</td><td>${row.date}</td><td>${status(row.status)}${reviewButtons('지각', row)}</td></tr>`),
  ];
  return `${pageHead('대시보드', '')}
    <div class="hero"><div><span class="smallcaps">2026년 12월 · 인사관리</span><h2>${demoRole === 'staff' ? '내 출퇴근 현황' : '오늘의 출퇴근 현황'}</h2><p>QR 태그로 기록된 가짜 예시 현황입니다.</p></div><div class="hero-value">${shownAttendance.length} / ${demoRole === 'staff' ? 1 : managedStaff().length}<small>직원 출근 기록</small></div></div>
    <div class="grid metrics">${summary}</div>
    <div class="grid two"><div class="card"><div class="card-head"><h2>${demoRole === 'staff' ? '내 출퇴근' : '오늘 출퇴근'}</h2>${status('QR 기록 예시')}</div>${table(['직원', '출근', '퇴근', '상태'], shownAttendance.map((r) => `<tr><td class="name">${esc(r.name)}</td><td>${r.in}</td><td>${r.out}</td><td>${status(r.status)}</td></tr>`))}</div>
    <div class="card"><div class="card-head"><h2>${demoRole === 'staff' ? '내 기록 대기' : '확인 대기'}</h2><span class="pill amber">${pending}건</span></div>${table(['구분', '직원', '날짜', '단계'], pendingRows)}</div></div>
    <div class="card"><h2>운영 흐름 미리보기</h2><p class="card-sub">실제 운영에서는 관리자 권한이 있는 대표원장과 실장만 확인할 수 있습니다.</p><div class="steps"><div class="step"><b>직원이 직접 가입</b><span>가입 신청 후 실장 또는 대표원장이 승인합니다.</span></div><div class="step"><b>병원에서 QR 태그</b><span>갤럭시 또는 PC 리더기로 출퇴근을 기록합니다.</span></div><div class="step"><b>실장 → 대표원장 확인</b><span>지각과 초과근무를 두 단계로 확인합니다.</span></div></div></div>`;
}

function staffPage() {
  const visible = demoRole === 'staff' ? [viewer()] : staff;
  const canEdit = (person) => demoRole === 'owner' || (demoRole === 'manager' && person.role === '직원');
  const cards = demoRole === 'staff'
    ? `${metric('내 권한', '직원', '본인 기록만 조회')}${metric('올해 연차', `${viewer().total}일`, '지급 예시')}${metric('사용 연차', `${viewer().used}일`, '승인된 사용')}${metric('잔여 연차', `${viewer().total - viewer().used}일`, '신청 중 별도')}`
    : `${metric('대표원장', '1명', '최종 확인 및 전체 관리')}${metric('실장', '1명', '1차 확인 및 직원 관리')}${metric('직원', '4명', '본인 기록·QR 조회')}`;
  return `${pageHead('직원', '')}
    <div class="grid metrics">${cards}</div>
    <div class="card"><div class="card-head"><h2>${demoRole === 'staff' ? '내 정보' : '직원 목록'}</h2>${demoRole === 'staff' ? '<span class="pill blue">가짜 계정 1명</span>' : `<div class="demo-actions">${demoButton('＋ 직원 등록', 'add-staff')}<span class="pill blue">가짜 계정 ${visible.length}명</span></div>`}</div>${table(['이름', '권한', '직책', '입사일', '2026년 연차', '근무표', ...(demoRole === 'staff' ? [] : ['관리'])], visible.map((s) => `<tr><td class="name">${esc(s.name)}</td><td>${esc(s.role)}</td><td>${esc(s.position)}</td><td>${s.hire}</td><td>${s.role === '대표원장' ? '관리 전용' : `${s.total - s.used}일 남음`}</td><td>${s.role === '대표원장' ? '관리 전용' : status('설정됨')}</td>${demoRole === 'staff' ? '' : `<td><div class="demo-actions">${canEdit(s) ? demoButton('정보 수정', 'edit-staff', s.id) : ''}${canEdit(s) && s.role !== '대표원장' ? demoButton('요일 근무표', 'weekly', s.id) : ''}</div></td>`}</tr>`))}</div>
    <div class="card"><h2>권한 안내</h2><p class="card-sub">${demoRole === 'owner' ? '대표원장은 직원 전체 정보와 최종 승인 권한을 갖습니다.' : demoRole === 'manager' ? '실장은 직원 전체를 조회하고 직원의 지각·초과근무를 먼저 확인합니다.' : '직원은 본인 기록만 조회하고 자신의 QR을 사용합니다.'}</p><div class="note">${demoRole === 'staff' ? '다른 직원의 근태와 연차 정보는 이 화면에 표시되지 않습니다.' : '출퇴근 기록 수정은 대표원장과 실장만 가능합니다. 대표원장 계정은 근태 관리에서 제외됩니다.'}</div></div>`;
}

let selectedStaffId = 4;
function leavePage() {
  const person = demoRole === 'staff' ? viewer() : managedStaff().find((s) => s.id === selectedStaffId) || staff[3];
  const remain = person.total - person.used;
  return `${pageHead('연차', '직원별 지급·사용·잔여 일수를 확인합니다.')}
    <div class="card"><div class="filter">${demoRole === 'staff' ? `<strong>${esc(person.name)}님의 연차</strong>` : `<label for="leave-person">직원 선택</label><select id="leave-person">${managedStaff().map((s) => `<option value="${s.id}" ${s.id === person.id ? 'selected' : ''}>${esc(s.name)} · ${esc(s.role)}</option>`).join('')}</select>`}<span class="pill blue">2026년 지급일수 수동 확인 예시</span></div></div>
    <div class="grid metrics">${metric('2026년 지급', `${person.total}일`, '관리자가 연도별 확정')}${metric('사용 완료', `${person.used}일`, '승인된 연차')}${metric('신청 중', `${person.pending}일`, '잔여에서 아직 차감 전')}${metric('현재 잔여', `${remain}일`, '지급 − 사용 완료')}</div>
    <div class="card"><div class="card-head"><h2>연차 신청 내역</h2><span class="pill gray">읽기 전용</span></div>${table(['직원', '사용일', '유형', '차감', '처리 상태'], leave.filter((r) => r.name === person.name).map((r) => `<tr><td class="name">${esc(r.name)}</td><td>${r.period}</td><td>${r.type}</td><td>${r.days}일</td><td>${status(r.status)}${reviewButtons('연차', r)}</td></tr>`))}</div>
    <div class="card"><h2>연차 계산 안내</h2><p class="card-sub">직원별 근무요일과 공휴일·날짜별 예외를 반영해 휴가 차감일을 계산합니다.</p><div class="note">이 화면의 지급일수와 사용 내역은 모두 예시입니다. 실제 운영에서는 매년 대표원장 또는 실장이 직원별 지급일수를 확인합니다.</div></div>`;
}

function overtimePage() {
  const visible = ownRows(overtime);
  const approved = visible.filter((row) => row.status === '확정');
  const pending = visible.filter((row) => row.status.includes('대기'));
  const reviewNote = demoRole === 'owner' ? '대표원장은 실장 확인 후 최종 승인합니다.' :
    demoRole === 'manager' ? '실장은 직원 기록을 먼저 확인합니다. 실장 본인 기록은 대표원장이 확인합니다.' :
      '내 초과근무 기록은 실장 확인 후 대표원장이 최종 확인합니다.';
  return `${pageHead('초과근무', '')}
    <div class="grid metrics">${metric('12월 기록', `${visible.length}건`, '날짜당 직원별 1건')}${metric('최종 확정', `${approved.length}건`, '대표원장 확인')}${metric('확인 대기', `${pending.length}건`, '실장 또는 대표원장 단계')}</div>
    <div class="card note">${reviewNote} 이 데모에서는 확인·수정이 저장되지 않습니다.</div>
    <div class="card"><div class="card-head"><h2>${demoRole === 'staff' ? '내 초과근무' : '날짜별 초과근무'}</h2><span class="pill blue">QR 자동 기록 예시</span></div>${table(['날짜', '직원', '예정 퇴근', 'QR 퇴근', '초과', '실장 확인', '대표원장 확인', '상태'], visible.map((r) => `<tr><td>${r.date}</td><td class="name">${esc(r.name)}</td><td>${r.scheduled}</td><td>${r.out}</td><td class="strong">${r.minutes}분</td><td>${esc(r.manager)}</td><td>${esc(r.owner)}</td><td>${status(r.status)}${reviewButtons('초과근무', r)}</td></tr>`))}</div>
    <div class="card"><h2>확인 순서</h2><div class="steps"><div class="step"><b>QR 퇴근 기록</b><span>해당 직원의 요일별 근무표·날짜 예외에서 예정 종료를 읽습니다.</span></div><div class="step"><b>실장 1차 확인</b><span>직원 기록을 검토합니다. 실장 본인 기록은 대표원장에게 바로 갑니다.</span></div><div class="step"><b>대표원장 최종 확인</b><span>최종 확정합니다. 대표원장 계정은 근태 관리에서 제외됩니다.</span></div></div></div>`;
}

function attendancePage() {
  const records = ownRows(attendance), reviews = ownRows(lateReviews);
  return `${pageHead('출퇴근 · 지각', '병원에 둔 갤럭시 또는 PC QR 리더기로 기록합니다.')}
    <div class="grid two"><div class="card"><h2>QR 스캔 흐름</h2><p class="card-sub">실제 운영 화면의 사용 흐름을 설명하는 예시입니다.</p><div class="qr-row"><div class="sample-qr" aria-hidden="true"></div><div><strong>${demoRole === 'staff' ? '내 QR 배지' : '직원별 QR 배지'}</strong><p class="muted small">첫 태그 출근 · 다음 태그 퇴근<br />이 그림은 스캔할 수 없는 예시입니다.</p></div></div></div>${demoRole === 'staff' ? '' : `<div class="card"><h2>기기 연결</h2><p class="card-sub">관리자가 치과에 놓인 스캔용 기기를 연결합니다.</p><div class="note">갤럭시 카메라와 PC용 USB 2D QR 리더기가 같은 스캐너 주소를 사용합니다. 이 데모는 카메라·기기 연결을 실행하지 않습니다.</div></div>`}</div>
    <div class="card"><div class="card-head"><h2>${demoRole === 'staff' ? '내 출퇴근 기록' : '출퇴근 기록'}</h2><span class="pill blue">가짜 스캔 기록</span></div>${table(['날짜', '직원', '예정 출근', 'QR 출근', 'QR 퇴근', '지각', '처리'], records.map((r) => `<tr><td>${r.date}</td><td class="name">${esc(r.name)}</td><td>${r.scheduled}</td><td>${r.in}</td><td>${r.out}</td><td>${r.late}</td><td>${status(r.status)}</td></tr>`))}</div>
    <div class="card"><h2>${demoRole === 'staff' ? '내 지각 기록' : '지각 확인'}</h2><p class="card-sub">예시 지각 분은 예정 출근 시각에서 5분 유예를 뺀 값입니다. 실장 확인 후 대표원장이 최종 확인합니다.</p>${table(['날짜', '직원', '지각', '실장 확인', '대표원장 확인', '상태'], reviews.map((r) => `<tr><td>${r.date}</td><td class="name">${esc(r.name)}</td><td>${r.minutes}</td><td>${esc(r.manager)}</td><td>${esc(r.owner)}</td><td>${status(r.status)}${reviewButtons('지각', r)}</td></tr>`))}</div>`;
}

function schedulePage() {
  return `${pageHead('근무표 · 휴진일', '병원 진료시간과 직원별 근무시간은 별도로 관리합니다.')}
    ${demoRole === 'staff' ? '' : `<div class="demo-toolbar">${demoButton('휴무일 등록', 'add-holiday')}${demoButton('직원별 일정 등록', 'add-date-schedule')}</div>`}
    <div class="grid two"><div class="card"><div class="card-head"><h2>병원 진료시간</h2><span class="pill blue">제공해주신 기준</span></div>${table(['요일', '진료 시작', '진료 종료', '점심', '구분'], clinicHours.map((r) => `<tr><td class="name">${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td><td>${r[3]}</td><td>${status(r[4])}</td></tr>`))}</div>
    <div class="card"><h2>공휴일·휴진일</h2><p class="card-sub">한국 공휴일을 초안으로 불러오고 매년 확인합니다.</p>${table(['날짜', '휴진 사유', '확인'], [
      '<tr><td>2026.12.25</td><td class="name">크리스마스</td><td><span class="pill green">연도 확인 완료</span></td></tr>',
      '<tr><td>2027.01.01</td><td class="name">새해 첫날</td><td><span class="pill amber">다음 연도 확인 필요</span></td></tr>',
    ])}<p class="footer-note">공휴일 자료는 변경될 수 있으므로 관리자가 연도별로 확인합니다.</p></div></div>
    <div class="card"><h2>${demoRole === 'staff' ? '내 요일 근무표 예시' : '직원별 요일 근무표 예시'}</h2><p class="card-sub">진료시간을 전 직원의 출퇴근 기준으로 자동 적용하지 않습니다.</p>${table(['직원', '직책', '등록된 근무표'], (demoRole === 'staff' ? [viewer()] : managedStaff()).map((s) => `<tr><td class="name">${esc(s.name)}</td><td>${esc(s.position)}</td><td>${esc(s.schedule)}</td></tr>`))}</div>`;
}

const pages = { dashboard, staff: staffPage, leave: leavePage, overtime: overtimePage, attendance: attendancePage, schedule: schedulePage };
let activePage = 'dashboard';
function showDemoForm(action, staffId, trigger) {
  if (demoRole === 'staff') return;
  const person = staff.find((item) => item.id === staffId);
  const field = (label, name, value = '', type = 'text', required = false) => `<label class="demo-field"><span>${label}</span><input name="${name}" type="${type}" value="${esc(value)}" ${required ? 'required' : ''} /></label>`;
  let title, fields;
  if (action === 'add-staff' || action === 'edit-staff') {
    if (action === 'edit-staff' && (!person || (demoRole === 'manager' && person.role !== '직원'))) return;
    title = action === 'add-staff' ? '직원 등록 예시' : `${person.name} 정보 수정 예시`;
    fields = `${action === 'add-staff' ? `${field('로그인 아이디', 'username', '', 'text', true)}${field('초기 비밀번호', 'password', '', 'password', true)}` : ''}
      ${field('이름', 'name', person?.name || '', 'text', true)}${field('직책', 'position', person?.position || '')}
      <label class="demo-field"><span>권한</span><select name="role">${(demoRole === 'owner' ? ['대표원장', '실장', '직원'] : ['직원']).map((role) => `<option ${person?.role === role || !person && role === '직원' ? 'selected' : ''}>${role}</option>`).join('')}</select></label>
      ${field('입사일', 'hire_date', person?.hire || SAMPLE_DATE, 'date', true)}`;
  } else if (action === 'weekly' && person && person.role !== '대표원장' && (demoRole === 'owner' || person.role === '직원')) {
    title = `${person.name} 요일 근무표 예시`;
    fields = `<p class="demo-form-help">근무 요일을 선택하고 실제 출퇴근 시간을 입력하세요.</p>${['월', '화', '수', '목', '금', '토', '일'].map((day, i) => `<div class="demo-weekday"><label><input type="checkbox" name="day-${i}" ${i < 5 ? 'checked' : ''} /> ${day}요일</label><input aria-label="${day}요일 출근" type="time" value="10:00" /><input aria-label="${day}요일 퇴근" type="time" value="19:00" /></div>`).join('')}`;
  } else if (action === 'add-holiday') {
    title = '휴무일 등록 예시';
    fields = `${field('날짜', 'date', SAMPLE_DATE, 'date', true)}${field('휴무 사유', 'name', '', 'text', true)}${field('메모', 'note')}`;
  } else if (action === 'add-date-schedule') {
    title = '직원별 일정 등록 예시';
    const eligible = staff.filter((item) => item.role === '직원' || (demoRole === 'owner' && item.role === '실장'));
    const base = demoWeeklyTime(eligible[0], SAMPLE_DATE);
    fields = `<p class="demo-form-help">반복 근무시간은 직원 → 요일 근무표에서 등록합니다. 이 화면은 특정 날짜만 다를 때 사용합니다. 직원과 날짜를 고르면 기본 시간이 채워집니다.</p>
      ${field('날짜', 'date', SAMPLE_DATE, 'date', true)}<label class="demo-field"><span>직원</span><select name="staff">${eligible.map((item) => `<option value="${item.id}">${esc(item.name)}</option>`).join('')}</select></label>
      <label class="demo-field"><span>근무 여부</span><select name="is_workday"><option value="1" ${base.is_workday ? 'selected' : ''}>근무</option><option value="0" ${base.is_workday ? '' : 'selected'}>휴무</option></select></label>
      <div class="demo-time-row">${field('출근', 'start', base.start, 'time', true)}${field('퇴근', 'end', base.end, 'time', true)}</div>`;
  } else return;
  const overlay = document.createElement('div');
  overlay.className = 'demo-modal-overlay';
  overlay.innerHTML = `<div class="demo-modal" role="dialog" aria-modal="true" aria-labelledby="demo-modal-title"><div class="card-head"><h2 id="demo-modal-title">${esc(title)}</h2><button type="button" class="demo-close" aria-label="닫기">×</button></div><p class="demo-form-help">가짜 정보로 입력해 보세요. 이 데모에서는 저장되지 않습니다.</p><form class="demo-form">${fields}<p class="demo-save-message" role="status" hidden></p><div class="demo-actions"><button type="button" class="demo-action demo-cancel">닫기</button><button type="submit" class="demo-action demo-submit">저장</button></div></form></div>`;
  document.body.append(overlay);
  if (action === 'add-date-schedule') {
    const personInput = overlay.querySelector('[name="staff"]');
    const dateInput = overlay.querySelector('[name="date"]');
    const workdayInput = overlay.querySelector('[name="is_workday"]');
    const timeRow = overlay.querySelector('.demo-time-row');
    const startInput = overlay.querySelector('[name="start"]');
    const endInput = overlay.querySelector('[name="end"]');
    const toggleTimes = () => {
      const working = workdayInput.value === '1';
      timeRow.hidden = !working;
      for (const input of [startInput, endInput]) { input.disabled = !working; input.required = working; }
    };
    const applyWeekly = () => {
      if (!dateInput.value) return;
      const selected = staff.find((item) => item.id === Number(personInput.value));
      if (!selected) return;
      const base = demoWeeklyTime(selected, dateInput.value);
      workdayInput.value = base.is_workday ? '1' : '0';
      startInput.value = base.start;
      endInput.value = base.end;
      toggleTimes();
    };
    personInput.onchange = dateInput.onchange = applyWeekly;
    workdayInput.onchange = toggleTimes;
    toggleTimes();
  }
  const close = () => { overlay.remove(); if (trigger?.isConnected) trigger.focus(); };
  overlay.querySelector('.demo-close').onclick = overlay.querySelector('.demo-cancel').onclick = close;
  overlay.addEventListener('click', (event) => { if (event.target === overlay) close(); });
  overlay.addEventListener('keydown', (event) => { if (event.key === 'Escape') close(); });
  overlay.querySelector('form').onsubmit = (event) => {
    event.preventDefault();
    const message = overlay.querySelector('.demo-save-message');
    message.textContent = '읽기 전용 데모라 저장되지 않습니다.';
    message.hidden = false;
  };
  overlay.querySelector('input, select')?.focus();
}
function render() {
  $('#demo-role').value = demoRole;
  $('#demo-identity').textContent = `${ROLE_LABEL[demoRole]} 화면`;
  $('#demo-role-chip').textContent = `${ROLE_LABEL[demoRole]} 화면 미리보기`;
  $('#schedule-group').textContent = demoRole === 'staff' ? '내 근무 일정' : '운영 설정';
  $('.side-bottom span').textContent = `demo_view · ${ROLE_LABEL[demoRole]} · 읽기 전용`;
  for (const [page, label] of Object.entries(demoRole === 'staff'
    ? { staff: '내 정보', leave: '내 연차', overtime: '내 초과근무', attendance: '내 출퇴근 · 지각', schedule: '내 근무표 · 휴진일' }
    : { staff: '직원', leave: '연차', overtime: '초과근무', attendance: '출퇴근 · 지각', schedule: '근무표 · 휴진일' }))
    $(`#navigation [data-view="${page}"]`).textContent = label;
  $('#content').innerHTML = pages[activePage]();
  document.querySelectorAll('[data-view]').forEach((button) => {
    const active = button.dataset.view === activePage;
    button.classList.toggle('active', active);
    button.setAttribute('aria-current', active ? 'page' : 'false');
  });
}
$('#demo-role').addEventListener('change', (event) => {
  const next = event.target.value;
  if (!Object.hasOwn(ROLE_LABEL, next)) return;
  demoRole = next;
  activePage = 'dashboard';
  const url = new URL(window.location.href);
  url.searchParams.set('role', demoRole);
  window.history.replaceState(null, '', url);
  render();
});
function openDemo() {
  $('#login').hidden = true;
  $('#app').hidden = false;
  render();
}
$('#login-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const username = $('#username').value.trim();
  const password = $('#password').value;
  if (username !== 'demo_view' || password !== 'demo1234') {
    $('#login-error').textContent = '데모 아이디 또는 비밀번호를 확인해 주세요.';
    $('#login-error').hidden = false;
    return;
  }
  sessionStorage.setItem(DEMO_KEY, '1');
  $('#password').value = '';
  $('#login-error').hidden = true;
  openDemo();
});
$('#navigation').addEventListener('click', (event) => {
  const button = event.target.closest('[data-view]');
  if (!button || !pages[button.dataset.view]) return;
  activePage = button.dataset.view;
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
});
$('#content').addEventListener('change', (event) => {
  if (event.target.id === 'leave-person') {
    selectedStaffId = Number(event.target.value);
    render();
  }
});
$('#content').addEventListener('click', (event) => {
  const review = event.target.closest('[data-demo-review]');
  if (review && demoRole !== 'staff') {
    let message = $('#demo-review-notice');
    if (!message) {
      message = document.createElement('p');
      message.id = 'demo-review-notice';
      message.className = 'demo-save-message';
      message.setAttribute('role', 'status');
      $('#content').prepend(message);
    }
    message.textContent = '읽기 전용 데모라 승인·확인 결과가 저장되지 않습니다.';
    return;
  }
  const button = event.target.closest('[data-demo-action]');
  if (button) showDemoForm(button.dataset.demoAction, Number(button.dataset.staffId), button);
});
$('#logout').addEventListener('click', () => {
  sessionStorage.removeItem(DEMO_KEY);
  $('#app').hidden = true;
  $('#login').hidden = false;
  $('#username').focus();
});
if (sessionStorage.getItem(DEMO_KEY) === '1') openDemo();
