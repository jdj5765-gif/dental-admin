'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('correction review shows lunch times and form keeps existing lunch scans', async () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const script = source.replace(/if \(S\.token\) boot\(\); else renderLogin\(\);\s*$/,
    'globalThis.__app = { S, PAGES, todayStr };');
  const elements = new Map();
  const element = (selector) => {
    if (!elements.has(selector)) elements.set(selector, {
      innerHTML: '', textContent: '', value: '', onclick: null, onchange: null,
      querySelector: element, querySelectorAll: () => [], focus() {},
    });
    return elements.get(selector);
  };
  const context = {
    Intl, Date, Number, String, Object, Math, Promise,
    sessionStorage: { getItem: () => null }, localStorage: { getItem: () => null },
    document: { querySelector: element, querySelectorAll: () => [] },
    fetch: async (url) => ({ ok: true, status: 200, json: async () =>
      url.startsWith('/api/attendance-corrections') ? [{ id: 9, user_id: 3,
        name: '직원', role: 'staff', status: 'pending', approval_path: 'two_stage',
        work_date: date, requested_in: '09:30', requested_out: '19:00',
        requested_lunch_start: '13:20', requested_lunch_end: '14:30', reason: '수정' }] :
      url.startsWith('/api/attendance?') ? [{ user_id: 3, work_date: date,
        actual_in: '09:30', actual_out: '19:00', lunch_start: '13:20',
        lunch_end: '14:30', name: '직원' }] : [] }),
    setTimeout: () => 1, clearTimeout() {},
  };
  vm.runInNewContext(script, context);
  const { S, PAGES, todayStr } = context.__app;
  const date = todayStr();
  S.me = { id: 3, role: 'staff', username: 'staff' };
  S.month = date.slice(0, 7);
  await PAGES.attendance(element('#view'));
  assert.match(element('#view').innerHTML, /신청 점심 시작/);
  assert.match(element('#view').innerHTML, /신청 점심 종료/);
  assert.match(element('#view').innerHTML, /13:20/);
  element('#correctionDate').value = date;
  element('#requestCorrection').onclick();
  await Promise.resolve();
  assert.equal(element('[name="lunch_start"]').value, '13:20');
  assert.equal(element('[name="lunch_end"]').value, '14:30');
});
