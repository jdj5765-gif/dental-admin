'use strict';

const TOKEN_KEY = 'dental_scanner_token';
const setupSection = document.getElementById('setupSection');
const setupNotice = document.getElementById('setupNotice');
const workSection = document.getElementById('workSection');
const stationStatus = document.getElementById('stationStatus');
const cameraButton = document.getElementById('cameraButton');
const cameraFacing = document.getElementById('cameraFacing');
const cameraRearmButton = document.getElementById('cameraRearmButton');
const cameraNotice = document.getElementById('cameraNotice');
const cameraViewport = document.getElementById('cameraViewport');
const scanResult = document.getElementById('scanResult');
let scannerToken = localStorage.getItem(TOKEN_KEY) || '';
let camera = null;
let cameraStarted = false;
let busy = false;
let cameraBlockedCode = '';
const recentCodes = new Map();

async function request(path, body, authorization) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(authorization ? { Authorization: authorization } : {}) },
    body: JSON.stringify(body || {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || '요청에 실패했습니다.');
    error.status = response.status;
    throw error;
  }
  return data;
}

function setResult(message, detail = '', kind = '') {
  scanResult.className = `scan-result ${kind}`;
  scanResult.replaceChildren();
  const primary = document.createElement('span');
  primary.textContent = message;
  scanResult.append(primary);
  if (detail) {
    const secondary = document.createElement('small');
    secondary.textContent = detail;
    primary.append(secondary);
  }
}

function showMode() {
  const connected = Boolean(scannerToken);
  setupSection.hidden = connected;
  workSection.hidden = !connected;
  stationStatus.textContent = connected ? '스캔 기기 연결됨' : '기기 연결 전';
  stationStatus.classList.toggle('ready', connected);
}

async function stopCamera() {
  if (!camera || !cameraStarted) return;
  try { await camera.stop(); } catch { /* 페이지를 닫는 중이면 이미 멈췄을 수 있습니다. */ }
  cameraStarted = false;
  cameraButton.textContent = '카메라 켜기';
}

async function startCamera() {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    cameraNotice.textContent = '이 주소에서는 카메라를 켤 수 없습니다. 갤럭시에서는 HTTPS 주소로 접속해 주세요.';
    return;
  }
  if (typeof Html5Qrcode !== 'function') {
    cameraNotice.textContent = 'QR 스캔 프로그램을 불러오지 못했습니다. 서버에 패키지가 설치됐는지 확인해 주세요.';
    return;
  }
  cameraButton.disabled = true;
  cameraNotice.textContent = '';
  try {
    if (!camera) {
      cameraViewport.textContent = '';
      camera = new Html5Qrcode('cameraViewport', {
        formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE], verbose: false,
      });
    }
    cameraViewport.classList.toggle('selfie', cameraFacing.value === 'user');
    await camera.start({ facingMode: cameraFacing.value }, { fps: 10, qrbox: 220 },
      (code) => submitCode(code), () => {});
    cameraStarted = true;
    cameraButton.textContent = '카메라 끄기';
    cameraNotice.textContent = `${cameraFacing.value === 'user' ? '전면' : '후면'} 카메라에 직원 QR을 맞춰 주세요.`;
  } catch (error) {
    cameraNotice.textContent = `카메라를 시작하지 못했습니다. 브라우저의 카메라 권한을 확인해 주세요. (${error.message || error})`;
  } finally {
    cameraButton.disabled = false;
  }
}

async function submitCode(raw) {
  const code = String(raw || '').trim();
  if (!code || code.length > 512 || busy || !scannerToken) return;
  if (code === cameraBlockedCode) return;
  const now = Date.now();
  const blockedUntil = recentCodes.get(code) || 0;
  if (blockedUntil > now) return;
  busy = true;
  recentCodes.set(code, now + 5000);
  setResult('기록 중…');
  try {
    const result = await request('/api/attendance/scan', { code }, `Scanner ${scannerToken}`);
    recentCodes.set(code, Date.now() + 120000);
    cameraBlockedCode = code;
    cameraRearmButton.hidden = false;
    const action = ({ 'check-in': '출근', 'lunch-start': '점심 시작',
      'lunch-end': '점심 종료', 'check-out': '퇴근' })[result.action] || '기록';
    setResult(`${result.name}님 ${action} 완료`, `${result.date} ${result.time}`, 'success');
    if (navigator.vibrate) navigator.vibrate(120);
  } catch (error) {
    if (error.status === 401) {
      await stopCamera();
      scannerToken = '';
      localStorage.removeItem(TOKEN_KEY);
      cameraBlockedCode = '';
      cameraRearmButton.hidden = true;
      showMode();
      setupNotice.textContent = '기기 연결이 만료되었습니다. 대표원장 또는 실장 계정으로 다시 연결해 주세요.';
    } else {
      setResult('기록하지 못했습니다.', error.message, 'error');
    }
  } finally {
    busy = false;
    for (const [key, expiry] of recentCodes) if (expiry < Date.now()) recentCodes.delete(key);
  }
}

document.getElementById('setupForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button');
  const username = form.elements.username.value.trim();
  const password = form.elements.password.value;
  button.disabled = true;
  button.textContent = '연결 중…';
  let adminToken = '';
  try {
    const login = await request('/api/login', { username, password });
    adminToken = login.token;
    const session = await request('/api/scanner/session', {}, `Bearer ${adminToken}`);
    scannerToken = session.token;
    localStorage.setItem(TOKEN_KEY, scannerToken);
    form.reset();
    showMode();
    setupNotice.textContent = '';
    setResult('스캔 준비 완료', '출근 → 점심 시작 → 점심 종료 → 퇴근 순서로 QR을 읽어 주세요.');
  } catch (error) {
    form.querySelector('input[name="password"]').value = '';
    setupNotice.textContent = error.message;
  } finally {
    if (adminToken) {
      try { await request('/api/logout', {}, `Bearer ${adminToken}`); } catch { /* 연결용 로그인 토큰은 저장하지 않습니다. */ }
    }
    button.disabled = false;
    button.textContent = '기기 연결하기';
  }
});

cameraButton.addEventListener('click', async () => {
  if (cameraStarted) await stopCamera();
  else await startCamera();
});

cameraFacing.addEventListener('change', async () => {
  if (!cameraStarted) return;
  cameraFacing.disabled = true;
  try {
    await stopCamera();
    await startCamera();
  } finally {
    cameraFacing.disabled = false;
  }
});

cameraRearmButton.addEventListener('click', () => {
  cameraBlockedCode = '';
  cameraRearmButton.hidden = true;
  setResult('같은 QR 재스캔 허용', '연속 기록 간격이 2분 미만이면 서버에서 중복 기록을 거부합니다.');
});

document.getElementById('disconnectButton').addEventListener('click', async () => {
  if (!confirm('이 기기의 출퇴근 스캔 연결을 해제할까요?')) return;
  try {
    await request('/api/scanner/logout', {}, `Scanner ${scannerToken}`);
    await stopCamera();
    scannerToken = '';
    localStorage.removeItem(TOKEN_KEY);
    cameraBlockedCode = '';
    cameraRearmButton.hidden = true;
    showMode();
  } catch (error) {
    setResult('연결을 해제하지 못했습니다.', error.message, 'error');
  }
});

if (!window.isSecureContext) {
  cameraNotice.textContent = '갤럭시 카메라는 HTTPS 주소에서만 사용할 수 있습니다.';
  cameraButton.disabled = true;
}
showMode();
