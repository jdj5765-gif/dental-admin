'use strict';

/* ============================== 공통 유틸 ============================== */

const S = {
  token: localStorage.getItem('token') || '',
  me: null,
  canApprove: false,
  page: 'dashboard',
  month: new Date().toISOString().slice(0, 7),
  settings: {},
  pendingCount: 0,
  myRemain: null,
  openGroups: [],
  noticeIdx: 0,
  lastTitle: '',
  lastDesc: '',
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (n) => Number(n || 0).toLocaleString('ko-KR');
const hm = (m) => `${Math.floor((m || 0) / 60)}시간 ${(m || 0) % 60}분`;
const todayStr = () => new Date().toLocaleDateString('sv-SE');

const ROLE_NAME = { owner: '대표원장', director: '원장', manager: '실장', staff: '직원' };
const canManageClinic = () => S.me && (S.me.role === 'owner' || S.me.role === 'manager');
const canViewClinic = () => S.me && S.me.role !== 'staff';
const STATUS_NAME = { pending: '대기', approved: '승인', rejected: '반려', canceled: '취소' };
const LEAVE_TYPE = { annual: '연차', half_am: '오전 반차', half_pm: '오후 반차', hourly: '시간차' };
const WORK_STATUS = { active: '재직', leave: '휴직', resigned: '퇴사' };
const CHANNELS = [['ch_naver', '네이버'], ['ch_referral', '소개'], ['ch_sign', '간판'], ['ch_ad', '광고'], ['ch_etc', '기타']];

function toast(msg, isErr) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast show' + (isErr ? ' err' : '');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.className = 'toast'; }, 3000);
}

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(S.token ? { Authorization: `Bearer ${S.token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && S.me) { logoutLocal(); throw new Error('세션이 만료되었습니다. 다시 로그인해 주세요.'); }
  if (!res.ok) throw new Error(data.error || '요청을 처리하지 못했습니다.');
  return data;
}

function logoutLocal() {
  S.token = ''; S.me = null;
  localStorage.removeItem('token');
  renderLogin();
}

function modal(title, innerHtml, onSubmit) {
  const host = $('#modal');
  host.innerHTML = `<div class="modal-bg"><form class="modal"><h3>${esc(title)}</h3>${innerHtml}
    <div class="modal-actions">
      <button type="button" class="btn ghost" data-close>취소</button>
      <button type="submit" class="btn">저장</button>
    </div></form></div>`;
  const close = () => { host.innerHTML = ''; };
  $('[data-close]', host).onclick = close;
  $('.modal-bg', host).onclick = (e) => { if (e.target.classList.contains('modal-bg')) close(); };
  $('form', host).onsubmit = async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    try { await onSubmit(data, close); } catch (err) { toast(err.message, true); }
  };
  const first = $('input, select, textarea', host);
  if (first) first.focus();
  return close;
}

/* ================================ 로그인 ================================ */

function renderLogin(message = '') {
  $('#root').innerHTML = `
    <div class="login-wrap">
      <form class="login-card" id="loginForm">
        <img class="login-logo" src="/logo.png" alt="닥터배치과 로고" />
        <h1>치과 운영관리</h1>
        <p class="sub">인사관리 · 환자 운영지표 내부 관리페이지</p>
        ${message ? `<p class="auth-message" role="status">${esc(message)}</p>` : ''}
        <label class="field"><span>아이디</span><input name="username" autocomplete="username" required /></label>
        <label class="field"><span>비밀번호</span><input name="password" type="password" autocomplete="current-password" required /></label>
        <button class="btn" style="width:100%;margin-top:4px">로그인</button>
        <button class="auth-switch" id="showSignup" type="button">직원 회원가입</button>
        <p class="auth-help">직원 가입 신청은 대표원장 또는 실장 승인 후 사용할 수 있습니다.</p>
      </form>
    </div>`;
  $('#showSignup').onclick = renderSignup;
  $('#loginForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    try {
      const r = await api('POST', '/api/login', f);
      S.token = r.token;
      localStorage.setItem('token', r.token);
      await boot();
    } catch (err) { toast(err.message, true); }
  };
}

function renderSignup() {
  $('#root').innerHTML = `
    <div class="login-wrap">
      <form class="login-card" id="signupForm">
        <img class="login-logo" src="/logo.png" alt="닥터배치과 로고" />
        <h1>직원 회원가입</h1>
        <p class="sub">신청 후 대표원장 또는 실장이 승인하면 로그인하고 출퇴근 QR을 받을 수 있습니다.</p>
        <label class="field"><span>이름</span><input name="name" autocomplete="name" minlength="2" maxlength="50" required /></label>
        <label class="field"><span>아이디</span><input name="username" autocomplete="username" pattern="[A-Za-z0-9_]{3,20}" title="영문·숫자·밑줄 3~20자" required /></label>
        <label class="field"><span>비밀번호 (8자 이상)</span><input name="password" type="password" autocomplete="new-password" minlength="8" required /></label>
        <label class="field"><span>비밀번호 확인</span><input name="passwordConfirm" type="password" autocomplete="new-password" minlength="8" required /></label>
        <button class="btn" type="submit" style="width:100%;margin-top:4px">가입 신청</button>
        <button class="auth-switch" id="backLogin" type="button">로그인으로 돌아가기</button>
      </form>
    </div>`;
  $('#backLogin').onclick = () => renderLogin();
  $('#signupForm').onsubmit = async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    if (data.password !== data.passwordConfirm) {
      toast('비밀번호 확인이 일치하지 않습니다.', true);
      return;
    }
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await api('POST', '/api/signup', { username: data.username, name: data.name, password: data.password });
      renderLogin('가입 신청이 접수되었습니다. 대표원장 또는 실장 승인 후 로그인할 수 있습니다.');
    } catch (err) {
      toast(err.message, true);
      button.disabled = false;
    }
  };
}

/* ================================ 셸/메뉴 ================================ */

const svg = (d, extra = '') => `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}${extra}</svg>`;
const ICON = {
  tooth: `<svg width="17" height="17" viewBox="0 0 24 24" fill="#ffffff"><path d="M12 2c2.2 0 3 .9 5 .9S20.5 2 21 4.4c.5 2.6-.9 5-1.4 7.6-.4 2.2-.3 4.6-1.1 7-.4 1.3-1 2.6-2 2.6-1.3 0-1.4-2.2-1.7-4.2-.3-1.9-.7-3.4-1.8-3.4s-1.5 1.5-1.8 3.4c-.3 2-.4 4.2-1.7 4.2-1 0-1.6-1.3-2-2.6-.8-2.4-.7-4.8-1.1-7C4.9 9.4 3.5 7 4 4.4 4.5 2 6 2.9 7 2.9S9.8 2 12 2z"/></svg>`,
  grid: svg('<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>'),
  users: svg('<path d="M16 20v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="3.2"/><path d="M22 20v-2a4 4 0 0 0-3-3.8"/><path d="M16.5 3.6a4 4 0 0 1 0 6.8"/>'),
  chart: svg('<path d="M3 3v18h18"/><path d="M7 15l4-5 3 3 5-7"/>'),
  gear: svg('<circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1v.3a2 2 0 1 1-4 0V21a1.6 1.6 0 0 0-2.7-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.6 1.6 0 0 0 3 15a2 2 0 1 1 0-4 1.6 1.6 0 0 0 1.2-2.7l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.6 1.6 0 0 0 9.7 4.4a2 2 0 1 1 4 0 1.6 1.6 0 0 0 2.7 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.6 1.6 0 0 0 21 11a2 2 0 1 1 0 4z"/>'),
  card: svg('<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M2 10h20"/>'),
  chev: `<svg class="chev" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>`,
  clock: `<svg width="25" height="25" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/></svg>`,
};

const MENU = [
  { id: 'dashboard', label: '대시보드', icon: 'grid' },
  { label: '인사관리', icon: 'users', children: [['staff', '직원'], ['leave', '연차'], ['overtime', '초과근무'], ['attendance', '지각 · 출퇴근']] },
  { label: '환자 운영지표', icon: 'chart', clinicOnly: true, children: [['stats-daily', '일별 지표'], ['stats-monthly', '월별 현황'], ['stats-channel', '유입 경로 분석']] },
  { label: '설정', icon: 'gear', managerOnly: true, children: [['settings', '근무 · 연차 · 권한'], ['audit', '변경 이력']] },
  { label: '급여관리', icon: 'card', disabled: true },
];

const NOTICES = [
  ['접수 환자 수는 <b>방문 건수</b> 기준입니다.', '한 사람이 한 달에 세 번 오면 3건으로 집계합니다.'],
  ['환자 지표는 치과 프로그램 CSV로 한 번에 올릴 수 있습니다.', '환자 운영지표 → 일별 입력 → CSV 업로드'],
  ['직원은 개인 QR로 출퇴근을 기록합니다.', '갤럭시 카메라나 치과 PC 리더기에서 스캔합니다.'],
  ['연차는 반차 0.5일, 시간차는 시간 단위로 차감됩니다.', '기준 시간은 설정에서 바꿀 수 있습니다.'],
  ['급여관리는 1차 버전에 포함하지 않았습니다.', '권한 구조는 미리 분리해 두었습니다.'],
];

function renderShell() {
  const canManage = canManageClinic();
  const sideNum = canManage
    ? { label: '승인 대기', value: S.pendingCount, unit: '건' }
    : { label: '내 잔여 연차', value: S.myRemain ?? '-', unit: '일' };

  const navItem = (id, label, icon, badge) => `
    <div class="nav-item ${S.page === id ? 'active' : ''}" data-page="${id}">
      ${icon ? `<span class="ico">${ICON[icon]}</span>` : ''}
      <span class="txt">${label}</span>
      ${badge ? `<span class="nav-badge">${badge}</span>` : ''}
    </div>`;

  const nav = MENU.filter((m) => (!m.managerOnly || canManage) && (!m.clinicOnly || canViewClinic())).map((m) => {
    if (m.disabled) return `<div class="nav-item disabled"><span class="ico">${ICON[m.icon]}</span><span class="txt">${m.label}</span><span style="font-size:11.5px;color:#5b616a">추후</span></div>`;
    if (!m.children) return navItem(m.id, m.label, m.icon, m.id === 'dashboard' && canManage ? S.pendingCount : 0);
    const open = S.openGroups.includes(m.label) || m.children.some(([id]) => id === S.page);
    return `
      <div class="nav-item ${open ? 'open' : ''}" data-group="${esc(m.label)}">
        <span class="ico">${ICON[m.icon]}</span><span class="txt">${m.label}</span>${ICON.chev}
      </div>
      ${open ? `<div class="nav-sub">${m.children.map(([id, label]) => navItem(id, label)).join('')}</div>` : ''}`;
  }).join('');

  $('#root').innerHTML = `
    <div class="app">
      <aside class="side">
        <div class="logo"><span class="mark"><img src="/logo.png" alt="닥터배치과 로고" /></span><b>닥터배</b><span>for clinic</span></div>
        <div class="clinic">${esc(S.settings.clinic_name || '치과 운영관리')}</div>
        <div class="side-card">
          <div class="label">${sideNum.label}</div>
          <div class="value">${num(sideNum.value)}<small>${sideNum.unit}</small></div>
        </div>
        <div class="side-guide">ⓘ 내부 관리페이지 v1</div>
        <nav class="nav">${nav}</nav>
      </aside>
      <main class="main">
        <div class="notice" id="noticeBar"></div>
        <div class="topbar">
          <div>
            <h2 id="pageTitle"></h2>
            <div class="desc" id="pageDesc"></div>
          </div>
          <div class="userbox">
            <div class="avatar">${esc(S.me.name.slice(-2))}</div>
            <b>${esc(S.me.name)}</b>
            <span class="role-chip">${ROLE_NAME[S.me.role]}</span>
            <button class="btn ghost sm" id="logoutBtn">로그아웃</button>
          </div>
        </div>
        <div id="view"></div>
      </main>
    </div>
    <button class="fab" id="fabBtn" title="${canManage ? '출퇴근 기록' : '내 출퇴근 QR 보기'}">${ICON.clock}</button>`;

  $$('[data-page]').forEach((n) => { n.onclick = () => { S.page = n.dataset.page; render(); }; });
  $$('[data-group]').forEach((n) => {
    n.onclick = () => {
      const g = n.dataset.group;
      S.openGroups = S.openGroups.includes(g) ? S.openGroups.filter((x) => x !== g) : [...S.openGroups, g];
      render();
    };
  });
  $('#logoutBtn').onclick = async () => { try { await api('POST', '/api/logout'); } catch {} logoutLocal(); };
  $('#fabBtn').onclick = openAttendanceAction;
  renderNotice();
}

function renderNotice() {
  const bar = $('#noticeBar');
  if (!bar) return;
  const [msg, sub] = NOTICES[S.noticeIdx % NOTICES.length];
  bar.innerHTML = `
    <span style="color:#b0b5bc">📌</span>
    <div class="msg">${msg}<em>${sub}</em></div>
    <span class="pager">${(S.noticeIdx % NOTICES.length) + 1}/${NOTICES.length}</span>
    <button data-nt="-1">‹</button><button data-nt="1">›</button>`;
  $$('[data-nt]', bar).forEach((b) => {
    b.onclick = () => { S.noticeIdx = (S.noticeIdx + Number(b.dataset.nt) + NOTICES.length) % NOTICES.length; renderNotice(); };
  });
}

function setTitle(t, d) {
  S.lastTitle = t; S.lastDesc = d || '';
  const h = $('#pageTitle'), p = $('#pageDesc');
  if (h) h.textContent = t;
  if (p) p.textContent = d || '';
}

/** 숫자 타일 (레퍼런스의 큰 숫자 박스) */
function tile(label, value, unit, deltaHtml) {
  return `<div class="tile">
    <div class="n">${typeof value === 'number' ? num(value) : value}${unit ? `<small>${unit}</small>` : ''}</div>
    <div class="l">${label}</div>
    ${deltaHtml || ''}
  </div>`;
}

async function openCheckModal() {
  if (!canManageClinic()) return showStaffBadge(S.me);
  let att = null;
  try { att = (await api('GET', `/api/attendance?month=${todayStr().slice(0, 7)}`)).find((a) => a.work_date === todayStr() && a.user_id === S.me.id) || null; } catch {}
  const close = modal('대표원장·실장 출퇴근 예외 기록', `
    <div class="grid g2" style="margin-bottom:16px">
      ${tile('출근', att && att.actual_in ? att.actual_in : '–')}
      ${tile('퇴근', att && att.actual_out ? att.actual_out : '–')}
    </div>
    ${att && att.late_minutes > 0 ? `<div class="note" style="margin-bottom:14px">오늘 <b class="hi">${att.late_minutes}분</b> 지각으로 기록되었습니다.${att.excused ? ' (예외 처리됨)' : ''}</div>` : ''}
    <div class="row">
      <button type="button" class="btn yellow" id="mCi" ${att && att.actual_in ? 'disabled' : ''}>출근하기</button>
      <button type="button" class="btn ghost" id="mCo" ${!att || !att.actual_in || att.actual_out ? 'disabled' : ''}>퇴근하기</button>
    </div>`, async (_, c) => c());
  $('.modal-actions').style.display = 'none';
  const run = async (path, label) => {
    try { const r = await api('POST', path, {}); close(); toast(`${label} ${r.time} 기록${r.late_minutes ? ` · 지각 ${r.late_minutes}분` : ''}`); render(); }
    catch (e) { toast(e.message, true); }
  };
  $('#mCi').onclick = () => run('/api/attendance/check-in', '출근');
  $('#mCo').onclick = () => run('/api/attendance/check-out', '퇴근');
}

function openAttendanceAction() {
  if (!canManageClinic()) return showStaffBadge(S.me);
  return openCheckModal();
}

async function render() {
  renderShell();
  const view = $('#view');
  view.innerHTML = '<div class="empty">불러오는 중…</div>';
  try {
    await PAGES[S.page](view);
  } catch (err) {
    view.innerHTML = `<div class="card"><div class="empty">${esc(err.message)}</div></div>`;
  }
}

function monthToolbar(extra = '') {
  return `<div class="toolbar">
    <div class="month-box">
      <button data-mv="-1">‹</button>
      <input type="month" id="monthPick" value="${S.month}" />
      <button data-mv="1">›</button>
    </div>
    <div class="spacer"></div>${extra}
  </div>`;
}
function bindMonth() {
  $$('[data-mv]').forEach((b) => {
    b.onclick = () => {
      const [y, m] = S.month.split('-').map(Number);
      const d = new Date(y, m - 1 + Number(b.dataset.mv), 1);
      S.month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      render();
    };
  });
  const p = $('#monthPick');
  if (p) p.onchange = () => { S.month = p.value; render(); };
}

/* ================================ 대시보드 ================================ */

function delta(cur, prev, tag = 'div') {
  const d = (cur || 0) - (prev || 0);
  const pct = prev ? Math.round((d / prev) * 1000) / 10 : null;
  const cls = d > 0 ? 'up' : d < 0 ? 'down' : 'flat';
  const sign = d > 0 ? '▲' : d < 0 ? '▼' : '–';
  return `<${tag} class="d ${cls}">${sign} ${num(Math.abs(d))}${pct === null ? '' : ` (${Math.abs(pct)}%)`}</${tag}>`;
}

function trendChart(trend) {
  const w = 640, h = 190, pad = 34;
  const max = Math.max(10, ...trend.flatMap((t) => [t.registered, t.new_patients]));
  const step = (w - pad * 2) / Math.max(1, trend.length - 1);
  const y = (v) => h - pad - (v / max) * (h - pad * 2);
  const line = (key, color) => {
    const pts = trend.map((t, i) => `${pad + i * step},${y(t[key])}`).join(' ');
    return `<polyline fill="none" stroke="${color}" stroke-width="2.5" points="${pts}" />` +
      trend.map((t, i) => `<circle cx="${pad + i * step}" cy="${y(t[key])}" r="3.5" fill="${color}" />`).join('');
  };
  return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto">
    <line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="#e3e8ee" />
    <line x1="${pad}" y1="${pad}" x2="${w - pad}" y2="${pad}" stroke="#f0f3f6" stroke-dasharray="3 3" />
    <text x="4" y="${pad + 4}" font-size="10" fill="#6b7889">${num(max)}</text>
    ${line('registered', '#17181c')}${line('new_patients', '#ff4d4f')}
    ${trend.map((t, i) => `<text x="${pad + i * step}" y="${h - 12}" font-size="10.5" fill="#8a9099" text-anchor="middle">${t.month.slice(2)}</text>`).join('')}
  </svg>
  <div style="font-size:12.5px;color:#8a9099;margin-top:6px;font-weight:600">
    <span style="color:#17181c">●</span> 접수 환자 수(방문 건수)&nbsp;&nbsp;<span style="color:#ff4d4f">●</span> 신환 수
  </div>`;
}

