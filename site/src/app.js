'use strict';

const themeKey = 'dental-hr-theme';
let theme = 'light';
try { theme = localStorage.getItem(themeKey) === 'dark' ? 'dark' : 'light'; } catch {}
if (document.documentElement) document.documentElement.dataset.theme = theme;
function themeButton() {
  return `<button class="theme-toggle" id="themeToggle" type="button" role="switch" aria-label="다크 모드" aria-checked="${theme === 'dark'}"><span class="theme-icon" aria-hidden="true">☀</span><span class="theme-track" aria-hidden="true"><span class="theme-thumb"></span></span><span class="theme-icon" aria-hidden="true">☾</span></button>`;
}
function bindThemeButton() {
  const button = document.getElementById('themeToggle');
  if (!button) return;
  button.onclick = () => {
    theme = theme === 'dark' ? 'light' : 'dark';
    if (document.documentElement) document.documentElement.dataset.theme = theme;
    try { localStorage.setItem(themeKey, theme); } catch {}
    button.setAttribute('aria-checked', String(theme === 'dark'));
  };
}

/* ============================== 공통 유틸 ============================== */

const koreaDate = (date = new Date()) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date).map(({ type, value }) => [type, value]));
  return `${p.year}-${p.month}-${p.day}`;
};
const S = {
  token: sessionStorage.getItem('token') || localStorage.getItem('token') || '',
  me: null,
  canApprove: false,
  page: 'dashboard',
  month: koreaDate().slice(0, 7),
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
const holidayDisplayName = (name, source) => source === 'kasi'
  ? String(name ?? '').replace(/기독탄신일|성탄절/g, '크리스마스').replace(/신정|1월 1일/g, '새해 첫날')
  : name;
const num = (n) => Number(n || 0).toLocaleString('ko-KR');
const hm = (m) => `${Math.floor((m || 0) / 60)}시간 ${(m || 0) % 60}분`;
const todayStr = koreaDate;

const ROLE_NAME = { owner: '대표원장', director: '기존 원장 · 근태 관리 제외', manager: '실장', staff: '직원' };
const canManageClinic = () => S.me && (S.me.role === 'owner' || S.me.role === 'manager');
const canViewClinic = () => S.me && (S.me.role === 'owner' || S.me.role === 'manager');
const isDemoViewer = () => S.me && S.me.username === 'demo_view';
const STATUS_NAME = { pending: '대기', approved: '승인', rejected: '반려', canceled: '취소', recorded: '확인 불필요 · 기록' };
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
  sessionStorage.removeItem('token');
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
        ${themeButton()}
        <h1>닥터배치과 인사관리</h1>
        <p class="sub">직원 · 연차 · 출퇴근 관리</p>
        ${message ? `<p class="auth-message" role="status">${esc(message)}</p>` : ''}
        <label class="field"><span>아이디</span><input name="username" autocomplete="username" required /></label>
        <label class="field"><span>비밀번호</span><input name="password" type="password" autocomplete="current-password" required /></label>
        <label class="remember-choice"><input name="remember" type="checkbox" />로그인 유지하기 (7일)</label>
        <button class="btn" style="width:100%;margin-top:4px">로그인</button>
        <div class="auth-recovery-links"><button type="button" id="findUsername">아이디 찾기</button><span aria-hidden="true">·</span><button type="button" id="findPassword">비밀번호 찾기</button></div>
        <button class="auth-switch" id="showSignup" type="button">회원가입</button>
        <p class="auth-help">대표원장 또는 실장 승인 후 사용할 수 있습니다.</p>
      </form>
    </div>`;
  $('#showSignup').onclick = renderSignup;
  bindThemeButton();
  $('#findUsername').onclick = () => renderRecovery('username');
  $('#findPassword').onclick = () => renderRecovery('password');
  $('#loginForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    f.remember = e.target.elements.remember.checked;
    try {
      const r = await api('POST', '/api/login', f);
      S.token = r.token;
      if (f.remember) {
        localStorage.setItem('token', r.token);
        sessionStorage.removeItem('token');
      } else {
        sessionStorage.setItem('token', r.token);
        localStorage.removeItem('token');
      }
      await boot();
    } catch (err) { toast(err.message, true); }
  };
}

function renderRecovery(kind) {
  const username = kind === 'username';
  $('#root').innerHTML = `
    <div class="login-wrap"><div class="login-card">
      <img class="login-logo" src="/logo.png" alt="닥터배치과 로고" />
      ${themeButton()}
      <h1>${username ? '아이디 찾기' : '비밀번호 찾기'}</h1>
      <p class="sub">본인 확인을 위해 실장 또는 대표원장에게 문의해 주세요.</p>
      <div class="login-hint">${username
        ? '관리자가 인사관리 → 직원 화면에서 아이디를 확인한 뒤 본인에게 안내합니다.'
        : '기존 비밀번호는 확인할 수 없습니다. 관리자가 인사관리 → 직원 화면에서 임시 비밀번호를 설정해 드립니다. 기존 로그인과 해당 계정으로 연결한 스캔 기기는 해제되며, 다음 로그인에서 새 비밀번호로 변경해야 합니다.'}</div>
      <p class="auth-help">대표원장 계정은 실장이 재설정할 수 없습니다.<br />별도 본인 확인이 필요합니다.</p>
      <button class="auth-switch" id="backLogin" type="button">로그인으로 돌아가기</button>
    </div></div>`;
  $('#backLogin').onclick = () => renderLogin();
  bindThemeButton();
}

function renderSignup() {
  $('#root').innerHTML = `
    <div class="login-wrap">
      <form class="login-card" id="signupForm">
        <img class="login-logo" src="/logo.png" alt="닥터배치과 로고" />
        ${themeButton()}
        <h1>회원가입</h1>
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
  bindThemeButton();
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

function renderRequiredPasswordChange() {
  $('#root').innerHTML = `<div class="login-wrap"><form class="login-card" id="requiredPasswordForm">
    <img class="login-logo" src="/logo.png" alt="닥터배치과 로고" />
    ${themeButton()}
    <h1>첫 비밀번호 변경</h1>
    <p class="sub">초기 비밀번호를 본인만 아는 새 비밀번호로 변경해야 관리 화면을 사용할 수 있습니다.</p>
    <label class="field"><span>새 비밀번호 (12자 이상)</span><input name="password" type="password" autocomplete="new-password" minlength="12" required /></label>
    <label class="field"><span>새 비밀번호 확인</span><input name="confirm" type="password" autocomplete="new-password" minlength="12" required /></label>
    <button class="btn" type="submit" style="width:100%">변경하고 다시 로그인</button>
  </form></div>`;
  bindThemeButton();
  $('#requiredPasswordForm').onsubmit = async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    if (values.password !== values.confirm) return toast('비밀번호 확인이 일치하지 않습니다.', true);
    try {
      await api('POST', `/api/staff/${S.me.id}/password`, { password: values.password });
      logoutLocal();
      renderLogin('비밀번호를 변경했습니다. 새 비밀번호로 로그인해 주세요.');
    } catch (error) { toast(error.message, true); }
  };
}

/* ================================ 셸/메뉴 ================================ */

const svg = (d, extra = '') => `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}${extra}</svg>`;
const ICON = {
  tooth: `<svg width="17" height="17" viewBox="0 0 24 24" fill="#ffffff"><path d="M12 2c2.2 0 3 .9 5 .9S20.5 2 21 4.4c.5 2.6-.9 5-1.4 7.6-.4 2.2-.3 4.6-1.1 7-.4 1.3-1 2.6-2 2.6-1.3 0-1.4-2.2-1.7-4.2-.3-1.9-.7-3.4-1.8-3.4s-1.5 1.5-1.8 3.4c-.3 2-.4 4.2-1.7 4.2-1 0-1.6-1.3-2-2.6-.8-2.4-.7-4.8-1.1-7C4.9 9.4 3.5 7 4 4.4 4.5 2 6 2.9 7 2.9S9.8 2 12 2z"/></svg>`,
  clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>'),
  alarm: svg('<circle cx="12" cy="13" r="8"/><path d="M3 5l3-3m12 0 3 3M12 9v4l-2 2M6 20l-1 2m13-2 1 2"/>'),
  calendar: svg('<rect x="3" y="5" width="18" height="16" rx="4"/><path d="M7 3v4m10-4v4M3 10h18m-13 5 3 3 5-5"/>'),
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
  { label: '인사관리', icon: 'users', children: [['staff', '직원'], ['schedule', '근무 일정 · 휴무일'], ['leave', '연차'], ['overtime', '초과근무'], ['attendance', '지각 · 출퇴근']] },
  { label: '설정', icon: 'gear', managerOnly: true, children: [['settings', '근무 · 연차 · 권한'], ['audit', '변경 이력']] },
  { label: '급여관리', icon: 'card', disabled: true },
];

const NOTICES = [
  ['직원 가입 신청은 관리자 승인 후 사용할 수 있습니다.', '인사관리 → 직원에서 승인합니다.'],
  ['직원은 개인 QR로 출퇴근을 기록합니다.', '스캔 기기의 카메라로 QR을 읽습니다.'],
  ['연차는 반차 0.5일, 시간차는 시간 단위로 차감됩니다.', '기준 시간은 설정에서 바꿀 수 있습니다.'],
  ['대표원장과 실장만 출퇴근 기록을 수정합니다.', '수정 내용은 변경 이력에 남습니다.'],
];

