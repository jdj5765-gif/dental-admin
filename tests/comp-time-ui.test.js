'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('early departure shows exact-minute credit and approval steps', async () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const script = source.replace(/if \(S\.token\) boot\(\); else renderLogin\(\);\s*$/,
    'globalThis.__app = { S, PAGES, compTimeActionButtons };');
  assert.notEqual(script, source);
  const elements = new Map();
  const element = (selector) => {
    if (!elements.has(selector)) elements.set(selector, {
      innerHTML: '', textContent: '', onclick: null, onchange: null,
      querySelector: element, querySelectorAll: () => [], focus() {},
    });
    return elements.get(selector);
  };
  const context = {
    Intl, Date, Number, String, Object, Math, Promise,
    sessionStorage: { getItem: () => null }, localStorage: { getItem: () => null },
    document: { querySelector: element, querySelectorAll: () => [] },
    fetch: async (url) => ({
      ok: true, status: 200,
      json: async () => url.startsWith('/api/comp-time') ? {
        enabled: true, effective_date: '2026-12-14',
        balance: { earned_minutes: 17, reserved_minutes: 10, consumed_minutes: 0,
          available_minutes: 7 },
        requests: [{ id: 3, user_id: 2, name: '직원', work_date: '2026-12-15',
          requested_out_at: '18:50', requested_minutes: 10, consumed_minutes: 0,
          approval_path: 'two_stage', manager_confirmed_at: null, status: 'pending' }],
      } : url.startsWith('/api/overtime/summary') ? { approved_minutes: 17 } : [],
    }),
    setTimeout: () => 1, clearTimeout() {},
  };
  vm.runInNewContext(script, context, { filename: 'public/app.js' });
  const { S, PAGES, compTimeActionButtons } = context.__app;
  S.me = { id: 5, role: 'manager', username: 'manager' };
  S.month = '2026-12';
  await PAGES.overtime(element('#view'));
  assert.match(element('#view').innerHTML, /<div class="n">0시간 17분<\/div>\s*<div class="l">적립/);
  assert.match(element('#view').innerHTML, /<div class="n">0시간 7분<\/div>\s*<div class="l">사용 가능/);
  assert.match(element('#view').innerHTML, /실장 확인 대기/);
  assert.match(element('#view').innerHTML, /data-comp-decide="3"/);
  assert.doesNotMatch(element('#view').innerHTML, /data-comp-status="rejected"/);

  S.me = { id: 1, role: 'owner', username: 'owner' };
  const pendingOwner = { id: 3, user_id: 2, status: 'pending',
    approval_path: 'two_stage', manager_confirmed_at: '2026-12-15T09:00:00Z' };
  assert.match(compTimeActionButtons(pendingOwner), /최종 승인/);
  assert.match(compTimeActionButtons(pendingOwner), /반려/);
  assert.doesNotMatch(compTimeActionButtons({ ...pendingOwner, manager_confirmed_at: null }), /최종 승인|반려/);
});