const PAGES = {
  async dashboard(view) {
    const d = await api('GET', `/api/dashboard?month=${S.month}`);
    S.pendingCount = d.pending.leave.length + d.pending.overtime.length;
    setTitle('대시보드', `${S.month} 기준 · 오늘 ${d.today}`);

    const c = d.current, p = d.previous;
    const a = d.myToday;
    const pct = (v, t) => (t ? Math.min(100, Math.round((v / t) * 100)) : 0);
    const visitRate = pct(c.visited, c.registered);
    const maxOt = Math.max(60, ...d.overtime.byUser.map((x) => x.minutes));

    const pendRow = (kind, r) => `
      <tr>
        <td><b>${esc(r.name)}</b></td>
        <td>${kind === 'leave' ? '연차' : '초과근무'}</td>
        <td>${kind === 'leave'
          ? `${LEAVE_TYPE[r.type]} · ${r.start_date}${r.end_date !== r.start_date ? ` ~ ${r.end_date}` : ''} (${r.days}일)`
          : `${r.work_date} · ${r.start_time}~${r.end_time} (${hm(r.minutes)})`}</td>
        <td>${esc(r.reason || '-')}</td>
        <td class="num">${d.canApprove ? `
          <button class="btn ok sm" data-dec="approved" data-kind="${kind}" data-id="${r.id}">승인</button>
          <button class="btn bad sm" data-dec="rejected" data-kind="${kind}" data-id="${r.id}">반려</button>`
      : '<span class="tag pending">승인 대기</span>'}</td>
      </tr>`;
    const pendingRows = [...d.pending.leave.map((r) => pendRow('leave', r)), ...d.pending.overtime.map((r) => pendRow('overtime', r))].join('');

    view.innerHTML = `
      ${monthToolbar()}

      <div class="card">
        <div class="head"><h3>이번 달 운영 현황</h3><div class="spacer"></div>
          <button class="btn yellow" id="goStats">지표 입력하기</button></div>
        <p class="sub-desc">${S.month} 기준입니다. 접수 환자 수는 방문 건수로 집계합니다.</p>
        <div class="subcards g3">
          <div class="subcard">
            <div class="t">신환 수</div>
            <div class="big"><b>${num(c.new_patients)}</b>명 ${delta(c.new_patients, p.new_patients, 'span')}</div>
            <div class="track"><i class="red" style="width:${pct(c.new_patients, Math.max(c.new_patients, p.new_patients))}%"></i></div>
            <div class="foot">지난달 <b>${num(p.new_patients)}명</b> · 처음 방문한 사람 수</div>
          </div>
          <div class="subcard">
            <div class="t">접수 환자 수</div>
            <div class="big"><b>${num(c.registered)}</b>건 ${delta(c.registered, p.registered, 'span')}</div>
            <div class="track"><i style="width:${pct(c.registered, Math.max(c.registered, p.registered))}%"></i></div>
            <div class="foot">지난달 <b>${num(p.registered)}건</b> · 방문 건수 기준</div>
          </div>
          <div class="subcard">
            <div class="t">실제 내원</div>
            <div class="big"><b>${num(c.visited)}</b>건 <span class="hi">${visitRate}%</span></div>
            <div class="track"><i class="yellow" style="width:${visitRate}%"></i></div>
            <div class="foot">노쇼 <b>${num(c.noshow)}건</b> · 취소 <b>${num(c.canceled)}건</b></div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="head"><h3>근태 현황</h3><div class="spacer"></div>
          <span style="color:#8a9099;font-size:13px">오늘 ${d.today}</span></div>
        <p class="sub-desc">직원은 개인 QR을 치과 스캔 기기에 보여 출퇴근을 기록합니다. 대표원장과 실장은 예외 상황을 수정합니다.</p>
        <div class="subcards g3">
          <div class="subcard">
            <div class="t">초과근무 합계</div>
            <div class="big"><b>${Math.floor(d.overtime.minutes / 60)}</b>시간 <b>${d.overtime.minutes % 60}</b>분</div>
            <div class="track"><i class="yellow" style="width:${pct(d.overtime.minutes, maxOt * Math.max(1, d.overtime.byUser.length))}%"></i></div>
            <div class="foot">승인 <b>${d.overtime.count}건</b> 기준</div>
          </div>
          <div class="subcard">
            <div class="t">지각 발생</div>
            <div class="big"><b class="${d.late.count ? 'hi' : ''}">${num(d.late.count)}</b>회 <span style="color:#8a9099;font-size:14px">누적 ${d.late.minutes}분</span></div>
            <div class="track"><i class="red" style="width:${pct(d.late.count, 10)}%"></i></div>
            <div class="foot">예외 처리한 건은 집계에서 빠집니다</div>
          </div>
          <div class="subcard">
            <div class="t">오늘 내 출퇴근</div>
            <div class="big">출근 <b>${a && a.actual_in ? a.actual_in : '–'}</b> <span style="color:#d9dce1">|</span> 퇴근 <b>${a && a.actual_out ? a.actual_out : '–'}</b></div>
            ${a && a.late_minutes > 0 && !a.excused ? `<div class="foot"><span class="hi">${a.late_minutes}분 지각</span>으로 기록되었습니다</div>` : '<div class="foot">QR 스캔 시 지각 여부가 자동 계산됩니다</div>'}
            <button class="btn-y" id="ciBtn">${canManageClinic() ? '출퇴근 예외 기록' : '내 출퇴근 QR 보기'}</button>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="head"><h3>승인 대기</h3><div class="spacer"></div>
          <span class="tag pending">연차 ${d.pending.leave.length}건 · 초과근무 ${d.pending.overtime.length}건</span></div>
        <p class="sub-desc">${d.canApprove ? '신청 내용을 확인하고 바로 승인하거나 반려할 수 있습니다.' : '승인권자 처리 대기 중인 신청입니다.'}</p>
        <div class="table-wrap"><table>
          <thead><tr><th>직원</th><th>구분</th><th>내용</th><th>사유</th><th class="num">처리</th></tr></thead>
          <tbody>${pendingRows || '<tr><td colspan="5" class="empty">승인 대기 중인 항목이 없습니다.</td></tr>'}</tbody>
        </table></div>
      </div>

      <div class="grid g4">
        ${tile('예약 취소', c.canceled, '건')}
        ${tile('노쇼', c.noshow, '건', `<div class="d ${c.noshow ? 'down' : 'flat'}">접수 대비 ${c.registered ? Math.round((c.noshow / c.registered) * 1000) / 10 : 0}%</div>`)}
        ${tile('재진', c.revisit, '건')}
        ${tile('신환 유입 합계', CHANNELS.reduce((s, [k]) => s + c[k], 0), '명', '<div class="d flat">유입 경로 입력 기준</div>')}
      </div>

      <div class="grid g2">
        <div class="card">
          <div class="head"><h3>최근 6개월 환자 수 추이</h3></div>
          <p class="sub-desc">접수 환자 수와 신환 수의 흐름입니다.</p>
          ${trendChart(d.trend)}
        </div>
        <div class="card">
          <div class="head"><h3>직원별 연차 잔여</h3></div>
          <p class="sub-desc">발생 연차 대비 남은 일수입니다.</p>
          ${d.leaves.map((l) => `<div class="bar-row">
            <span>${esc(l.name)}</span>
            <span class="track"><i style="width:${l.total ? Math.min(100, (l.remain / l.total) * 100) : 0}%"></i></span>
            <span>${l.remain} / ${l.total}일</span></div>`).join('') || '<div class="empty">데이터가 없습니다.</div>'}
          <div class="head" style="margin-top:24px"><h3>직원별 초과근무</h3></div>
          <p class="sub-desc">${S.month} 승인 기준입니다.</p>
          ${d.overtime.byUser.map((o) => `<div class="bar-row">
            <span>${esc(o.name)}</span>
            <span class="track"><i class="yellow" style="width:${Math.min(100, (o.minutes / maxOt) * 100)}%"></i></span>
            <span>${hm(o.minutes)}</span></div>`).join('') || '<div class="empty">데이터가 없습니다.</div>'}
        </div>
      </div>

      <div class="card">
        <div class="head"><h3>지각 발생 현황</h3><div class="spacer"></div><span style="color:#8a9099;font-size:13px">${S.month}</span></div>
        <div class="table-wrap"><table>
          <thead><tr><th>날짜</th><th>직원</th><th>예정 출근</th><th>실제 출근</th><th class="num">지각</th><th>사유</th></tr></thead>
          <tbody>${d.late.list.map((x) => `<tr>
            <td>${x.work_date}</td><td><b>${esc(x.name)}</b></td><td>${x.scheduled_in}</td><td>${x.actual_in || '-'}</td>
            <td class="num">${x.excused ? '<span class="tag canceled">예외</span>' : `<span class="hi">${x.late_minutes}분</span>`}</td>
            <td>${esc(x.late_reason || '-')}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">지각 기록이 없습니다.</td></tr>'}</tbody>
        </table></div>
      </div>`;

    bindMonth();
    bindDecide();
    const goStats = $('#goStats');
    goStats.onclick = () => { S.page = canViewClinic() ? 'stats-daily' : 'leave'; render(); };
    if (S.me.role === 'staff') goStats.textContent = '연차 신청하기';
    else if (S.me.role === 'director') goStats.textContent = '지표 보기';
    $('#ciBtn').onclick = openAttendanceAction;
  },

  /* ------------------------------ 직원 관리 ------------------------------ */
  async staff(view) {
    setTitle('직원', canManageClinic() ? '직원 정보와 근무시간을 관리합니다.' : '직원 정보를 조회합니다.');
    const isOwner = S.me.role === 'owner';
    const canManage = canManageClinic();
    const [rows, signupRequests] = await Promise.all([
      api('GET', '/api/staff?all=1'),
      canManage ? api('GET', '/api/signup-requests') : Promise.resolve([]),
    ]);
    const active = rows.filter((u) => u.status === 'active');
    const canEdit = (u) => isOwner || (S.me.role === 'manager' && u.role === 'staff');
    const canReset = (u) => isOwner || u.id === S.me.id || (S.me.role === 'manager' && u.role === 'staff');

    view.innerHTML = `
      ${canViewClinic() ? `<div class="grid g4">
        ${tile('재직 중', active.length, '명')}
        ${tile('휴직', rows.filter((u) => u.status === 'leave').length, '명')}
        ${tile('퇴사', rows.filter((u) => u.status === 'resigned').length, '명')}
        ${tile('평균 잔여 연차', active.length ? Math.round((active.reduce((a, u) => a + u.leave.remain, 0) / active.length) * 10) / 10 : 0, '일')}
      </div>` : ''}

      ${canManage ? `<div class="card signup-requests">
        <div class="head"><h3>직원 가입 신청</h3><span class="signup-count">${signupRequests.length}건 대기</span></div>
        <p class="sub-desc">입사일을 확인한 뒤 승인해 주세요. 승인된 직원에게 로그인과 출퇴근 QR이 제공됩니다.</p>
        ${signupRequests.length ? `<div class="table-wrap"><table>
          <thead><tr><th>이름</th><th>아이디</th><th>신청일</th><th class="num">처리</th></tr></thead>
          <tbody>${signupRequests.map((r) => `<tr>
            <td><b>${esc(r.name)}</b></td><td><code>${esc(r.username)}</code></td>
            <td>${esc(r.created_at)}</td>
            <td class="num"><button class="btn yellow sm" type="button" data-signup-approve="${r.id}">승인</button>
              <button class="btn ghost sm" type="button" data-signup-reject="${r.id}">거절</button></td>
          </tr>`).join('')}</tbody></table></div>` : '<p class="signup-empty">대기 중인 가입 신청이 없습니다.</p>'}
      </div>` : ''}

      <div class="card">
        <div class="head"><h3>직원 목록</h3><div class="spacer"></div>
          <span style="color:#8a9099;font-size:13px">재직 · 휴직 · 퇴사 전체 ${rows.length}명</span>
          ${canManage ? '<a class="btn ghost" href="/scanner" target="_blank" rel="noopener">출퇴근 스캔 화면</a><button class="btn bad" id="revokeScanners" type="button">모든 스캔 기기 연결 해제</button><button class="btn yellow" id="addBtn" style="width:auto">＋ 직원 등록</button>' : ''}</div>
        <p class="sub-desc">이름 · 직책 · 입사일 · 근무 상태와 기본 근무시간을 관리합니다. 등록하면 바로 로그인 계정이 만들어집니다.</p>
        <div class="table-wrap"><table>
        <thead><tr>
          <th>이름</th><th>아이디</th><th>권한</th><th>직책</th><th>입사일</th><th>근속</th><th>상태</th>
          <th>근무시간</th><th>근무요일</th><th class="num">연차(잔여/총)</th><th class="num">관리</th>
        </tr></thead>
        <tbody>${rows.map((u) => `<tr${u.status === 'resigned' ? ' style="opacity:.5"' : ''}>
          <td><b>${esc(u.name)}</b></td>
          <td><code>${esc(u.username)}</code></td>
          <td><span class="tag ${u.role}">${ROLE_NAME[u.role]}</span></td>
          <td>${esc(u.position || '-')}</td>
          <td>${u.hire_date}</td>
          <td>${tenure(u.hire_date)}</td>
          <td>${u.status === 'active' ? '재직' : `<span class="tag canceled">${WORK_STATUS[u.status]}</span>`}</td>
          <td>${u.work_start}~${u.work_end}</td>
          <td>${weekdayLabel(u.work_days)}</td>
          <td class="num">${u.leave.remain} / ${u.leave.total}일</td>
          <td class="num">
            ${u.status === 'active' && (canManage || u.id === S.me.id) ? `<button class="btn ghost sm" data-badge="${u.id}">출퇴근 QR</button>` : ''}
            ${canEdit(u) ? `<button class="btn ghost sm" data-edit="${u.id}">수정</button>` : ''}
            ${canReset(u) ? `<button class="btn ghost sm" data-pw="${u.id}">비밀번호</button>` : ''}
            ${canEdit(u) && u.status === 'active' && u.id !== S.me.id ? `<button class="btn ghost sm" data-quit="${u.id}" data-name="${esc(u.name)}">퇴사</button>` : ''}
          </td></tr>`).join('') || '<tr><td colspan="11" class="empty">등록된 직원이 없습니다. 오른쪽 위 ＋ 직원 등록 버튼을 눌러 추가하세요.</td></tr>'}</tbody>
      </table></div></div>
      <div class="card note">
        급여 정보는 1차 버전에 포함하지 않았습니다. 다만 <b>권한 구조는 미리 분리</b>되어 있어,
        직원 계정은 본인 데이터만 조회·신청할 수 있고 다른 직원의 근태는 보이지 않습니다.
        ${S.me.role === 'manager' ? '<br /><b>실장</b>은 직원 계정만 등록·수정할 수 있습니다. 역할 변경은 대표원장만 할 수 있습니다.' : ''}
      </div>`;

    if (canManage) $('#addBtn').onclick = () => staffForm(null);
    $$('[data-signup-approve]').forEach((button) => {
      button.onclick = () => {
        const request = signupRequests.find((r) => r.id === Number(button.dataset.signupApprove));
        if (!request) return;
        modal(`${request.name} 가입 승인`, `
          <p class="signup-approval-note">아이디 <b>${esc(request.username)}</b>의 실제 입사일을 확인한 뒤 승인해 주세요.</p>
          <label class="field"><span>입사일</span><input name="hire_date" type="date" value="${todayStr()}" required /></label>
          <label class="field"><span>직책 (선택)</span><input name="position" maxlength="50" placeholder="예: 치위생사" /></label>`,
        async (data, close) => {
          const created = await api('POST', `/api/signup-requests/${request.id}/approve`, data);
          close();
          toast(`${request.name} 직원의 가입을 승인했습니다.`);
          await render();
          if (created.id) showStaffBadge({ id: created.id, name: request.name });
        });
      };
    });
    $$('[data-signup-reject]').forEach((button) => {
      button.onclick = async () => {
        const request = signupRequests.find((r) => r.id === Number(button.dataset.signupReject));
        if (!request || !confirm(`${request.name}님의 가입 신청을 거절할까요? 거절하면 다시 신청할 수 있습니다.`)) return;
        button.disabled = true;
        try {
          await api('POST', `/api/signup-requests/${request.id}/reject`);
          toast('가입 신청을 거절했습니다.');
          await render();
        } catch (err) { toast(err.message, true); button.disabled = false; }
      };
    });
    if (canManage) $('#revokeScanners').onclick = async () => {
      if (!confirm('모든 갤럭시·PC 스캔 기기의 연결을 해제할까요? 각 기기를 대표원장 또는 실장 계정으로 다시 연결해야 합니다.')) return;
      try {
        await api('POST', '/api/scanner/revoke-all');
        toast('모든 스캔 기기의 연결을 해제했습니다.');
      } catch (err) { toast(err.message, true); }
    };
    $$('[data-badge]').forEach((b) => {
      b.onclick = () => showStaffBadge(rows.find((u) => u.id === Number(b.dataset.badge)));
    });
    $$('[data-quit]').forEach((b) => {
      b.onclick = () => modal(`${b.dataset.name} 퇴사 처리`, `
        <div class="note" style="margin-bottom:14px">
          퇴사 처리하면 <b>로그인이 차단</b>되고 목록에서 흐리게 표시됩니다.
          기존 근태·연차 기록은 그대로 남습니다.
        </div>
        <label class="field"><span>퇴사일 (입사일은 그대로 유지됩니다)</span><input name="_memo" value="${todayStr()}" readonly /></label>`,
      async (_, close) => {
        await api('PUT', `/api/staff/${b.dataset.quit}`, { status: 'resigned' });
        close(); toast('퇴사 처리했습니다.'); render();
      });
    });
    $$('[data-edit]').forEach((b) => { b.onclick = () => staffForm(rows.find((r) => r.id === Number(b.dataset.edit))); });
    $$('[data-pw]').forEach((b) => {
      b.onclick = () => modal('비밀번호 변경',
        '<label class="field"><span>새 비밀번호 (4자 이상)</span><input name="password" type="password" required minlength="4" /></label>',
        async (data, close) => { await api('POST', `/api/staff/${b.dataset.pw}/password`, data); close(); toast('비밀번호를 변경했습니다.'); });
    });
  },

  /* -------------------------------- 연차 -------------------------------- */
  async leave(view) {
    setTitle('연차', '발생 · 사용 · 잔여 연차와 신청/승인 내역입니다. 반차는 0.5일, 시간차는 시간 단위로 차감됩니다.');
    const [rows, staff] = await Promise.all([
      api('GET', `/api/leave?month=${S.month}`),
      api('GET', '/api/staff'),
    ]);
    const my = staff.find((s) => s.id === S.me.id);
    view.innerHTML = `
      ${monthToolbar('<button class="btn" id="newBtn">연차 신청</button>')}
      ${my ? `<div class="grid g4">
        ${tile(`${esc(my.name)} 발생 연차`, my.leave.total, '일')}
        ${tile('사용 연차', my.leave.used, '일')}
        ${tile('잔여 연차', my.leave.remain, '일', '<div class="d up">사용 가능</div>')}
        ${tile('승인 대기', my.leave.pending, '일', my.leave.pending ? '<div class="d down">처리 대기 중</div>' : '')}
      </div>` : ''}
      <div class="card">
        <div class="head"><h3>신청 내역</h3><div class="spacer"></div><span style="color:#8a9099;font-size:13px">${S.month}</span></div>
        <p class="sub-desc">반차는 0.5일, 시간차는 <code>사용 시간 ÷ 1일 근무시간</code>으로 차감됩니다.</p>
        <div class="table-wrap"><table>
          <thead><tr><th>직원</th><th>구분</th><th>기간</th><th class="num">차감</th><th>사유</th><th>상태</th><th>처리자</th><th class="num">처리</th></tr></thead>
          <tbody>${rows.map((r) => `<tr>
            <td>${esc(r.name)}</td>
            <td>${LEAVE_TYPE[r.type]}${r.type === 'hourly' ? ` ${r.hours}h` : ''}</td>
            <td>${r.start_date}${r.end_date !== r.start_date ? ` ~ ${r.end_date}` : ''}</td>
            <td class="num">${r.days}일</td>
            <td>${esc(r.reason || '-')}</td>
            <td><span class="tag ${r.status}">${STATUS_NAME[r.status]}</span></td>
            <td>${esc(r.decider || '-')}</td>
            <td class="num">${actionButtons('leave', r)}</td>
          </tr>`).join('') || '<tr><td colspan="8" class="empty">내역이 없습니다.</td></tr>'}</tbody>
        </table></div>
      </div>`;
    bindMonth();
    bindDecide();
    $('#newBtn').onclick = () => {
      const canPick = canManageClinic();
      modal('연차 신청', `
        ${canPick ? `<label class="field"><span>직원</span><select name="user_id">${staff.map((s) => `<option value="${s.id}" ${s.id === S.me.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>` : ''}
        <label class="field"><span>구분</span><select name="type" id="lvType">
          <option value="annual">연차 (종일)</option><option value="half_am">오전 반차</option>
          <option value="half_pm">오후 반차</option><option value="hourly">시간차</option></select></label>
        <div class="row">
          <label class="field"><span>시작일</span><input name="start_date" type="date" value="${todayStr()}" required /></label>
          <label class="field" id="endWrap"><span>종료일</span><input name="end_date" type="date" value="${todayStr()}" /></label>
          <label class="field" id="hourWrap" style="display:none"><span>사용 시간</span><input name="hours" type="number" min="1" max="8" step="1" value="2" /></label>
        </div>
        <label class="field"><span>사유</span><input name="reason" placeholder="예: 개인 일정" /></label>`,
        async (data, close) => { const r = await api('POST', '/api/leave', data); close(); toast(`신청 완료 (${r.days}일 차감 예정)`); render(); });
      const t = $('#lvType');
      t.onchange = () => {
        $('#endWrap').style.display = t.value === 'annual' ? '' : 'none';
        $('#hourWrap').style.display = t.value === 'hourly' ? '' : 'none';
      };
    };
  },

  /* ------------------------------ 초과근무 ------------------------------ */
  async overtime(view) {
    setTitle('초과근무', '날짜 · 시작/종료 시간 · 사유를 신청하면 승인 후 월별 합계에 반영됩니다.');
    const [rows, staff] = await Promise.all([
      api('GET', `/api/overtime?month=${S.month}`),
      api('GET', '/api/staff'),
    ]);
    const approved = rows.filter((r) => r.status === 'approved');
    const byUser = {};
    approved.forEach((r) => { byUser[r.name] = (byUser[r.name] || 0) + r.minutes; });

    view.innerHTML = `
      ${monthToolbar('<button class="btn" id="newBtn">초과근무 신청</button>')}
      <div class="grid g3">
        ${tile('승인 합계', `${Math.floor(approved.reduce((a, r) => a + r.minutes, 0) / 60)}`, `시간 ${approved.reduce((a, r) => a + r.minutes, 0) % 60}분`)}
        ${tile('승인 건수', approved.length, '건')}
        ${tile('대기 건수', rows.filter((r) => r.status === 'pending').length, '건')}
      </div>
      <div class="card">
        <div class="head"><h3>직원별 월 합계</h3><div class="spacer"></div><span style="color:#8a9099;font-size:13px">승인 기준</span></div>
        <p class="sub-desc">${S.month} 승인된 초과근무만 집계합니다.</p>
        ${Object.entries(byUser).map(([n, m]) => `<div class="bar-row"><span>${esc(n)}</span>
          <span class="track"><i class="yellow" style="width:${Math.min(100, (m / Math.max(60, ...Object.values(byUser))) * 100)}%"></i></span>
          <span>${hm(m)}</span></div>`).join('') || '<div class="empty">승인된 초과근무가 없습니다.</div>'}
      </div>
      <div class="card">
        <div class="head"><h3>신청 내역</h3></div>
        <div class="table-wrap"><table>
          <thead><tr><th>직원</th><th>날짜</th><th>시간</th><th class="num">합계</th><th>사유</th><th>상태</th><th>처리자</th><th class="num">처리</th></tr></thead>
          <tbody>${rows.map((r) => `<tr>
            <td>${esc(r.name)}</td><td>${r.work_date}</td><td>${r.start_time} ~ ${r.end_time}</td>
            <td class="num">${hm(r.minutes)}</td><td>${esc(r.reason || '-')}</td>
            <td><span class="tag ${r.status}">${STATUS_NAME[r.status]}</span></td>
            <td>${esc(r.decider || '-')}</td>
            <td class="num">${actionButtons('overtime', r)}</td>
          </tr>`).join('') || '<tr><td colspan="8" class="empty">내역이 없습니다.</td></tr>'}</tbody>
        </table></div>
      </div>`;
    bindMonth();
    bindDecide();
    $('#newBtn').onclick = () => modal('초과근무 신청', `
      ${canManageClinic() ? `<label class="field"><span>직원</span><select name="user_id">${staff.map((s) => `<option value="${s.id}" ${s.id === S.me.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>` : ''}
      <label class="field"><span>날짜</span><input name="work_date" type="date" value="${todayStr()}" required /></label>
      <div class="row">
        <label class="field"><span>시작</span><input name="start_time" type="time" value="18:00" required /></label>
        <label class="field"><span>종료</span><input name="end_time" type="time" value="20:00" required /></label>
      </div>
      <label class="field"><span>사유</span><input name="reason" placeholder="예: 임플란트 수술 보조" /></label>`,
      async (data, close) => { const r = await api('POST', '/api/overtime', data); close(); toast(`신청 완료 (${hm(r.minutes)})`); render(); });
  },

  /* --------------------------- 지각 · 출퇴근 --------------------------- */
  async attendance(view) {
    setTitle('지각 · 출퇴근', '개인 QR을 스캔해 기록합니다. 대표원장과 실장의 수정 내용은 변경 이력에 남습니다.');
    const [rows, staff, settings] = await Promise.all([
      api('GET', `/api/attendance?month=${S.month}`),
      api('GET', '/api/staff'),
      canViewClinic() ? api('GET', '/api/settings') : Promise.resolve({}),
    ]);
    const isManager = canManageClinic();
    view.innerHTML = `
      ${monthToolbar(isManager ? '<button class="btn" id="editBtn">근태 기록 입력 · 수정</button>' : '')}
      <div class="grid g3">
        ${tile('기록 건수', rows.length, '일')}
        ${tile('지각 건수', rows.filter((r) => r.late_minutes > 0 && !r.excused).length, '회')}
        ${tile('지각 누적', rows.filter((r) => !r.excused).reduce((a, r) => a + r.late_minutes, 0), '분')}
      </div>
      <div class="card">
        <div class="head"><h3>근태 기록</h3><div class="spacer"></div>
          <span style="color:#8a9099;font-size:13px">${S.month}${settings.late_grace_minutes ? ` · 유예 ${settings.late_grace_minutes}분 적용` : ''}</span></div>
        <p class="sub-desc">대표원장 또는 실장이 수정하면 누가 무엇을 바꿨는지 변경 이력에 남습니다.</p>
        <div class="table-wrap"><table>
          <thead><tr><th>날짜</th><th>직원</th><th>예정 출근</th><th>실제 출근</th><th>퇴근</th><th class="num">지각</th><th>사유</th><th>수정자</th>${isManager ? '<th class="num">관리</th>' : ''}</tr></thead>
          <tbody>${rows.map((a) => `<tr>
            <td>${a.work_date}</td><td>${esc(a.name)}</td><td>${a.scheduled_in}</td>
            <td>${a.actual_in || '-'}</td><td>${a.actual_out || '-'}</td>
            <td class="num">${a.excused ? '<span class="tag canceled">예외</span>' : a.late_minutes > 0 ? `<b style="color:#c53030">${a.late_minutes}분</b>` : '-'}</td>
            <td>${esc(a.late_reason || a.note || '-')}</td>
            <td>${esc(a.editor || '-')}</td>
            ${isManager ? `<td class="num"><button class="btn ghost sm" data-att='${esc(JSON.stringify({ user_id: a.user_id, work_date: a.work_date, scheduled_in: a.scheduled_in, actual_in: a.actual_in, actual_out: a.actual_out, late_reason: a.late_reason, excused: a.excused, note: a.note }))}'>수정</button></td>` : ''}
          </tr>`).join('') || `<tr><td colspan="${isManager ? 9 : 8}" class="empty">기록이 없습니다.</td></tr>`}</tbody>
        </table></div>
      </div>`;
    bindMonth();
    if (isManager) {
      $('#editBtn').onclick = () => attendanceForm(staff, null);
      $$('[data-att]').forEach((b) => { b.onclick = () => attendanceForm(staff, JSON.parse(b.dataset.att)); });
    }
  },

  /* ---------------------------- 일별 지표 입력 ---------------------------- */
  async 'stats-daily'(view) {
    const canEdit = canManageClinic();
    setTitle('일별 지표', '환자 이름·진료기록 없이 숫자만 관리합니다. 접수 환자 수는 방문 건수 기준입니다.');
    const d = await api('GET', `/api/stats?month=${S.month}`);
    const t = d.total;
    view.innerHTML = `
      ${monthToolbar(canEdit ? '<button class="btn ghost" id="csvBtn">CSV 업로드</button><button class="btn" id="addBtn">일별 입력</button>' : '')}
      <div class="grid g4">
        ${tile('신환 수', t.new_patients, '명')}
        ${tile('접수 (방문 건수)', t.registered, '건')}
        ${tile('실제 내원', t.visited, '건', `<div class="d flat">내원율 ${t.registered ? Math.round((t.visited / t.registered) * 100) : 0}%</div>`)}
        ${tile('취소 / 노쇼', `${num(t.canceled)} / ${num(t.noshow)}`, '건')}
      </div>
      <div class="card">
        <div class="head"><h3>일별 기록</h3><div class="spacer"></div><span style="color:#8a9099;font-size:13px">${S.month}</span></div>
        <div class="table-wrap"><table>
          <thead><tr><th>날짜</th><th class="num">신환</th><th class="num">접수</th><th class="num">내원</th><th class="num">취소</th><th class="num">노쇼</th><th class="num">재진</th>
          ${CHANNELS.map(([, n]) => `<th class="num">${n}</th>`).join('')}<th>메모</th><th>입력자</th>${canEdit ? '<th class="num">관리</th>' : ''}</tr></thead>
          <tbody>${d.rows.map((r) => `<tr>
            <td>${r.stat_date}</td>
            <td class="num">${num(r.new_patients)}</td><td class="num">${num(r.registered)}</td><td class="num">${num(r.visited)}</td>
            <td class="num">${num(r.canceled)}</td><td class="num">${num(r.noshow)}</td><td class="num">${num(r.revisit)}</td>
            ${CHANNELS.map(([k]) => `<td class="num">${num(r[k])}</td>`).join('')}
            <td>${esc(r.memo || '-')}</td><td>${esc(r.editor || '-')}</td>
            ${canEdit ? `<td class="num"><button class="btn ghost sm" data-stat='${esc(JSON.stringify(r))}'>수정</button></td>` : ''}
          </tr>`).join('') || `<tr><td colspan="${9 + CHANNELS.length + (canEdit ? 1 : 0)}" class="empty">입력된 기록이 없습니다.</td></tr>`}</tbody>
        </table></div>
      </div>
      <div class="card note">
        <b>용어 정의</b> · 신환 수 = 해당 치과를 처음 방문한 사람 수 ·
        접수 환자 수 = 접수가 등록된 <b>방문 건수</b>(한 사람이 3번 오면 3건) ·
        실제 내원 수 = 실제 진료를 받은 방문 건수
      </div>`;
    bindMonth();
    if (!canEdit) return;
    $('#addBtn').onclick = () => statForm(null);
    $$('[data-stat]').forEach((b) => { b.onclick = () => statForm(JSON.parse(b.dataset.stat)); });
    $('#csvBtn').onclick = () => modal('CSV 업로드', `
      <div class="note" style="margin-bottom:12px">
        열 순서: <code>날짜,신환,접수,내원,취소,노쇼,재진,네이버,소개,간판,광고,기타,메모</code><br />
        날짜는 <code>YYYY-MM-DD</code>. 첫 줄 머리글은 자동으로 건너뜁니다. 같은 날짜는 덮어씁니다.
      </div>
      <label class="field"><span>CSV 파일</span><input type="file" id="csvFile" accept=".csv,text/csv" /></label>
      <label class="field"><span>또는 붙여넣기</span><textarea name="csv" id="csvText" style="min-height:150px" placeholder="2026-08-01,4,52,48,3,1,44,2,1,1,0,0,월요일"></textarea></label>`,
      async (data, close) => {
        const r = await api('POST', '/api/stats/import', { csv: data.csv });
        close();
        toast(`${r.inserted}건 반영${r.skipped.length ? ` · ${r.skipped.length}건 제외` : ''}`, !!r.skipped.length);
        render();
      });
    $('#csvFile').onchange = (e) => {
      const f = e.target.files[0];
      if (!f) return;
      const rd = new FileReader();
      rd.onload = () => { $('#csvText').value = rd.result; };
      rd.readAsText(f, 'utf-8');
    };
  },

  /* ----------------------------- 월별 현황 ----------------------------- */
  async 'stats-monthly'(view) {
    setTitle('월별 현황', '최근 12개월 운영지표를 한 표로 비교합니다.');
    const { rows } = await api('GET', `/api/stats/monthly?month=${S.month}&months=12`);
    const max = Math.max(10, ...rows.map((r) => r.registered));
    view.innerHTML = `
      ${monthToolbar()}
      <div class="card">
        <div class="head"><h3>접수 환자 수(방문 건수) 추이</h3></div>
        <p class="sub-desc">최근 12개월 흐름입니다.</p>
        ${rows.map((r) => `<div class="bar-row"><span>${r.month}</span>
          <span class="track"><i style="width:${(r.registered / max) * 100}%"></i></span>
          <span style="text-align:right">${num(r.registered)}건</span></div>`).join('')}
      </div>
      <div class="card">
        <div class="head"><h3>월별 상세</h3></div>
        <p class="sub-desc">내원율 = 실제 내원 ÷ 접수 건수.</p>
        <div class="table-wrap"><table>
          <thead><tr><th>월</th><th class="num">신환</th><th class="num">접수</th><th class="num">내원</th><th class="num">취소</th><th class="num">노쇼</th><th class="num">재진</th><th class="num">내원율</th><th class="num">노쇼율</th></tr></thead>
          <tbody>${rows.slice().reverse().map((r) => `<tr>
            <td>${r.month}</td>
            <td class="num">${num(r.new_patients)}</td><td class="num">${num(r.registered)}</td><td class="num">${num(r.visited)}</td>
            <td class="num">${num(r.canceled)}</td><td class="num">${num(r.noshow)}</td><td class="num">${num(r.revisit)}</td>
            <td class="num">${r.registered ? Math.round((r.visited / r.registered) * 100) : 0}%</td>
            <td class="num">${r.registered ? Math.round((r.noshow / r.registered) * 1000) / 10 : 0}%</td>
          </tr>`).join('')}</tbody>
        </table></div>
      </div>`;
    bindMonth();
  },

  /* ---------------------------- 유입 경로 ---------------------------- */
  async 'stats-channel'(view) {
    setTitle('유입 경로 분석', '신환이 어떤 경로로 들어왔는지 월별로 비교합니다.');
    const [{ rows }, cur] = await Promise.all([
      api('GET', `/api/stats/monthly?month=${S.month}&months=6`),
      api('GET', `/api/stats?month=${S.month}`),
    ]);
    const t = cur.total;
    const total = CHANNELS.reduce((a, [k]) => a + t[k], 0);
    view.innerHTML = `
      ${monthToolbar()}
      <div class="grid g2">
        <div class="card">
          <div class="head"><h3>${S.month} 유입 경로</h3><div class="spacer"></div><span class="tag pending">합계 ${num(total)}명</span></div>
          ${CHANNELS.map(([k, n]) => `<div class="bar-row"><span>${n}</span>
            <span class="track"><i style="width:${total ? (t[k] / total) * 100 : 0}%"></i></span>
            <span style="text-align:right">${num(t[k])}명 (${total ? Math.round((t[k] / total) * 100) : 0}%)</span></div>`).join('')}
          ${total ? '' : '<div class="empty">입력된 유입 경로 데이터가 없습니다.</div>'}
        </div>
        <div class="card">
          <div class="head"><h3>최근 6개월 경로별 추이</h3></div>
          <div class="table-wrap"><table>
            <thead><tr><th>월</th>${CHANNELS.map(([, n]) => `<th class="num">${n}</th>`).join('')}<th class="num">합계</th></tr></thead>
            <tbody>${rows.slice().reverse().map((r) => `<tr><td>${r.month}</td>
              ${CHANNELS.map(([k]) => `<td class="num">${num(r[k])}</td>`).join('')}
              <td class="num"><b>${num(CHANNELS.reduce((a, [k]) => a + r[k], 0))}</b></td></tr>`).join('')}</tbody>
          </table></div>
        </div>
      </div>`;
    bindMonth();
  },

  /* -------------------------------- 설정 -------------------------------- */
  async settings(view) {
    setTitle('설정', '기본 근무시간, 연차 규칙, 승인 권한을 지정합니다. 변경 내용은 이력에 기록됩니다.');
    const s = await api('GET', '/api/settings');
    const isOwner = S.me.role === 'owner';
    view.innerHTML = `
      <form class="card" id="setForm">
        <div class="head"><h3>기본 근무 · 연차 규칙</h3></div>
        <p class="sub-desc">여기서 정한 값이 신규 직원의 기본값과 지각·연차 계산 기준이 됩니다.</p>
        <div class="row">
          <label class="field"><span>치과 이름</span><input name="clinic_name" value="${esc(s.clinic_name)}" /></label>
          <label class="field"><span>기본 출근시간</span><input name="work_start" type="time" value="${s.work_start}" /></label>
          <label class="field"><span>기본 퇴근시간</span><input name="work_end" type="time" value="${s.work_end}" /></label>
        </div>
        <div class="row">
          <label class="field"><span>기본 근무요일</span><input name="work_days" value="${esc(s.work_days)}" placeholder="1,2,3,4,5 (1=월 … 7=일)" /></label>
          <label class="field"><span>지각 유예 (분)</span><input name="late_grace_minutes" type="number" min="0" max="60" value="${s.late_grace_minutes}" /></label>
          <label class="field"><span>기본 발생 연차 (일)</span><input name="annual_default" type="number" min="0" max="30" step="0.5" value="${s.annual_default}" /></label>
        </div>
        <div class="row">
          <label class="field"><span>1일 근무시간 (시간차 환산 기준)</span><input name="annual_hours_per_day" type="number" min="1" max="12" value="${s.annual_hours_per_day}" /></label>
          <label class="field"><span>승인 권한</span><select name="approver_role">
            <option value="owner" ${s.approver_role === 'owner' ? 'selected' : ''}>대표원장만 승인</option>
            <option value="owner_manager" ${s.approver_role === 'owner_manager' ? 'selected' : ''}>대표원장 + 실장 승인</option>
          </select></label>
          <div class="fixed" style="align-self:flex-end"><button class="btn" ${isOwner ? '' : 'disabled'}>저장</button></div>
        </div>
        ${isOwner ? '' : '<div class="note">설정 변경은 대표원장 권한에서만 가능합니다.</div>'}
      </form>
      <div class="card">
        <div class="head"><h3>사용자 권한</h3></div>
        <p class="sub-desc">급여 기능을 나중에 붙여도 직원 정보가 서로 노출되지 않도록 분리해 두었습니다.</p>
        <div class="table-wrap"><table>
          <thead><tr><th>역할</th><th>권한 범위</th></tr></thead>
          <tbody>
            <tr><td><span class="tag owner">대표원장</span></td><td>전체 조회, 승인, 직원·설정·출퇴근 수정</td></tr>
            <tr><td><span class="tag director">원장</span></td><td>치과 전체 현황 조회, 본인 신청·QR 사용 (수정·승인 권한 없음)</td></tr>
            <tr><td><span class="tag manager">실장</span></td><td>직원 계정 관리, 출퇴근·환자 지표 수정, 설정된 범위에서 승인</td></tr>
            <tr><td><span class="tag staff">직원</span></td><td>본인 근태 조회, 개인 QR 출퇴근 기록, 연차·초과근무 신청</td></tr>
          </tbody>
        </table></div>
      </div>`;
    $('#setForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        const r = await api('PUT', '/api/settings', Object.fromEntries(new FormData(e.target)));
        S.settings = await api('GET', '/api/settings');
        toast(r.changed.length ? `${r.changed.length}개 항목을 변경했습니다.` : '변경된 항목이 없습니다.');
        render();
      } catch (err) { toast(err.message, true); }
    };
  },

  async audit(view) {
    setTitle('변경 이력', '근태 수정, 승인, 설정 변경 등 모든 기록이 남습니다.');
    const rows = await api('GET', '/api/audit?limit=200');
    view.innerHTML = `<div class="card">
      <div class="head"><h3>변경 이력</h3><div class="spacer"></div><span style="color:#8a9099;font-size:13px">최근 200건</span></div>
      <div class="table-wrap"><table>
      <thead><tr><th>시각</th><th>작업자</th><th>동작</th><th>대상</th><th>내용</th></tr></thead>
      <tbody>${rows.map((r) => `<tr>
        <td>${r.created_at}</td><td>${esc(r.actor_name)}</td><td><code>${esc(r.action)}</code></td>
        <td>${esc(r.target_type)}${r.target_id ? ` #${esc(r.target_id)}` : ''}</td><td>${esc(r.detail || '-')}</td>
      </tr>`).join('') || '<tr><td colspan="5" class="empty">기록이 없습니다.</td></tr>'}</tbody>
    </table></div></div>`;
  },
};

/* ============================ 보조 렌더/폼 ============================ */

function weekdayLabel(days) {
  const names = { 1: '월', 2: '화', 3: '수', 4: '목', 5: '금', 6: '토', 7: '일' };
  return String(days).split(',').map((d) => names[d.trim()] || d).join('');
}

function actionButtons(kind, r) {
  const out = [];
  if (r.status === 'pending' && S.canApprove) {
    out.push(`<button class="btn ok sm" data-dec="approved" data-kind="${kind}" data-id="${r.id}">승인</button>`);
    out.push(`<button class="btn bad sm" data-dec="rejected" data-kind="${kind}" data-id="${r.id}">반려</button>`);
  }
  if (r.status === 'pending' && r.user_id === S.me.id) {
    out.push(`<button class="btn ghost sm" data-cancel="${kind}:${r.id}">취소</button>`);
  }
  return out.join(' ') || '-';
}

function bindDecide() {
  $$('[data-dec]').forEach((b) => {
    b.onclick = async () => {
      try {
        await api('POST', `/api/${b.dataset.kind}/${b.dataset.id}/decide`, { status: b.dataset.dec });
        toast(b.dataset.dec === 'approved' ? '승인했습니다.' : '반려했습니다.');
        render();
      } catch (e) { toast(e.message, true); }
    };
  });
  $$('[data-cancel]').forEach((b) => {
    b.onclick = async () => {
      const [kind, id] = b.dataset.cancel.split(':');
      try { await api('POST', `/api/${kind}/${id}/cancel`); toast('신청을 취소했습니다.'); render(); }
      catch (e) { toast(e.message, true); }
    };
  });
}

/** 입사일 기준 근속 기간 */
function tenure(hireDate) {
  const s = new Date(hireDate + 'T00:00:00'), n = new Date();
  if (isNaN(s)) return '-';
  let m = (n.getFullYear() - s.getFullYear()) * 12 + (n.getMonth() - s.getMonth());
  if (n.getDate() < s.getDate()) m--;
  if (m < 0) return '입사 예정';
  const y = Math.floor(m / 12);
  return y ? `${y}년 ${m % 12}개월` : `${m}개월`;
}

const WEEKDAYS = [[1, '월'], [2, '화'], [3, '수'], [4, '목'], [5, '금'], [6, '토'], [7, '일']];

function staffForm(u) {
  const isOwner = S.me.role === 'owner';
  const days = String(u ? u.work_days : S.settings.work_days || '1,2,3,4,5').split(',').map((s) => s.trim());
  const roles = isOwner ? ['owner', 'director', 'manager', 'staff'] : ['staff'];

  modal(u ? `${u.name} 정보 수정` : '직원 등록', `
    ${u ? '' : `
    <div class="row">
      <label class="field"><span>로그인 아이디 (영문·숫자 3~20자)</span><input name="username" required placeholder="예: hong" pattern="[a-zA-Z0-9_]{3,20}" /></label>
      <label class="field"><span>초기 비밀번호</span><input name="password" value="1234" required minlength="4" /></label>
    </div>
    <div class="note" style="margin:-4px 0 16px">
      등록하면 <b>바로 로그인할 수 있는 계정</b>이 만들어집니다. 첫 로그인 후 본인이 비밀번호를 바꾸도록 안내해 주세요.
    </div>`}
    <div class="row">
      <label class="field"><span>이름</span><input name="name" value="${u ? esc(u.name) : ''}" required placeholder="예: 홍길동" /></label>
      <label class="field"><span>직책</span><input name="position" value="${u ? esc(u.position) : ''}" placeholder="치과위생사 / 간호조무사 / 데스크" list="posList" />
        <datalist id="posList">
          <option value="대표원장"></option><option value="원장"></option><option value="실장"></option>
          <option value="치과위생사"></option><option value="간호조무사"></option><option value="데스크"></option><option value="치과기공사"></option>
        </datalist>
      </label>
    </div>
    <div class="row">
      <label class="field"><span>권한${isOwner ? '' : ' (실장은 직원만 등록·수정)'}</span><select name="role">
        ${roles.map((r) => `<option value="${r}" ${(u ? u.role === r : r === 'staff') ? 'selected' : ''}>${ROLE_NAME[r]}</option>`).join('')}
      </select></label>
      <label class="field"><span>입사일</span><input name="hire_date" type="date" value="${u ? u.hire_date : todayStr()}" required /></label>
      <label class="field"><span>근무 상태</span><select name="status">
        ${Object.entries(WORK_STATUS).map(([k, v]) => `<option value="${k}" ${(u ? u.status === k : k === 'active') ? 'selected' : ''}>${v}</option>`).join('')}
      </select></label>
    </div>
    <label class="field"><span>근무요일</span>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        ${WEEKDAYS.map(([n, label]) => `
          <label style="flex:0 0 auto;display:flex;align-items:center;gap:5px;border:1px solid var(--line-strong);border-radius:9px;padding:7px 11px;cursor:pointer;font-weight:600">
            <input type="checkbox" name="wd" value="${n}" style="width:15px" ${days.includes(String(n)) ? 'checked' : ''} />${label}
          </label>`).join('')}
      </div>
    </label>
    <div class="row">
      <label class="field"><span>출근시간</span><input name="work_start" type="time" value="${u ? u.work_start : S.settings.work_start}" required /></label>
      <label class="field"><span>퇴근시간</span><input name="work_end" type="time" value="${u ? u.work_end : S.settings.work_end}" required /></label>
      <label class="field"><span>발생 연차 (일)</span><input name="annual_total" type="number" step="0.5" min="0" max="30" value="${u ? u.annual_total : S.settings.annual_default}" required /></label>
    </div>`,
    async (data, close) => {
      const wd = $$('input[name="wd"]:checked').map((i) => i.value);
      if (!wd.length) throw new Error('근무요일을 하나 이상 선택하세요.');
      data.work_days = wd.join(',');
      delete data.wd;
      if (!isOwner) delete data.role;
      let created = null;
      if (u) await api('PUT', `/api/staff/${u.id}`, data);
      else created = await api('POST', '/api/staff', data);
      close();
      toast(u ? '직원 정보를 수정했습니다.' : `${data.name} 직원을 등록했습니다.`);
      await render();
      if (created) showStaffBadge({ id: created.id, name: data.name });
    });
}

async function showStaffBadge(u) {
  if (!u) return;
  let badge;
  try { badge = await api('GET', `/api/staff/${u.id}/badge`); }
  catch (err) { toast(err.message, true); return; }

  const close = modal(`${u.name} 출퇴근 QR`, `
    <div class="badge-panel">
      <img id="badgeImage" alt="${esc(u.name)} 출퇴근 QR 코드" />
      <p><b>${esc(u.name)}</b> 직원의 출퇴근 전용 QR입니다.</p>
      <p class="badge-issued" id="badgeIssued"></p>
    </div>
    <div class="note badge-note">QR을 출력하거나 직원 휴대폰에 저장해 사용하세요. 다른 사람이 이 QR을 촬영하면 대신 출퇴근을 찍을 수 있으므로 공유하지 마세요.</div>
    <div class="badge-actions">
      <button type="button" class="btn ghost" id="badgeDownload">이미지 저장</button>
      <button type="button" class="btn ghost" id="badgePrint">인쇄</button>
      <button type="button" class="btn bad" id="badgeRotate">QR 새로 발급</button>
      <button type="button" class="btn ghost" id="badgeClose">닫기</button>
    </div>`, () => {});
  $('.modal-actions').style.display = 'none';
  $('#badgeClose').onclick = close;

  const image = $('#badgeImage');
  const issued = $('#badgeIssued');
  const setBadge = (next) => {
    badge = next;
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(next.svg)}`;
    issued.textContent = `발급: ${next.issued_at || '오늘'}`;
  };
  setBadge(badge);

  $('#badgeDownload').onclick = () => {
    const link = document.createElement('a');
    link.href = image.src;
    link.download = `출퇴근-QR-${u.id}.svg`;
    document.body.append(link);
    link.click();
    link.remove();
  };
  $('#badgePrint').onclick = () => {
    const popup = window.open('', '_blank');
    if (!popup) return toast('팝업 차단을 해제한 뒤 다시 인쇄해 주세요.', true);
    popup.document.title = `${u.name} 출퇴근 QR`;
    const style = popup.document.createElement('style');
    style.textContent = 'body{font-family:sans-serif;text-align:center;padding:36px}img{width:270px;height:270px;display:block;margin:28px auto}p{font-size:20px;font-weight:700}small{color:#555}';
    const title = popup.document.createElement('p');
    title.textContent = `${u.name} 출퇴근 QR`;
    const qr = popup.document.createElement('img');
    qr.alt = '출퇴근 QR';
    const note = popup.document.createElement('small');
    note.textContent = '개인 QR입니다. 다른 사람과 공유하지 마세요.';
    popup.document.head.append(style);
    popup.document.body.append(title, qr, note);
    qr.onload = () => popup.print();
    qr.src = image.src;
  };
  $('#badgeRotate').onclick = async () => {
    if (!confirm('QR을 새로 발급하면 기존에 인쇄하거나 저장한 QR은 바로 사용할 수 없습니다. 계속할까요?')) return;
    try {
      const next = await api('POST', `/api/staff/${u.id}/badge/rotate`);
      setBadge(next);
      toast('새 QR을 발급했습니다. 이전 QR은 사용할 수 없습니다.');
    } catch (err) { toast(err.message, true); }
  };
  return close;
}

function attendanceForm(staff, a) {
  modal(a ? '근태 기록 수정' : '근태 기록 입력', `
    <div class="row">
      <label class="field"><span>직원</span><select name="user_id">
        ${staff.map((s) => `<option value="${s.id}" ${a && a.user_id === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
      </select></label>
      <label class="field"><span>날짜</span><input name="work_date" type="date" value="${a ? a.work_date : todayStr()}" required /></label>
    </div>
    <div class="row">
      <label class="field"><span>예정 출근</span><input name="scheduled_in" type="time" value="${a ? a.scheduled_in : ''}" /></label>
      <label class="field"><span>실제 출근</span><input name="actual_in" type="time" value="${a && a.actual_in ? a.actual_in : ''}" /></label>
      <label class="field"><span>퇴근</span><input name="actual_out" type="time" value="${a && a.actual_out ? a.actual_out : ''}" /></label>
    </div>
    <label class="field"><span>지각 사유</span><input name="late_reason" value="${a ? esc(a.late_reason) : ''}" placeholder="예: 대중교통 지연" /></label>
    <label class="field"><span>메모</span><input name="note" value="${a ? esc(a.note || '') : ''}" /></label>
    <label class="field" style="display:flex;align-items:center;gap:8px">
      <input type="checkbox" name="excused" style="width:16px" ${a && a.excused ? 'checked' : ''} />
      <span style="margin:0">지각 예외 처리 (집계에서 제외)</span>
    </label>`,
    async (data, close) => {
      data.excused = data.excused ? 1 : 0;
      await api('POST', '/api/attendance', data);
      close(); toast('근태 기록을 저장했습니다.'); render();
    });
}

function statForm(r) {
  const f = (k, label) => `<label class="field"><span>${label}</span><input name="${k}" type="number" min="0" value="${r ? r[k] : 0}" /></label>`;
  modal(r ? `${r.stat_date} 지표 수정` : '일별 지표 입력', `
    <label class="field"><span>날짜</span><input name="stat_date" type="date" value="${r ? r.stat_date : todayStr()}" required ${r ? 'readonly' : ''} /></label>
    <div class="row">${f('new_patients', '신환 수')}${f('registered', '접수 (방문 건수)')}${f('visited', '실제 내원')}</div>
    <div class="row">${f('canceled', '예약 취소')}${f('noshow', '노쇼')}${f('revisit', '재진')}</div>
    <div class="row">${CHANNELS.map(([k, n]) => f(k, n)).join('')}</div>
    <label class="field"><span>담당자 메모</span><textarea name="memo">${r ? esc(r.memo) : ''}</textarea></label>`,
    async (data, close) => { await api('POST', '/api/stats', data); close(); toast('저장했습니다.'); render(); });
}

/* ================================= 부팅 ================================= */

async function boot() {
  try {
    const me = await api('GET', '/api/me');
    S.me = me.user;
    S.canApprove = me.canApprove;
    try { const mine = await api('GET', '/api/staff'); const row = mine.find((r) => r.id === S.me.id); if (row) S.myRemain = row.leave.remain; } catch {}
    S.settings = S.me.role === 'staff'
      ? { clinic_name: '치과 운영관리', work_start: '09:00', work_end: '18:00', work_days: '1,2,3,4,5', annual_default: 15 }
      : await api('GET', '/api/settings');
    if (!canManageClinic() && ['settings', 'audit'].includes(S.page)) S.page = 'dashboard';
    if (!canViewClinic() && ['stats-daily', 'stats-monthly', 'stats-channel'].includes(S.page)) S.page = 'dashboard';
    await render();
  } catch {
    renderLogin();
  }
}

if (S.token) boot(); else renderLogin();