function renderShell() {
  const previousNavScroll = $('.nav')?.scrollLeft || 0;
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
    if (m.disabled) return `<div class="nav-item disabled"><span class="ico ico-${m.icon}">${ICON[m.icon]}</span><span class="txt">${m.label}</span><span style="font-size:11.5px;color:#5b616a">추후</span></div>`;
    if (!m.children) return navItem(m.id, m.label, m.icon, m.id === 'dashboard' && canManage ? S.pendingCount : 0);
    const open = S.openGroups.includes(m.label) || m.children.some(([id]) => id === S.page);
    return `
      <div class="nav-item ${open ? 'open' : ''}" data-group="${esc(m.label)}">
        <span class="ico ico-${m.icon}">${ICON[m.icon]}</span><span class="txt">${m.label}</span>${ICON.chev}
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
        <div class="topbar">
          <div class="breadcrumb">인사관리 <span aria-hidden="true">›</span> <span id="breadcrumbPage"></span></div>
          <div class="userbox">
            ${themeButton()}
            <div class="avatar">${esc(S.me.name.slice(-2))}</div>
            <b>${esc(S.me.name)}</b>
            <span class="role-chip">${ROLE_NAME[S.me.role]}</span>
            <button class="btn ghost sm" id="logoutBtn">로그아웃</button>
          </div>
        </div>
        <div class="main-content">
          <div class="notice" id="noticeBar"></div>
          <div class="page-intro">
            <h2 id="pageTitle"></h2>
            <div class="desc" id="pageDesc"></div>
          </div>
        <div id="view"></div>
        </div>
      </main>
    </div>
    ${isDemoViewer() || !['manager','staff'].includes(S.me.role) ? '' : `<button class="fab" id="fabBtn" title="${canManage ? '출퇴근 기록' : '내 출퇴근 QR 보기'}">${ICON.clock}</button>`}`;

  $$('[data-page]').forEach((n) => { n.onclick = () => { S.page = n.dataset.page; render(); }; });
  $$('[data-group]').forEach((n) => {
    n.onclick = () => {
      const g = n.dataset.group;
      S.openGroups = S.openGroups.includes(g) ? S.openGroups.filter((x) => x !== g) : [...S.openGroups, g];
      render();
    };
  });
  const currentNav = $('.nav');
  if (currentNav && currentNav.scrollWidth > currentNav.clientWidth) {
    currentNav.scrollLeft = previousNavScroll;
    const active = currentNav.querySelector('.nav-item.active');
    if (active) {
      const navRect = currentNav.getBoundingClientRect();
      const activeRect = active.getBoundingClientRect();
      if (activeRect.left < navRect.left) currentNav.scrollLeft -= navRect.left - activeRect.left + 12;
      else if (activeRect.right > navRect.right) currentNav.scrollLeft += activeRect.right - navRect.right + 12;
    }
  }
  $('#logoutBtn').onclick = async () => { try { await api('POST', '/api/logout'); } catch {} logoutLocal(); };
  bindThemeButton();
  if ($('#fabBtn')) $('#fabBtn').onclick = openAttendanceAction;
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
  const h = $('#pageTitle'), p = $('#pageDesc'), breadcrumb = $('#breadcrumbPage');
  if (h) h.textContent = t;
  if (p) p.textContent = d || '';
  if (breadcrumb) breadcrumb.textContent = t;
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
  const close = modal('실장 출퇴근 예외 기록', `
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
  if (!['manager','staff'].includes(S.me.role)) return;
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

const PAGES = {
  async dashboard(view) {
    const d = await api('GET', `/api/dashboard?month=${S.month}`);
    S.pendingCount = d.pending.leave.length + d.pending.overtime.length + (d.pending.late?.length || 0);
    setTitle('대시보드', `${S.month} 기준 · 오늘 ${d.today}`);

    const a = d.myToday;
    const currentRecords = canManageClinic()
      ? await api('GET', `/api/attendance?month=${d.today.slice(0, 7)}`) : [];
    const todayRecords = currentRecords.filter((r) => r.work_date === d.today);
    const todayAttendance = canManageClinic() && Array.isArray(d.todayAttendance)
      ? d.todayAttendance.map((r) => ({ ...r,
        ...todayRecords.find((entry) => String(entry.user_id) === String(r.user_id)) })) : null;
    const nightDutyDay = [1, 4].includes(new Date(`${d.today}T00:00:00Z`).getUTCDay());
    const checkedInToday = todayRecords.filter((r) => r.actual_in);
    const pct = (v, t) => (t ? Math.min(100, Math.round((v / t) * 100)) : 0);
    const maxOt = Math.max(60, ...d.overtime.byUser.map((x) => x.minutes));

    const pendRow = (kind, r) => `
      <tr>
        <td><b>${esc(r.name)}</b></td>
        <td>${kind === 'leave' ? '연차' : '초과근무'}</td>
        <td>${kind === 'leave'
          ? `${LEAVE_TYPE[r.type]} · ${r.start_date}${r.end_date !== r.start_date ? ` ~ ${r.end_date}` : ''} (${r.days}일)`
          : `${r.work_date} · ${r.start_time}~${r.end_time} (${hm(r.minutes)})`}</td>
        <td>${esc(r.reason || '-')}</td>
        <td class="num">${actionButtons(kind, r)}</td>
      </tr>`;
    const pendingRows = [...d.pending.leave.map((r) => pendRow('leave', r)),
      ...d.pending.overtime.map((r) => pendRow('overtime', r)),
      ...(d.pending.late || []).map((r) => `<tr><td><b>${esc(r.name)}</b></td><td>지각</td>
        <td>${esc(r.work_date)} · ${r.late_minutes}분</td><td>-</td>
        <td class="num">${lateReviewButtons(r)}</td></tr>`)].join('');

    view.innerHTML = `
      ${monthToolbar()}

      <div class="card">
        <div class="head"><h3>근태 현황</h3><div class="spacer"></div>
          <span style="color:#8a9099;font-size:13px">오늘 ${d.today}</span></div>
        <p class="sub-desc">직원은 개인 QR을 치과 스캔 기기에 보여 출퇴근을 기록합니다. 대표원장과 실장은 예외 상황을 수정합니다.</p>
        <div class="subcards g3">
          <div class="subcard">
            <div class="t"><span class="ico ico-clock" aria-hidden="true">${ICON.clock}</span>초과근무 합계</div>
            <div class="big"><b>${Math.floor(d.overtime.minutes / 60)}</b>시간 <b>${d.overtime.minutes % 60}</b>분</div>
            <div class="track"><i class="yellow" style="width:${pct(d.overtime.minutes, maxOt * Math.max(1, d.overtime.byUser.length))}%"></i></div>
            <div class="foot">확정·기록 <b>${d.overtime.count}건</b> 기준</div>
          </div>
          <div class="subcard">
            <div class="t"><span class="ico ico-alarm" aria-hidden="true">${ICON.alarm}</span>지각 발생</div>
            <div class="big"><b class="${d.late.count ? 'hi' : ''}">${num(d.late.count)}</b>회 <span style="color:#8a9099;font-size:14px">누적 ${d.late.minutes}분</span></div>
            <div class="track"><i class="red" style="width:${pct(d.late.count, 10)}%"></i></div>
            <div class="foot">예외 처리한 건은 집계에서 빠집니다</div>
          </div>
          ${S.me.role === 'owner' || S.me.role === 'director' ? '' : `<div class="subcard">
            <div class="t"><span class="ico ico-calendar" aria-hidden="true">${ICON.calendar}</span>오늘 내 출퇴근</div>
            <div class="big">출근 <b>${a && a.actual_in ? a.actual_in : '–'}</b> <span style="color:#d9dce1">|</span> 퇴근 <b>${a && a.actual_out ? a.actual_out : '–'}</b></div>
            ${a && a.late_minutes > 0 && !a.excused ? `<div class="foot"><span class="hi">${a.late_minutes}분 지각</span>으로 기록되었습니다</div>` : '<div class="foot">QR 스캔 시 지각 여부가 자동 계산됩니다</div>'}
            ${isDemoViewer() ? '' : `<button class="btn-y" id="ciBtn">${canManageClinic() ? '출퇴근 예외 기록' : '내 출퇴근 QR 보기'}</button>`}
          </div>`}
        </div>
      </div>

      ${todayAttendance ? `<div class="card">
        <div class="head"><h3>오늘 출근 직원</h3><div class="spacer"></div>
          <span class="tag pending">${todayAttendance.length}명</span>
          ${nightDutyDay ? `<button class="btn ghost sm" id="nightDutyToday" ${checkedInToday.length ? '' : 'disabled'}>야간진료 담당 지정</button>` : ''}</div>
        <p class="sub-desc">QR 근태 기록(출근, 점심 시작, 점심 종료, 퇴근)을 확인합니다.</p>
        <div class="table-wrap"><table>
          <thead><tr><th>직원</th><th>출근</th><th>점심 시작</th><th>점심 종료</th><th>퇴근</th><th>야간진료</th><th>상태</th></tr></thead>
          <tbody>${todayAttendance.map((r) => `<tr>
            <td><b>${esc(r.name)}</b></td>
            <td>${esc(r.actual_in || '-')}</td><td>${esc(r.lunch_start || '-')}</td><td>${esc(r.lunch_end || '-')}</td>
            <td>${esc(r.actual_out || '-')}</td><td>${r.night_duty ? '담당' : '-'}</td>
            <td><span class="tag ${r.status === 'late' ? 'rejected' : r.status === 'off' ? 'canceled' : r.actual_in ? 'approved' : 'pending'}">${r.status === 'off' ? '비근무일' : r.status === 'late' ? '지각' : r.actual_out ? '퇴근' : r.actual_in ? '근무 중' : '미출근'}</span></td>
          </tr>`).join('') || '<tr><td colspan="7" class="empty">오늘 출근 기록이 없습니다.</td></tr>'}</tbody>
        </table></div>
      </div>` : ''}

      <div class="card">
        <div class="head"><h3>승인 대기</h3><div class="spacer"></div>
          <span class="tag pending">연차 ${d.pending.leave.length}건 · 초과근무 ${d.pending.overtime.length}건 · 지각 ${d.pending.late?.length || 0}건</span></div>
        <p class="sub-desc">초과근무는 실장 확인 후 대표원장이 최종 처리합니다. 연차는 설정된 승인권자가 처리합니다.</p>
        <div class="table-wrap"><table>
          <thead><tr><th>직원</th><th>구분</th><th>내용</th><th>사유</th><th class="num">처리</th></tr></thead>
          <tbody>${pendingRows || '<tr><td colspan="5" class="empty">승인 대기 중인 항목이 없습니다.</td></tr>'}</tbody>
        </table></div>
      </div>

      <div class="grid g4">
        ${tile('관리 인원', d.leaves.length, '명')}
        ${tile('연차 승인 대기', d.pending.leave.length, '건')}
        ${tile('초과근무 승인 대기', d.pending.overtime.length, '건')}
        ${tile('지각 확인 대기', d.pending.late?.length || 0, '건')}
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
    bindLateReview();
    bindDecide();
    if ($('#ciBtn')) $('#ciBtn').onclick = openAttendanceAction;
    if ($('#nightDutyToday')) $('#nightDutyToday').onclick = () => nightDutyForm(d.today, checkedInToday);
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
    const managed = rows.filter((u) => ['manager','staff'].includes(u.role));
    const active = managed.filter((u) => u.status === 'active');
    const canEdit = (u) => isOwner || (S.me.role === 'manager' && u.role === 'staff');
    const canReset = (u) => !isDemoViewer() && (isOwner || u.id === S.me.id || (S.me.role === 'manager' && u.role === 'staff'));

    view.innerHTML = `
      ${canViewClinic() ? `<div class="grid g4">
        ${tile('재직 중', active.length, '명')}
        ${tile('휴직', managed.filter((u) => u.status === 'leave').length, '명')}
        ${tile('퇴사', managed.filter((u) => u.status === 'resigned').length, '명')}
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
          ${canManage ? '<a class="btn ghost" href="/scanner" target="_blank" rel="noopener">출퇴근 스캔 화면</a><button class="btn ghost" id="copyWeeklyBtn" type="button">근무표 일괄 적용</button><button class="btn bad" id="revokeScanners" type="button">모든 스캔 기기 연결 해제</button><button class="btn yellow" id="addBtn" style="width:auto">＋ 직원 등록</button>' : ''}</div>
        <p class="sub-desc">직원은 별도 근무표 등록 없이 QR로 출퇴근을 기록할 수 있습니다. 평소와 다른 근무시간만 직원별로 설정하세요.</p>
        <div class="table-wrap"><table>
        <thead><tr>
          <th>이름</th><th>아이디</th><th>권한</th><th>직책</th><th>입사일</th><th>근속</th><th>상태</th>
          <th>요일 근무표</th><th class="num">연차(잔여/총)</th><th class="num">관리</th>
        </tr></thead>
        <tbody>${rows.map((u) => `<tr${u.status === 'resigned' ? ' style="opacity:.5"' : ''}>
          <td><b>${esc(u.name)}</b></td>
          <td><code>${esc(u.username)}</code></td>
          <td><span class="tag ${u.role}">${ROLE_NAME[u.role]}</span></td>
          <td>${esc(u.position || '-')}</td>
          <td>${u.hire_date}</td>
          <td>${tenure(u.hire_date)}</td>
          <td>${u.status === 'active' ? '재직' : `<span class="tag canceled">${WORK_STATUS[u.status]}</span>`}</td>
          <td>${u.role === 'owner' ? '관리 전용' : u.role === 'director' ? '기록 보관' : u.schedule_configured ? '<span class="tag approved">개별 설정</span>' : '기본 시간 적용'}</td>
          <td class="num">${u.role === 'owner' ? '관리 전용' : u.role === 'director' ? '기록 보관' : u.leave.confirmed ? `${u.leave.remain} / ${u.leave.total}일` : '<span class="tag canceled">올해 지급 확인 필요</span>'}</td>
          <td class="num">
            ${!isDemoViewer() && ['manager','staff'].includes(u.role) && u.status === 'active' && u.id === S.me.id ? `<button class="btn ghost sm" data-badge="${u.id}">내 출퇴근 QR</button>` : ''}
            ${canManage && ['manager','staff'].includes(u.role) && u.status === 'active' && u.id !== S.me.id ? `<button class="btn ghost sm" data-badge-rotate="${u.id}" data-name="${esc(u.name)}">QR 접근 초기화</button>` : ''}
            ${canEdit(u) ? `<button class="btn ghost sm" data-edit="${u.id}">수정</button>` : ''}
            ${canEdit(u) && ['manager','staff'].includes(u.role) ? `<button class="btn ghost sm" data-weekly="${u.id}">요일 근무표</button>` : ''}
            ${canEdit(u) && ['manager','staff'].includes(u.role) ? `<button class="btn ghost sm" data-entitlement="${u.id}">연차 지급</button>` : ''}
            ${canReset(u) ? `<button class="btn ghost sm" data-pw="${u.id}">${u.id === S.me.id ? '비밀번호 변경' : '비밀번호 재설정'}</button>` : ''}
            ${canEdit(u) && u.status === 'active' && u.id !== S.me.id ? `<button class="btn ghost sm" data-quit="${u.id}" data-name="${esc(u.name)}">퇴사</button>` : ''}
          </td></tr>`).join('') || '<tr><td colspan="10" class="empty">등록된 직원이 없습니다. 오른쪽 위 ＋ 직원 등록 버튼을 눌러 추가하세요.</td></tr>'}</tbody>
      </table></div></div>`;

    if (canManage) {
      $('#addBtn').onclick = () => staffForm(null);
      $('#copyWeeklyBtn').onclick = () => copyWeeklyScheduleForm(active, isOwner);
    }
    $$('[data-signup-approve]').forEach((button) => {
      button.onclick = () => {
        const request = signupRequests.find((r) => String(r.id) === button.dataset.signupApprove);
        if (!request) { toast('가입 신청이 변경되었습니다. 목록을 새로고침해 주세요.', true); return; }
        modal(`${request.name} 가입 승인`, `
          <p class="signup-approval-note">아이디 <b>${esc(request.username)}</b>의 실제 입사일을 확인한 뒤 승인해 주세요.</p>
          <label class="field"><span>권한</span><select name="role">
            <option value="staff">직원</option>
            ${isOwner ? '<option value="manager">실장</option>' : ''}
          </select></label>
          <label class="field"><span>입사일</span><input name="hire_date" type="date" value="${todayStr()}" required /></label>
          <label class="field"><span>직책 (선택)</span><input name="position" maxlength="50" placeholder="예: 치위생사" /></label>
          <label class="field"><span>올해 지급 연차 (일)</span><input name="annual_total" type="number" min="0" max="365" step="0.01" value="${esc(S.settings.annual_default || 15)}" required /></label>`,
        async (data, close) => {
          await api('POST', `/api/signup-requests/${request.id}/approve`, data);
          close();
          toast(`${request.name}님의 ${ROLE_NAME[data.role]} 권한으로 가입을 승인했습니다. 본인이 로그인하면 출퇴근 QR을 볼 수 있습니다.`);
          await render();
        });
      };
    });
    $$('[data-signup-reject]').forEach((button) => {
      button.onclick = async () => {
        const request = signupRequests.find((r) => String(r.id) === button.dataset.signupReject);
        if (!request) { toast('가입 신청이 변경되었습니다. 목록을 새로고침해 주세요.', true); return; }
        if (!confirm(`${request.name}님의 가입 신청을 거절할까요? 거절하면 다시 신청할 수 있습니다.`)) return;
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
    $$('[data-badge-rotate]').forEach((b) => {
      b.onclick = async () => {
        if (!confirm(`${b.dataset.name}님의 출퇴근 QR 접근을 초기화할까요? 이전 QR은 즉시 사용할 수 없게 됩니다.`)) return;
        try {
          await api('POST', `/api/staff/${b.dataset.badgeRotate}/badge/rotate`);
          toast('QR 접근을 초기화했습니다. 직원은 로그인 후 새 QR을 볼 수 있습니다.');
        } catch (err) { toast(err.message, true); }
      };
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
    $$('[data-weekly]').forEach((b) => { b.onclick = () => weeklyScheduleForm(rows.find((r) => r.id === Number(b.dataset.weekly))); });
    $$('[data-entitlement]').forEach((b) => {
      b.onclick = () => entitlementForm(rows.find((r) => r.id === Number(b.dataset.entitlement)));
    });
    $$('[data-pw]').forEach((b) => {
      b.onclick = () => {
        const own = Number(b.dataset.pw) === S.me.id;
        modal(own ? '비밀번호 변경' : '임시 비밀번호 설정',
        `${own ? '' : '<p class="sub-desc">본인을 확인한 뒤 임시 비밀번호를 전달해 주세요. 저장하면 기존 로그인과 해당 계정으로 연결한 스캔 기기가 해제되며, 다음 로그인에서 본인이 비밀번호를 변경해야 합니다.</p>'}
        <label class="field"><span>${own ? '새 비밀번호' : '임시 비밀번호'} (8자 이상)</span><input name="password" type="password" autocomplete="new-password" required minlength="8" /></label>`,
        async (data, close) => {
          await api('POST', `/api/staff/${b.dataset.pw}/password`, data);
          close();
          if (own) logoutLocal();
          toast(own ? '비밀번호를 변경했습니다. 다시 로그인해 주세요.' : '임시 비밀번호를 설정했습니다. 기존 로그인과 해당 계정의 스캔 기기 연결을 해제했습니다.');
        });
      };
    });
  },

  /* -------------------------------- 연차 -------------------------------- */
  async leave(view) {
    setTitle('연차', '발생 · 사용 · 잔여 연차와 신청/승인 내역입니다. 반차는 0.5일, 시간차는 시간 단위로 차감됩니다.');
    const [rows, staff] = await Promise.all([
      api('GET', `/api/leave?month=${S.month}`),
      api('GET', `/api/staff?year=${S.month.slice(0, 4)}`),
    ]);
    const my = staff.find((s) => s.id === S.me.id);
    view.innerHTML = `
      ${monthToolbar(`${isDemoViewer() || S.me.role === 'director' ? '' : '<button class="btn" id="newBtn">연차 신청</button>'}<button class="btn ghost" id="exportLeave">이번 달 CSV</button>`)}
      ${my && ['manager', 'staff'].includes(S.me.role) ? `<div class="grid g4">
        ${tile(`${S.month.slice(0, 4)}년 ${esc(my.name)} 지급 연차`, my.leave.confirmed ? my.leave.total : '미확인', my.leave.confirmed ? '일' : '')}
        ${tile('사용 연차', my.leave.used, '일')}
        ${tile('잔여 연차', my.leave.confirmed ? my.leave.remain : '-', my.leave.confirmed ? '일' : '', my.leave.confirmed ? '<div class="d up">사용 가능</div>' : '<div class="d down">관리자 확인 필요</div>')}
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
            <td><span class="tag ${r.status}">${r.status === 'pending'
              ? r.approval_path === 'owner_only' ? '대표원장 확인 대기' : r.manager_confirmed_by ? '대표원장 최종 대기' : '실장 확인 대기'
              : STATUS_NAME[r.status]}</span></td>
            <td>${esc(r.decider || '-')}</td>
            <td class="num">${actionButtons('leave', r)}</td>
          </tr>`).join('') || '<tr><td colspan="8" class="empty">내역이 없습니다.</td></tr>'}</tbody>
        </table></div>
      </div>`;
    bindMonth();
    bindDecide();
    $('#exportLeave').onclick = () => downloadHrCsv(`닥터배치과-연차-${S.month}`,
      ['직원', '구분', '시작일', '종료일', '차감일수', '사유', '상태', '처리자'],
      rows.map((r) => [r.name, LEAVE_TYPE[r.type] || r.type, r.start_date, r.end_date,
        r.days, r.reason, r.status === 'pending'
          ? r.approval_path === 'owner_only' ? '대표원장 확인 대기' : r.manager_confirmed_by ? '대표원장 최종 대기' : '실장 확인 대기'
          : STATUS_NAME[r.status] || r.status, r.decider]));
    if ($('#newBtn')) $('#newBtn').onclick = () => {
      const canPick = canManageClinic();
      modal('연차 신청', `
        ${canPick ? `<label class="field"><span>직원</span><select name="user_id">${staff.filter((s) => ['manager','staff'].includes(s.role)).map((s) => `<option value="${s.id}" ${s.id === S.me.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>` : ''}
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
    setTitle('초과근무', '승인된 초과근무 시간을 원래 기록된 시간 그대로 누적합니다.');
    const [rows, staff, summary, compTime] = await Promise.all([
      api('GET', `/api/overtime?month=${S.month}`),
      api('GET', '/api/staff'),
      api('GET', '/api/overtime/summary'),
      api('GET', `/api/comp-time?month=${S.month}`).catch((error) => ({ error: error.message })),
    ]);
    const approved = rows.filter((r) => ['manager', 'staff'].includes(r.role) && (r.status === 'approved' || r.status === 'recorded'));
    const byUser = {};
    approved.forEach((r) => { byUser[r.name] = (byUser[r.name] || 0) + r.minutes; });

    view.innerHTML = `
      ${monthToolbar(`${isDemoViewer() || S.me.role === 'director' ? '' : '<button class="btn" id="newBtn">초과근무 신청</button>'}<button class="btn ghost" id="exportOvertime">이번 달 CSV</button>`)}
      ${['manager', 'staff'].includes(S.me.role) ? `<div class="card note">
        <b>내 누적 초과근무 ${hm(Number(summary.approved_minutes || 0))}</b><br />
        승인·기록된 초과근무 시간을 가산 없이 그대로 더한 값입니다. 조기퇴근에 사용할 수 있는 시간은 아래에서 확인하세요.
      </div>` : ''}
      <div class="grid g3">
        ${tile('확정·기록 합계', `${Math.floor(approved.reduce((a, r) => a + r.minutes, 0) / 60)}`, `시간 ${approved.reduce((a, r) => a + r.minutes, 0) % 60}분`)}
        ${tile('확정·기록 건수', approved.length, '건')}
        ${tile('대기 건수', rows.filter((r) => r.status === 'pending' && ['manager','staff'].includes(r.role)).length, '건')}
      </div>
      <div class="card">
        <div class="head"><h3>직원별 월 합계</h3><div class="spacer"></div><span style="color:#8a9099;font-size:13px">확정·기록 기준</span></div>
        <p class="sub-desc">${S.month} 대표원장이 확정했거나 확인이 필요 없는 기록만 집계합니다.</p>
        ${Object.entries(byUser).map(([n, m]) => `<div class="bar-row"><span>${esc(n)}</span>
          <span class="track"><i class="yellow" style="width:${Math.min(100, (m / Math.max(60, ...Object.values(byUser))) * 100)}%"></i></span>
          <span>${hm(m)}</span></div>`).join('') || '<div class="empty">승인된 초과근무가 없습니다.</div>'}
      </div>
      <div class="card">
        <div class="head"><h3>신청 내역</h3></div>
        <div class="table-wrap"><table>
          <thead><tr><th>직원</th><th>날짜</th><th>시간</th><th class="num">점심 근무</th><th class="num">퇴근 후</th><th class="num">합계</th><th>사유</th><th>상태</th><th>처리자</th><th class="num">처리</th></tr></thead>
          <tbody>${rows.map((r) => `<tr>
            <td>${esc(r.name)}</td><td>${r.work_date}</td><td>${r.start_time} ~ ${r.end_time}</td>
            <td class="num">${r.lunch_minutes == null ? '-' : hm(r.lunch_minutes)}</td>
            <td class="num">${r.after_hours_minutes == null ? '-' : hm(r.after_hours_minutes)}</td>
            <td class="num">${hm(r.minutes)}</td><td>${esc(r.reason || '-')}</td>
            <td><span class="tag ${r.status}">${r.status === 'pending'
              ? r.approval_path === 'owner_only' ? '대표원장 확인 대기' : r.manager_confirmed_by ? '대표원장 최종 대기' : '실장 확인 대기'
              : STATUS_NAME[r.status]}</span></td>
            <td>${esc(r.decider || '-')}</td>
            <td class="num">${actionButtons('overtime', r)}
              ${canManageClinic() && ['manager','staff'].includes(r.role) && ['approved', 'recorded'].includes(r.status)
                ? `<button class="btn ghost sm" data-ot-edit="${r.id}">기록 수정</button>` : ''}</td>
          </tr>`).join('') || '<tr><td colspan="10" class="empty">내역이 없습니다.</td></tr>'}</tbody>
        </table></div>
      </div>
      ${compTime.error ? isDemoViewer() ? '' : `<div class="card note">조기퇴근 내역을 불러오지 못했습니다: ${esc(compTime.error)}</div>` : `
      <div class="card">
        <div class="head"><h3>추가근무 시간으로 조기퇴근</h3><div class="spacer"></div>
          ${compTime.enabled && !isDemoViewer() && ['manager','staff'].includes(S.me.role)
            ? '<button class="btn" id="newCompTime">조기퇴근 신청</button>' : ''}
          ${!compTime.enabled && S.me.role === 'owner' && !isDemoViewer()
            ? '<button class="btn" id="confirmCompPolicy">적용 시작일 확인</button>' : ''}
        </div>
        ${!compTime.enabled ? '<div class="note">조기퇴근 제도 적용일 확인 전입니다.</div>' : ''}
        ${['manager','staff'].includes(S.me.role) ? `<div class="grid g3">
          ${tile('적립', hm(compTime.balance.earned_minutes), '')}
          ${tile('신청·사용', hm(compTime.balance.reserved_minutes + compTime.balance.consumed_minutes), '')}
          ${tile('사용 가능', hm(compTime.balance.available_minutes), '')}
        </div>` : ''}
        <div class="table-wrap"><table>
          <thead><tr><th>직원</th><th>날짜</th><th>조기퇴근 예정</th><th>신청 시간</th><th>실제 사용</th><th>사유</th><th>상태</th><th class="num">처리</th></tr></thead>
          <tbody>${compTime.requests.map((r) => `<tr><td>${esc(r.name)}</td><td>${esc(r.work_date)}</td>
            <td>${esc(r.requested_out_at)}</td><td>${hm(r.requested_minutes)}</td><td>${hm(r.consumed_minutes)}</td>
            <td>${esc(r.reason || '-')}</td><td><span class="tag ${r.status}">${r.status === 'pending'
              ? r.approval_path === 'owner_only' ? '대표원장 확인 대기' : r.manager_confirmed_at ? '대표원장 최종 대기' : '실장 확인 대기'
              : ({ approved: '승인', rejected: '반려', canceled: '취소', consumed: '사용 완료', expired: '미사용 종료' }[r.status] || esc(r.status))}</span></td>
            <td class="num">${compTimeActionButtons(r)}</td></tr>`).join('') || '<tr><td colspan="8" class="empty">신청 내역이 없습니다.</td></tr>'}</tbody>
        </table></div>
      </div>`}`;
    bindMonth();
    bindDecide();
    $('#exportOvertime').onclick = () => downloadHrCsv(`닥터배치과-초과근무-${S.month}`,
      ['직원', '날짜', '시작', '종료', '점심 근무(분)', '퇴근 후(분)', '합계(분)', '사유', '상태', '처리자'],
      rows.map((r) => [r.name, r.work_date, r.start_time, r.end_time, r.lunch_minutes, r.after_hours_minutes, r.minutes,
        r.reason, STATUS_NAME[r.status] || r.status, r.decider]));
    const overtimeForm = (row) => modal(row ? '초과근무 기록 수정' : '초과근무 신청', `
      ${row ? `<p class="sub-desc">확정된 기록을 수정하면 기존 승인이 초기화되고 새 승인 절차가 시작됩니다.</p>
        <label class="field"><span>직원</span><input value="${esc(row.name)}" readonly /></label>
        <input type="hidden" name="user_id" value="${row.user_id}" />`
        : canManageClinic() ? `<label class="field"><span>직원</span><select name="user_id">${staff.filter((s) => ['manager','staff'].includes(s.role)).map((s) => `<option value="${s.id}" ${s.id === S.me.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>` : ''}
      <label class="field"><span>날짜</span><input name="work_date" type="date" value="${esc(row?.work_date || todayStr())}" required ${row ? 'readonly' : ''} /></label>
      <div class="row">
        <label class="field"><span>시작</span><input name="start_time" type="time" value="${esc(row?.start_time || '18:00')}" required /></label>
        <label class="field"><span>종료</span><input name="end_time" type="time" value="${esc(row?.end_time || '20:00')}" required /></label>
      </div>
      <label class="field"><span>사유</span><input name="reason" value="${esc(row?.reason || '')}" placeholder="예: 임플란트 수술 보조" /></label>`,
    async (data, close) => {
      if (row) {
        if (!confirm('기존 초과근무 확정을 취소하고 수정 기록으로 다시 승인받을까요?')) return;
        data.confirm_correction = true;
      }
      const result = await api('POST', '/api/overtime', data);
      close(); toast(`${row ? '수정' : '신청'} 완료 (${hm(result.minutes)})`); render();
    });
    if ($('#newBtn')) $('#newBtn').onclick = () => overtimeForm(null);
    $$('[data-ot-edit]').forEach((button) => {
      button.onclick = () => overtimeForm(rows.find((row) => String(row.id) === button.dataset.otEdit));
    });
    if ($('#newCompTime')) $('#newCompTime').onclick = () => modal('조기퇴근 신청', `
      <p class="sub-desc">사용 가능 ${hm(compTime.balance.available_minutes)} · 10분 단위로 신청하세요. 실제 사용 시간은 QR 퇴근 기록으로 확정됩니다.</p>
      <label class="field"><span>날짜</span><input name="work_date" type="date" value="${todayStr()}" min="${todayStr()}" required /></label>
      <label class="field"><span>조기퇴근 시각</span><input name="requested_out_at" type="time" step="600" required /></label>
      <label class="field"><span>사유</span><input name="reason" maxlength="300" placeholder="예: 개인 일정" /></label>`,
    async (data, close) => {
      const result = await api('POST', '/api/comp-time', data);
      close(); toast(`조기퇴근 ${hm(result.requested_minutes)} 신청했습니다.`); render();
    });
    if ($('#confirmCompPolicy')) $('#confirmCompPolicy').onclick = () => modal('조기퇴근 적용 시작일', `
      <p class="sub-desc">법정 추가근무 수당은 별도로 지급하고, 승인된 추가근무 시간을 조기퇴근에 1:1로 적립합니다.</p>
      <label class="field"><span>적용 시작일</span><input name="effective_date" type="date" value="2026-12-14" required /></label>`,
    async (data, close) => {
      if (!confirm(`${data.effective_date}부터 적용할까요? 확정 후 적용일을 변경할 수 없습니다.`)) return;
      await api('PUT', '/api/comp-time/policy', { ...data, confirmed: true });
      close(); toast('조기퇴근 적용일을 확인했습니다.'); render();
    });
    $$('[data-comp-decide]').forEach((button) => {
      button.onclick = async () => {
        try {
          const result = await api('POST', `/api/comp-time/${button.dataset.compDecide}/decide`,
            { status: button.dataset.compStatus });
          toast(result.stage === 'pending_owner' ? '실장 확인을 마쳤습니다.'
            : button.dataset.compStatus === 'approved' ? '조기퇴근을 승인했습니다.' : '조기퇴근을 반려했습니다.');
          render();
        } catch (error) { toast(error.message, true); }
      };
    });
    $$('[data-comp-cancel]').forEach((button) => {
      button.onclick = async () => {
        try { await api('POST', `/api/comp-time/${button.dataset.compCancel}/cancel`);
          toast('조기퇴근 신청을 취소했습니다.'); render();
        } catch (error) { toast(error.message, true); }
      };
    });
  },

  /* -------------------------- 근무 일정 · 휴무일 -------------------------- */
  async schedule(view) {
    setTitle('근무 일정 · 휴무일', '직원별 요일 근무표와 날짜별 예외, 치과 휴무일을 확인합니다.');
    const [data, staff, clinicHours] = await Promise.all([
      api('GET', `/api/schedule?month=${S.month}`),
      api('GET', '/api/staff'),
      api('GET', '/api/clinic-hours'),
    ]);
    const canManage = canManageClinic();
    view.innerHTML = `
      ${monthToolbar(canManage ? '<button class="btn" id="addHoliday">휴무일 등록</button><button class="btn yellow" id="addOverride">직원별 일정 등록</button>' : '')}
      <div class="card note">
        <b>${esc(S.month.slice(0, 4))}년 공휴일 ${data.holiday_year?.reviewed_at ? '확인 완료' : '확인 필요'}</b> ·
        ${data.holiday_year?.fetched_at ? `한국천문연구원 자료 ${esc(data.holiday_year.fetched_at.slice(0, 10))} 자동으로 가져옴 · 최초 ${data.holiday_year.import_count}일` : '공휴일 자료를 아직 가져오지 못했습니다.'}
        ${data.holiday_year?.provisional ? ' · 잠정 자료이므로 변경 가능성을 확인하세요.' : ''}
        ${data.holiday_import_error ? `<p class="sub-desc">${esc(data.holiday_import_error)}</p>` : ''}
        ${canManage ? `<div style="margin-top:10px"><button class="btn ok sm" id="confirmHolidays" ${data.holiday_year?.reviewed_at || !data.holiday_year?.fetched_at ? 'disabled' : ''}>올해 공휴일 확인</button></div>` : ''}
      </div>
      <div class="card note">직원별 일정이 없으면 치과 운영시간을 기준으로 근무시간을 자동 적용합니다. 특정 직원의 반복 근무시간이나 날짜별 예외만 따로 등록하세요. 출근 여부는 QR 기록으로 확인합니다.</div>
      <div class="card">
        <div class="head"><h3>치과 운영시간 · 기본 기준</h3></div>
        <p class="sub-desc">기본 출근 시각은 운영 시작 30분 전입니다. 평일 점심시간은 13:00~14:30입니다.</p>
        <div class="table-wrap"><table><thead><tr><th>요일</th><th>운영시간</th></tr></thead>
          <tbody>${clinicHours.map((h) => `<tr><td>${WEEKDAYS.find(([day]) => day === h.weekday)?.[1]}요일</td><td>${h.is_open ? `${esc(h.open_time)}~${esc(h.close_time)}` : '휴무'}</td></tr>`).join('')}</tbody>
        </table></div>
      </div>
      <div class="card">
        <div class="head"><h3>치과 휴무일</h3><span class="spacer"></span><span>${data.month}</span></div>
        <div class="table-wrap"><table>
          <thead><tr><th>날짜</th><th>이름</th><th>출처</th><th>메모</th><th>변경자</th>${canManage ? '<th class="num">관리</th>' : ''}</tr></thead>
          <tbody>${data.holidays.map((h) => `<tr><td>${esc(h.work_date)}</td><td>${esc(holidayDisplayName(h.name, h.source))}</td><td>${h.source === 'kasi' ? '한국천문연구원' : '직접 등록'}</td><td>${esc(h.note || '-')}</td><td>${esc(h.editor || '-')}</td>
            ${canManage ? `<td class="num"><button class="btn ghost sm" data-holiday-delete="${esc(h.work_date)}">삭제</button></td>` : ''}</tr>`).join('') || `<tr><td colspan="${canManage ? 6 : 5}" class="empty">등록된 휴무일이 없습니다.</td></tr>`}</tbody>
        </table></div>
      </div>
      <div class="card">
        <div class="head"><h3>직원별 날짜 일정</h3></div>
        <div class="table-wrap"><table>
          <thead><tr><th>날짜</th><th>직원</th><th>근무</th><th>시간</th><th>메모</th>${canManage ? '<th class="num">관리</th>' : ''}</tr></thead>
          <tbody>${data.overrides.map((o) => `<tr><td>${esc(o.work_date)}</td><td>${esc(o.name)}</td>
            <td>${o.is_workday ? '근무' : '휴무'}</td><td>${o.is_workday ? `${esc(o.work_start)} ~ ${esc(o.work_end)}${o.work_end <= o.work_start ? ' (다음 날 종료)' : ''}` : '-'}</td>
            <td>${esc(o.note || '-')}</td>${canManage && ['manager','staff'].includes(staff.find((s) => s.id === o.user_id)?.role) && (S.me.role === 'owner' || staff.find((s) => s.id === o.user_id)?.role === 'staff')
              ? `<td class="num"><button class="btn ghost sm" data-override-edit="${o.id}">수정</button> <button class="btn ghost sm" data-override-delete="${o.id}">삭제</button></td>` : canManage ? '<td></td>' : ''}</tr>`).join('') || `<tr><td colspan="${canManage ? 6 : 5}" class="empty">등록된 날짜별 일정이 없습니다.</td></tr>`}</tbody>
        </table></div>
      </div>`;
    bindMonth();
    if (!canManage) return;
    $('#confirmHolidays').onclick = async () => {
      const year = S.month.slice(0, 4);
      if (!confirm(`${year}년 공휴일 목록을 검토하고 확인했나요?`)) return;
      try { await api('POST', `/api/holiday-years/${year}/confirm`); toast('올해 공휴일을 확인했습니다.'); render(); }
      catch (error) { toast(error.message, true); }
    };
    $('#addHoliday').onclick = () => modal('치과 휴무일 등록', `
      <label class="field"><span>날짜</span><input name="work_date" type="date" value="${todayStr()}" required /></label>
      <label class="field"><span>이름</span><input name="name" maxlength="80" placeholder="예: 공휴일 · 정기 휴무" required /></label>
      <label class="field"><span>메모 (선택)</span><input name="note" maxlength="200" /></label>`,
    async (body, close) => {
      await api('POST', '/api/holidays', body);
      close(); toast('휴무일을 저장했습니다.'); render();
    });
    const overrideForm = async (row) => {
      const eligible = staff.filter((s) => ['manager','staff'].includes(s.role) && (S.me.role === 'owner' || s.role === 'staff'));
      const initialId = row?.user_id || eligible[0]?.id;
      const initialDate = row?.work_date || todayStr();
      const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
      const weekly = async (userId) => (await api('GET', `/api/staff/${userId}/weekly-schedule`)).rows;
      let base = null;
      if (!row && initialId) {
        try { base = (await weekly(initialId)).find((d) => d.weekday === weekday(initialDate)); }
        catch { /* 수동 입력은 계속 허용합니다. */ }
      }
      const isWorkday = row ? row.is_workday !== 0 : base?.is_workday ?? true;
      modal(row ? '직원별 일정 수정' : '직원별 일정 등록', `
        <p class="sub-desc">기본 시간과 다른 날짜만 등록하세요. 직원과 날짜를 고르면 적용 중인 근무시간을 불러옵니다.</p>
        <label class="field"><span>직원</span><select name="user_id" id="overrideUser">${eligible.map((s) => `<option value="${s.id}" ${initialId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
        <label class="field"><span>날짜 (야간 근무는 시작 날짜)</span><input name="work_date" id="overrideDate" type="date" value="${esc(initialDate)}" required /></label>
        <label class="field"><span>근무 여부</span><select name="is_workday" id="overrideWorkday"><option value="1" ${isWorkday ? 'selected' : ''}>근무</option><option value="0" ${isWorkday ? '' : 'selected'}>휴무</option></select></label>
        <div class="row" id="overrideTimes">
          <label class="field"><span>출근시간</span><input name="work_start" type="time" value="${esc(row?.work_start || base?.work_start || S.settings.work_start || '09:00')}" required /></label>
          <label class="field"><span>퇴근시간</span><input name="work_end" type="time" value="${esc(row?.work_end || base?.work_end || S.settings.work_end || '18:00')}" required /></label>
        </div>
        <label class="field"><span>메모</span><input name="note" maxlength="200" value="${esc(row?.note || '')}" placeholder="교대 근무 · 휴무 사유" /></label>`,
      async (body, close) => {
        await api('POST', '/api/schedule-overrides', body);
        close(); toast('직원별 일정을 저장했습니다.'); render();
      });
      const host = $('#modal');
      const userInput = $('#overrideUser', host), dateInput = $('#overrideDate', host);
      const workdayInput = $('#overrideWorkday', host), times = $('#overrideTimes', host);
      const [startInput, endInput] = times.querySelectorAll('input');
      const toggleTimes = () => {
        const working = workdayInput.value === '1';
        times.hidden = !working;
        for (const input of [startInput, endInput]) { input.disabled = !working; input.required = working; }
      };
      let requestId = 0;
      const applyWeekly = async () => {
        const current = ++requestId, date = dateInput.value;
        if (!date || !userInput.value) return;
        try {
          const day = (await weekly(userInput.value)).find((d) => d.weekday === weekday(date));
          if (current !== requestId || !host.querySelector('#overrideUser') || !day) return;
          workdayInput.value = day.is_workday ? '1' : '0';
          if (day.work_start) startInput.value = day.work_start;
          if (day.work_end) endInput.value = day.work_end;
          toggleTimes();
        } catch { toast('기본 근무표를 불러오지 못했습니다. 시간을 직접 입력해 주세요.', true); }
      };
      userInput.onchange = dateInput.onchange = applyWeekly;
      workdayInput.onchange = () => { ++requestId; toggleTimes(); };
      startInput.oninput = endInput.oninput = () => { ++requestId; };
      toggleTimes();
    };
    $('#addOverride').onclick = () => overrideForm(null);
    $$('[data-override-edit]').forEach((button) => {
      button.onclick = () => overrideForm(data.overrides.find((o) => o.id === Number(button.dataset.overrideEdit)));
    });
    $$('[data-holiday-delete]').forEach((button) => {
      button.onclick = async () => {
        if (!confirm(`${button.dataset.holidayDelete} 휴무일을 삭제할까요?`)) return;
        try { await api('DELETE', `/api/holidays/${button.dataset.holidayDelete}`); toast('휴무일을 삭제했습니다.'); render(); }
        catch (error) { toast(error.message, true); }
      };
    });
    $$('[data-override-delete]').forEach((button) => {
      button.onclick = async () => {
        if (!confirm('직원별 날짜 일정을 삭제할까요?')) return;
        try { await api('DELETE', `/api/schedule-overrides/${button.dataset.overrideDelete}`); toast('일정을 삭제했습니다.'); render(); }
        catch (error) { toast(error.message, true); }
      };
    });
  },

  /* --------------------------- 지각 · 출퇴근 --------------------------- */
  async attendance(view) {
    setTitle('지각 · 출퇴근', '개인 QR을 스캔해 기록합니다. 대표원장과 실장의 수정 내용은 변경 이력에 남습니다.');
    const [rows, lateReviews, staff, settings, corrections] = await Promise.all([
      api('GET', `/api/attendance?month=${S.month}`),
      api('GET', `/api/late-reviews?month=${S.month}`),
      api('GET', '/api/staff'),
      canViewClinic() ? api('GET', '/api/settings') : Promise.resolve({}),
      api('GET', `/api/attendance-corrections?month=${S.month}`),
    ]);
    const isManager = canManageClinic();
    const today = todayStr();
    const nightDutyDay = [1, 4].includes(new Date(`${today}T00:00:00Z`).getUTCDay());
    const checkedInToday = rows.filter((r) => r.work_date === today && r.actual_in);
    const confirmedLate = lateReviews.filter((r) => r.status === 'approved' || r.status === 'recorded');
    view.innerHTML = `
      ${monthToolbar(`<button class="btn ghost" id="exportAttendance">이번 달 CSV</button>${isManager ? '<button class="btn" id="editBtn">근태 기록 입력 · 수정</button>' : ''}
        ${isManager && nightDutyDay && checkedInToday.length ? '<button class="btn ghost" id="nightDutyAttendance">오늘 야간진료 담당 지정</button>' : ''}
        ${!isDemoViewer() && ['staff','manager'].includes(S.me.role)
          ? '<button class="btn yellow" id="requestCorrection">출퇴근 누락·수정 신청</button>' : ''}`)}
      <div class="grid g3">
        ${tile('기록 건수', rows.length, '일')}
        ${tile('확정 지각 건수', confirmedLate.length, '회')}
        ${tile('확정 지각 누적', confirmedLate.reduce((a, r) => a + r.late_minutes, 0), '분')}
      </div>
      <div class="card">
        <div class="head"><h3>근태 기록</h3><div class="spacer"></div>
          <span style="color:#8a9099;font-size:13px">${S.month}${settings.late_grace_minutes ? ` · 유예 ${settings.late_grace_minutes}분 적용` : ''}</span></div>
        <p class="sub-desc">대표원장 또는 실장이 수정하면 누가 무엇을 바꿨는지 변경 이력에 남습니다.</p>
        <div class="table-wrap"><table>
          <thead><tr><th>날짜</th><th>직원</th><th>예정 출근</th><th>실제 출근</th><th>점심 시작</th><th>점심 종료</th><th>퇴근</th><th>야간진료</th><th class="num">지각</th><th>사유</th><th>수정자</th>${isManager ? '<th class="num">관리</th>' : ''}</tr></thead>
          <tbody>${rows.map((a) => `<tr>
            <td>${esc(a.work_date)}</td><td>${esc(a.name)}</td><td>${esc(a.scheduled_in || '-')}</td>
            <td>${esc(a.actual_in || '-')}${a.actual_in_at && koreaDate(new Date(a.actual_in_at)) !== a.work_date ? ' (다음 날)' : ''}</td>
            <td>${esc(a.lunch_start || '-')}</td><td>${esc(a.lunch_end || '-')}</td>
            <td>${esc(a.actual_out || '-')}${a.actual_out_at && koreaDate(new Date(a.actual_out_at)) !== a.work_date ? ' (다음 날)' : ''}</td>
            <td>${a.night_duty ? '담당' : '-'}</td>
            <td class="num">${a.excused ? '<span class="tag canceled">예외</span>' : a.late_minutes > 0 ? `<b style="color:#c53030">${a.late_minutes}분</b>` : '-'}</td>
            <td>${esc(a.late_reason || a.note || '-')}</td>
            <td>${esc(a.editor || '-')}</td>
            ${isManager ? `<td class="num">${['manager','staff'].includes(staff.find((s) => s.id === a.user_id)?.role) ? `<button class="btn ghost sm" data-att='${esc(JSON.stringify({ user_id: a.user_id, work_date: a.work_date, scheduled_in: a.scheduled_in, actual_in: a.actual_in, lunch_start: a.lunch_start, lunch_end: a.lunch_end, actual_out: a.actual_out, late_reason: a.late_reason, excused: a.excused, note: a.note }))}'>수정</button>` : '-'}</td>` : ''}
          </tr>`).join('') || `<tr><td colspan="${isManager ? 12 : 11}" class="empty">기록이 없습니다.</td></tr>`}</tbody>
        </table></div>
      </div>
      <div class="card">
        <div class="head"><h3>지각 확인</h3><div class="spacer"></div><span>${S.month}</span></div>
        <p class="sub-desc">실장이 확인한 뒤 대표원장이 지각을 확정하거나 예외 처리합니다. 실장 본인은 대표원장이 확인합니다.</p>
        <div class="table-wrap"><table>
          <thead><tr><th>날짜</th><th>직원</th><th>지각</th><th>사유</th><th>상태</th><th>확인자</th><th class="num">처리</th></tr></thead>
          <tbody>${lateReviews.map((r) => `<tr>
            <td>${esc(r.work_date)}</td><td>${esc(r.name)}</td><td>${r.late_minutes}분</td>
            <td>${esc(r.late_reason || r.attendance_note || '-')}</td>
            <td>${r.status === 'pending' ? r.approval_path === 'owner_only' ? '대표원장 확인 대기'
              : r.manager_confirmed_by ? '대표원장 최종 대기' : '실장 확인 대기'
              : r.status === 'rejected' ? '예외 처리' : r.status === 'recorded' ? '확인 불필요 · 기록' : '지각 확정'}</td>
            <td>${esc(r.manager_name || '-')}${r.final_name ? ` → ${esc(r.final_name)}` : ''}</td>
            <td class="num">${lateReviewButtons(r)}</td>
          </tr>`).join('') || '<tr><td colspan="7" class="empty">지각 기록이 없습니다.</td></tr>'}</tbody>
        </table></div>
      </div>
      <div class="card">
        <div class="head"><h3>출퇴근 누락·수정 신청</h3><div class="spacer"></div><span>${S.month}</span></div>
        <div class="table-wrap"><table>
          <thead><tr><th>날짜</th><th>직원</th><th>신청 출근</th><th>신청 점심 시작</th><th>신청 점심 종료</th><th>신청 퇴근</th><th>사유</th><th>상태</th><th class="num">처리</th></tr></thead>
          <tbody>${corrections.map((r) => {
            const canManagerDecide = S.me.role === 'manager' && r.role === 'staff' &&
              r.status === 'pending' && !r.manager_confirmed_at;
            const canOwnerDecide = S.me.role === 'owner' && r.status === 'pending' &&
              (r.approval_path === 'owner_only' || Boolean(r.manager_confirmed_at));
            const status = r.status === 'pending'
              ? r.approval_path === 'owner_only' ? '대표원장 확인 대기'
                : r.manager_confirmed_at ? '대표원장 최종 대기' : '실장 확인 대기'
              : STATUS_NAME[r.status] || r.status;
            return `<tr><td>${esc(r.work_date)}</td><td>${esc(r.name)}</td>
              <td>${esc(r.requested_in)}</td><td>${esc(r.requested_lunch_start || '-')}</td>
              <td>${esc(r.requested_lunch_end || '-')}</td><td>${esc(r.requested_out || '-')}</td>
              <td>${esc(r.reason)}</td><td>${esc(status)}</td><td class="num">
              ${canManagerDecide || canOwnerDecide ? `<button class="btn ok sm" data-correction-decide="${r.id}" data-status="approved">${canManagerDecide ? '실장 확인' : '최종 승인'}</button>
                <button class="btn ghost sm" data-correction-decide="${r.id}" data-status="rejected">반려</button>` : ''}
              ${r.status === 'pending' && String(r.user_id) === String(S.me.id)
                ? `<button class="btn ghost sm" data-correction-cancel="${r.id}">취소</button>` : ''}
              </td></tr>`;
          }).join('') || '<tr><td colspan="9" class="empty">신청 내역이 없습니다.</td></tr>'}</tbody>
        </table></div>
      </div>`;
    bindMonth();
    bindLateReview();
    if ($('#nightDutyAttendance')) $('#nightDutyAttendance').onclick = () => nightDutyForm(today, checkedInToday);
    $('#exportAttendance').onclick = () => downloadHrCsv(`닥터배치과-출퇴근-${S.month}`,
      ['날짜', '직원', '예정 출근', '실제 출근', '점심 시작', '점심 종료', '퇴근', '야간진료', '지각(분)', '지각 사유', '예외 처리', '메모', '수정자'],
      rows.map((a) => [a.work_date, a.name, a.scheduled_in, a.actual_in, a.lunch_start, a.lunch_end, a.actual_out, a.night_duty ? '담당' : '',
        a.late_minutes, a.late_reason, a.excused ? '예' : '아니요', a.note, a.editor]));
    if (isManager) {
      $('#editBtn').onclick = () => attendanceForm(staff, null);
      $$('[data-att]').forEach((b) => { b.onclick = () => attendanceForm(staff, JSON.parse(b.dataset.att)); });
    }
    if ($('#requestCorrection')) $('#requestCorrection').onclick = () => {
      modal('출퇴근 누락·수정 신청', `
      <p class="sub-desc">본인의 출퇴근 시각을 신청합니다. ${S.me.role === 'manager' ? '대표원장이 승인합니다.' : '실장 확인 후 대표원장이 최종 승인합니다.'}</p>
      <label class="field"><span>날짜</span><input name="work_date" id="correctionDate" type="date" value="${todayStr()}" required /></label>
      <div class="row">
        <label class="field"><span>출근 시각</span><input name="actual_in" type="time" required /></label>
        <label class="field"><span>퇴근 시각 (선택)</span><input name="actual_out" type="time" /></label>
      </div>
      <div class="row">
        <label class="field"><span>점심 시작 (선택)</span><input name="lunch_start" type="time" /></label>
        <label class="field"><span>점심 종료 (선택)</span><input name="lunch_end" type="time" /></label>
      </div>
      <p class="sub-desc">점심시간 근무를 신청하려면 시작과 종료를 모두 입력하세요.</p>
      <label class="field"><span>수정 사유</span><textarea name="reason" maxlength="500" required></textarea></label>`,
    async (body, close) => {
      await api('POST', '/api/attendance-corrections', body);
      close(); toast('출퇴근 수정 신청을 접수했습니다.'); render();
    });
      const host = $('#modal');
      let requestId = 0;
      const fillCurrent = async () => {
        const currentRequest = ++requestId;
        const date = $('#correctionDate', host).value;
        if (!date) return;
        const records = date.slice(0, 7) === S.month ? rows
          : await api('GET', `/api/attendance?month=${date.slice(0, 7)}`);
        if (currentRequest !== requestId) return;
        const current = records.find((r) => r.work_date === date && String(r.user_id) === String(S.me.id));
        for (const [name, field] of [['actual_in', 'actual_in'], ['actual_out', 'actual_out'],
          ['lunch_start', 'lunch_start'], ['lunch_end', 'lunch_end']]) {
          host.querySelector(`[name="${name}"]`).value = current?.[field] || '';
        }
      };
      $('#correctionDate', host).onchange = () => fillCurrent().catch((error) => toast(error.message, true));
      fillCurrent().catch((error) => toast(error.message, true));
    };
    $$('[data-correction-decide]').forEach((button) => {
      button.onclick = async () => {
        const status = button.dataset.status;
        if (!confirm(`출퇴근 수정 신청을 ${status === 'approved' ? '확인·승인' : '반려'}할까요?`)) return;
        try {
          const result = await api('POST', `/api/attendance-corrections/${button.dataset.correctionDecide}/decide`, {status});
          toast(result.stage === 'pending_owner' ? '실장 확인을 마쳤습니다. 대표원장 최종 승인을 기다립니다.'
            : status === 'approved' ? '출퇴근 기록을 수정했습니다.' : '신청을 반려했습니다.');
          render();
        } catch (error) { toast(error.message, true); }
      };
    });
    $$('[data-correction-cancel]').forEach((button) => {
      button.onclick = async () => {
        if (!confirm('출퇴근 수정 신청을 취소할까요?')) return;
        try {
          await api('POST', `/api/attendance-corrections/${button.dataset.correctionCancel}/cancel`);
          toast('신청을 취소했습니다.'); render();
        } catch (error) { toast(error.message, true); }
      };
    });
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
  if (isDemoViewer()) return '-';
  if (r.role === 'owner' || r.role === 'director') return '-';
  const out = [];
  const managerStep = S.me.role === 'manager' && r.approval_path === 'two_stage' &&
    !r.manager_confirmed_by && String(r.user_id) !== String(S.me.id);
  const ownerStep = S.me.role === 'owner' && String(r.user_id) !== String(S.me.id) &&
    (r.approval_path === 'owner_only' || Boolean(r.manager_confirmed_by));
  const canDecide = managerStep || ownerStep;
  if (r.status === 'pending' && canDecide) {
    const label = managerStep ? '실장 확인' : kind === 'overtime' ? '최종 확정' : '최종 승인';
    out.push(`<button class="btn ok sm" data-dec="approved" data-kind="${kind}" data-id="${r.id}">${label}</button>`);
    if (ownerStep)
      out.push(`<button class="btn bad sm" data-dec="rejected" data-kind="${kind}" data-id="${r.id}">반려</button>`);
  }
  if (r.status === 'pending' && String(r.user_id) === String(S.me.id)) {
    out.push(`<button class="btn ghost sm" data-cancel="${kind}:${r.id}">취소</button>`);
  }
  return out.join(' ') || '-';
}

function compTimeActionButtons(r) {
  if (isDemoViewer()) return '-';
  const managerStep = S.me.role === 'manager' && r.approval_path === 'two_stage' &&
    !r.manager_confirmed_at && r.user_id !== S.me.id;
  const ownerStep = S.me.role === 'owner' && r.user_id !== S.me.id &&
    (r.approval_path === 'owner_only' || Boolean(r.manager_confirmed_at));
  const buttons = [];
  if (r.status === 'pending' && (managerStep || ownerStep)) {
    buttons.push(`<button class="btn ok sm" data-comp-decide="${r.id}" data-comp-status="approved">${managerStep ? '실장 확인' : '최종 승인'}</button>`);
    if (ownerStep) buttons.push(`<button class="btn bad sm" data-comp-decide="${r.id}" data-comp-status="rejected">반려</button>`);
  }
  if (['pending', 'approved'].includes(r.status) &&
      (r.user_id === S.me.id || S.me.role === 'owner'))
    buttons.push(`<button class="btn ghost sm" data-comp-cancel="${r.id}">취소</button>`);
  return buttons.join(' ') || '-';
}

function lateReviewButtons(r) {
  if (isDemoViewer() || r.status !== 'pending') return '-';
  if (r.role === 'owner' || r.role === 'director') return '-';
  const manager = S.me.role === 'manager' && r.approval_path === 'two_stage' && !r.manager_confirmed_by;
  const owner = S.me.role === 'owner' &&
    (r.approval_path === 'owner_only' || Boolean(r.manager_confirmed_by));
  if (manager) return `<button class="btn ok sm" data-late-dec="approved" data-attendance-id="${r.attendance_id}">실장 확인</button>`;
  if (owner) return `<button class="btn ok sm" data-late-dec="approved" data-attendance-id="${r.attendance_id}">지각 확정</button> <button class="btn ghost sm" data-late-dec="rejected" data-attendance-id="${r.attendance_id}">예외 처리</button>`;
  return '-';
}

function bindLateReview() {
  $$('[data-late-dec]').forEach((button) => {
    button.onclick = async () => {
      try {
        const result = await api('POST', `/api/late-reviews/${button.dataset.attendanceId}/decide`,
          { status: button.dataset.lateDec });
        toast(result.status === 'manager_confirmed' || result.stage === 'pending_owner'
          ? '실장 확인을 마쳤습니다.'
          : button.dataset.lateDec === 'approved' ? '지각을 확정했습니다.' : '예외 처리했습니다.');
        render();
      } catch (error) { toast(error.message, true); }
    };
  });
}

function bindDecide() {
  $$('[data-dec]').forEach((b) => {
    b.onclick = async () => {
      try {
        const result = await api('POST', `/api/${b.dataset.kind}/${b.dataset.id}/decide`, { status: b.dataset.dec });
        toast(result.status === 'manager_confirmed' || result.stage === 'pending_owner'
          ? '실장 확인을 마쳤습니다. 대표원장 최종 확정을 기다립니다.'
          : b.dataset.dec === 'approved' ? '승인했습니다.' : '반려했습니다.');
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

function nightDutyForm(date, checkedInRows) {
  if (!checkedInRows.length) { toast('오늘 출근한 직원이 없습니다.', true); return; }
  modal(`${date} 야간진료 담당`, `
    <p class="sub-desc">오늘 출근한 직원 중 21:00까지 근무하는 사람을 선택하세요. 선택하지 않은 직원은 기존 근무 기준을 따릅니다.</p>
    <fieldset class="field"><legend>야간진료 담당 직원</legend>
      ${checkedInRows.map((row) => `<label style="display:flex;align-items:center;gap:8px;margin:8px 0">
        <input type="checkbox" name="night-duty" value="${Number(row.user_id)}" style="width:18px" ${row.night_duty ? 'checked' : ''} />
        ${esc(row.name)} · 출근 ${esc(row.actual_in)}</label>`).join('')}
    </fieldset>`,
  async (_data, close) => {
    const userIds = $$('input[name="night-duty"]:checked', $('#modal')).map((el) => Number(el.value));
    await api('POST', '/api/attendance/night-duty', { work_date: date, user_ids: userIds });
    close(); toast(`야간진료 담당 ${userIds.length}명을 저장했습니다.`); render();
  });
}

async function weeklyScheduleForm(u) {
  if (!u) return;
  try {
    const schedule = await api('GET', `/api/staff/${u.id}/weekly-schedule`);
    modal(`${u.name} 요일 근무표`, `
      <p class="sub-desc">기본 근무시간과 다른 요일이 반복될 때만 설정하세요. 휴무 요일은 체크를 해제합니다. 종료 시간이 시작 시간보다 빠르면 다음 날 퇴근으로 계산합니다.</p>
      ${WEEKDAYS.map(([day, label]) => {
        const row = schedule.rows.find((item) => item.weekday === day);
        return `<div class="row" style="align-items:center">
          <label class="field" style="min-width:75px"><span>${label}요일</span><input name="wd-${day}" type="checkbox" ${row?.is_workday ? 'checked' : ''} /></label>
          <label class="field"><span>출근</span><input name="start-${day}" type="time" value="${esc(row?.work_start || '')}" /></label>
          <label class="field"><span>퇴근</span><input name="end-${day}" type="time" value="${esc(row?.work_end || '')}" /></label>
        </div>`;
      }).join('')}`,
    async (data, close) => {
      const rows = WEEKDAYS.map(([weekday]) => ({
        weekday, is_workday: Boolean(data[`wd-${weekday}`]),
        work_start: data[`start-${weekday}`] || null,
        work_end: data[`end-${weekday}`] || null,
      }));
      await api('PUT', `/api/staff/${u.id}/weekly-schedule`, { rows });
      close(); toast(`${u.name} 직원의 요일 근무표를 저장했습니다.`); render();
    });
  } catch (error) { toast(error.message, true); }
}

function copyWeeklyScheduleForm(activeStaff, isOwner) {
  const sources = activeStaff.filter((u) => u.schedule_configured);
  const targets = activeStaff.filter((u) => isOwner || u.role === 'staff');
  if (!sources.length) { toast('먼저 직원 한 명의 요일 근무표를 설정해 주세요.', true); return; }
  if (!targets.some((u) => u.id !== sources[0].id)) {
    toast('근무표를 복사할 대상 직원이 없습니다.', true); return;
  }
  modal('근무표 일괄 적용', `
    <p class="sub-desc">설정된 직원의 월~일 근무표를 선택한 직원에게 복사합니다. 기존 요일 근무표는 덮어쓰며 날짜별 일정은 유지됩니다.</p>
    <label class="field"><span>복사할 근무표</span><select name="source_user_id" id="bulkSource" required>
      ${sources.map((u) => `<option value="${u.id}">${esc(u.name)} · ${ROLE_NAME[u.role]}</option>`).join('')}
    </select></label>
    <fieldset class="field"><legend>적용할 직원</legend>
      ${targets.map((u) => `<label style="display:flex;align-items:center;gap:8px;margin:8px 0">
        <input type="checkbox" name="bulk-target" value="${u.id}" style="width:18px" />
        ${esc(u.name)} · ${ROLE_NAME[u.role]}${u.schedule_configured ? ' · 기존 근무표 있음' : ''}</label>`).join('')}
    </fieldset>`,
  async (data, close) => {
    const sourceId = Number(data.source_user_id);
    const targetIds = $$('input[name="bulk-target"]:checked', $('#modal')).map((el) => Number(el.value));
    if (!targetIds.length) throw new Error('적용할 직원을 선택하세요.');
    const overwrite = targets.filter((u) => targetIds.includes(u.id) && u.schedule_configured).length;
    if (!confirm(`${targetIds.length}명에게 근무표를 적용할까요?${overwrite ? ` 기존 근무표 ${overwrite}건을 덮어씁니다.` : ''}`)) return;
    const result = await api('POST', '/api/weekly-schedules/bulk',
      { source_user_id: sourceId, target_user_ids: targetIds });
    close(); toast(`근무표 ${result.updated}명 적용${result.unchanged ? ` · ${result.unchanged}명 변경 없음` : ''}`); render();
  });
  const source = $('#bulkSource', $('#modal'));
  const syncTargets = () => {
    $$('input[name="bulk-target"]', $('#modal')).forEach((el) => {
      el.disabled = Number(el.value) === Number(source.value);
      if (el.disabled) el.checked = false;
    });
  };
  source.onchange = syncTargets;
  syncTargets();
}

function staffForm(u) {
  const isOwner = S.me.role === 'owner';
  if (u?.role === 'director') {
    if (!isOwner) return;
    return modal(`${u.name} 권한 변경`, `
      <p class="sub-desc">기존 원장 계정의 기록은 보관됩니다. 근태 관리 대상에 포함하려면 새 권한을 선택하세요.</p>
      <label class="field"><span>새 권한</span><select name="role" required>
        <option value="" selected disabled>권한 선택</option>
        ${['owner','manager','staff'].map((role) => `<option value="${role}">${ROLE_NAME[role]}</option>`).join('')}
      </select></label>`,
    async (data, close) => {
      await api('PUT', `/api/staff/${u.id}`, { role: data.role });
      close(); toast('권한을 변경했습니다.'); render();
    });
  }
  const days = String(u ? u.work_days : S.settings.work_days || '1,2,3,4,5').split(',').map((s) => s.trim());
  const roles = isOwner ? ['owner', 'manager', 'staff'] : ['staff'];

  modal(u ? `${u.name} 정보 수정` : '직원 등록', `
    ${u ? '' : `
    <div class="row">
      <label class="field"><span>로그인 아이디 (영문·숫자 3~20자)</span><input name="username" required placeholder="예: hong" pattern="[a-zA-Z0-9_]{3,20}" /></label>
      <label class="field"><span>초기 비밀번호 (8자 이상)</span><input name="password" type="password" required minlength="8" autocomplete="new-password" /></label>
    </div>
    <div class="note" style="margin:-4px 0 16px">
      등록하면 <b>바로 로그인할 수 있는 계정</b>이 만들어집니다. 첫 로그인 후 본인이 비밀번호를 바꾸도록 안내해 주세요.
    </div>`}
    <div class="row">
      <label class="field"><span>이름</span><input name="name" value="${u ? esc(u.name) : ''}" required placeholder="예: 홍길동" /></label>
      <label class="field"><span>직책</span><input name="position" value="${u ? esc(u.position) : ''}" placeholder="치과위생사 / 간호조무사 / 데스크" list="posList" />
        <datalist id="posList">
          <option value="대표원장"></option><option value="실장"></option>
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
    ${u?.role === 'owner' ? '' : `<label class="field"><span>근무요일</span>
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
      ${u ? '' : `<label class="field"><span>올해 지급 연차 (일)</span><input name="annual_total" type="number" step="0.01" min="0" max="365" value="${esc(S.settings.annual_default || 15)}" required /></label>`}
    </div>`}`,
    async (data, close) => {
      if (u?.role !== 'owner') {
        const wd = $$('input[name="wd"]:checked').map((i) => i.value);
        if (!wd.length) throw new Error('근무요일을 하나 이상 선택하세요.');
        data.work_days = wd.join(',');
        delete data.wd;
      }
      if (!isOwner) delete data.role;
      if (u) await api('PUT', `/api/staff/${u.id}`, data);
      else await api('POST', '/api/staff', data);
      close();
      toast(u ? '직원 정보를 수정했습니다.' : `${data.name} 직원을 등록했습니다.`);
      await render();
    });
}

function entitlementForm(u) {
  if (!u) return;
  const year = todayStr().slice(0, 4);
  modal(`${u.name} 연차 지급 확인`, `
    <p class="sub-desc">직원별 지급일수를 연도마다 확인해 저장합니다. 이전 연도의 지급 기록은 유지됩니다.</p>
    <div class="row">
      <label class="field"><span>연도</span><input name="year" type="number" min="2000" max="2100" step="1" value="${year}" required /></label>
      <label class="field"><span>지급 연차 (일)</span><input name="days" type="number" min="0" max="365" step="0.01" value="${u.leave.confirmed ? u.leave.total : u.annual_total}" required /></label>
    </div>
    <p class="sub-desc" id="entitlementStatus">${u.leave.confirmed ? `올해 ${u.leave.total}일 확인됨 · 사용 ${u.leave.used}일` : '올해 지급일수 확인이 필요합니다.'}</p>`,
  async (data, close) => {
    await api('PUT', `/api/staff/${u.id}/leave-entitlements/${data.year}`, { days: data.days });
    close();
    toast(`${u.name} 직원의 ${data.year}년 연차 지급일수를 저장했습니다.`);
    render();
  });
  const yearInput = $('#modal input[name="year"]');
  yearInput.onchange = async () => {
    try {
      const summary = await api('GET', `/api/staff/${u.id}/leave-entitlements/${yearInput.value}`);
      $('#modal input[name="days"]').value = summary.confirmed ? summary.total : u.annual_total;
      $('#entitlementStatus').textContent = summary.confirmed
        ? `${summary.year}년 ${summary.total}일 확인됨 · 사용 ${summary.used}일`
        : `${summary.year}년 지급일수 확인이 필요합니다. 사용 기록 ${summary.used}일`;
    } catch (error) { toast(error.message, true); }
  };
}

async function showStaffBadge(u) {
  if (!u || u.id !== S.me?.id || !['manager', 'staff'].includes(S.me.role)) return;
  let badge;
  try { badge = await api('GET', `/api/staff/${u.id}/badge`); }
  catch (err) { toast(err.message, true); return; }

  const close = modal(`${u.name} 내 출퇴근 QR`, `
    <div class="badge-panel">
      <img id="badgeImage" alt="${esc(u.name)} 출퇴근 QR 코드" />
      <p><b>${esc(u.name)}</b>님의 QR은 잠시 후 자동으로 바뀝니다.</p>
      <p class="badge-issued" id="badgeIssued"></p>
    </div>
    <div class="note badge-note">본인 휴대폰에서 이 화면을 열어 치과 스캐너에 보여 주세요. 스캔할 때 화면의 이름과 실제 직원을 함께 확인하세요. QR 화면을 다른 사람에게 전달하지 마세요.</div>
    <div class="badge-actions">
      <button type="button" class="btn ghost" id="badgeRefresh">지금 새로고침</button>
      <button type="button" class="btn ghost" id="badgeClose">닫기</button>
    </div>`, () => {});
  $('.modal-actions').style.display = 'none';

  const image = $('#badgeImage');
  const issued = $('#badgeIssued');
  const refreshButton = $('#badgeRefresh');
  let refreshTimer, countdownTimer, refreshing = false;
  const live = () => image.isConnected && S.me?.id === u.id;
  const stop = () => { clearTimeout(refreshTimer); clearInterval(countdownTimer); observer.disconnect(); };
  const observer = new MutationObserver(() => { if (!live()) stop(); });
  observer.observe($('#modal'), { childList: true, subtree: true });
  const closeBadge = () => { stop(); close(); };
  $('#badgeClose').onclick = closeBadge;
  const setBadge = (next) => {
    badge = next;
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(next.svg)}`;
    image.hidden = false;
  };
  const nextRefreshDelay = () => Math.max(1000, Math.min(15000,
    new Date(badge.expires_at).getTime() - Date.now() - 5000));
  setBadge(badge);
  const updateCountdown = () => {
    if (!live()) return stop();
    const seconds = Math.max(0, Math.ceil((new Date(badge.expires_at).getTime() - Date.now()) / 1000));
    issued.textContent = seconds ? `남은 시간 ${seconds}초 · 자동 갱신됩니다` : 'QR이 만료되었습니다. 새 QR을 불러오는 중입니다.';
    image.hidden = seconds === 0;
  };
  const refresh = async () => {
    if (!live() || refreshing) return;
    refreshing = true;
    refreshButton.disabled = true;
    try {
      const next = await api('GET', `/api/staff/${u.id}/badge`);
      if (!live()) return;
      setBadge(next);
      updateCountdown();
      refreshTimer = setTimeout(refresh, nextRefreshDelay());
    } catch (err) {
      if (live()) {
        image.hidden = true;
        issued.textContent = 'QR을 불러오지 못했습니다. 다시 시도해 주세요.';
        refreshTimer = setTimeout(refresh, 5000);
      }
    } finally {
      refreshing = false;
      if (live()) refreshButton.disabled = false;
    }
  };
  refreshButton.onclick = () => {
    clearTimeout(refreshTimer);
    refresh();
  };
  countdownTimer = setInterval(updateCountdown, 1000);
  updateCountdown();
  refreshTimer = setTimeout(refresh, nextRefreshDelay());
  return closeBadge;
}

function attendanceForm(staff, a) {
  modal(a ? '근태 기록 수정' : '근태 기록 입력', `
    <div class="row">
      <label class="field"><span>직원</span><select name="user_id">
        ${staff.filter((s) => ['manager','staff'].includes(s.role)).map((s) => `<option value="${s.id}" ${a && a.user_id === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
      </select></label>
      <label class="field"><span>날짜</span><input name="work_date" type="date" value="${a ? a.work_date : todayStr()}" required /></label>
    </div>
    <div class="row">
      <label class="field"><span>예정 출근</span><input name="scheduled_in" type="time" value="${a ? a.scheduled_in : ''}" /></label>
      <label class="field"><span>실제 출근</span><input name="actual_in" type="time" value="${a && a.actual_in ? a.actual_in : ''}" /></label>
      <label class="field"><span>퇴근</span><input name="actual_out" type="time" value="${a && a.actual_out ? a.actual_out : ''}" /></label>
    </div>
    <div class="row">
      <label class="field"><span>점심 시작</span><input name="lunch_start" type="time" value="${a && a.lunch_start ? a.lunch_start : ''}" /></label>
      <label class="field"><span>점심 종료</span><input name="lunch_end" type="time" value="${a && a.lunch_end ? a.lunch_end : ''}" /></label>
    </div>
    <p class="sub-desc">점심시간 근무 기록은 두 시각을 함께 입력해야 합니다.</p>
    <label class="field"><span>지각 사유</span><input name="late_reason" value="${a ? esc(a.late_reason) : ''}" placeholder="예: 대중교통 지연" /></label>
    <label class="field"><span>메모</span><input name="note" value="${a ? esc(a.note || '') : ''}" /></label>
    <div class="note">지각 예외 처리는 실장 확인 후 대표원장이 최종 반려할 때 반영됩니다.</div>`,
    async (data, close) => {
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
    if (S.me.must_change_password) { renderRequiredPasswordChange(); return; }
    try { const mine = await api('GET', '/api/staff'); const row = mine.find((r) => r.id === S.me.id); if (row) S.myRemain = row.leave.remain; } catch {}
    S.settings = !canViewClinic()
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
