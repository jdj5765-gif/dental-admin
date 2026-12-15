'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('leave approval buttons follow manager then owner and exclude self approval', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const script = source.replace(/if \(S\.token\) boot\(\); else renderLogin\(\);\s*$/,
    'globalThis.__approval = { S, actionButtons };');
  assert.notEqual(script, source);
  const context = {
    Intl, Date, Number, String, Object, Math, Promise,
    sessionStorage: { getItem: () => null }, localStorage: { getItem: () => null },
    document: { querySelector: () => null, querySelectorAll: () => [] },
    setTimeout: () => 1, clearTimeout() {},
  };
  vm.runInNewContext(script, context);
  const { S, actionButtons } = context.__approval;
  const request = { id: 7, user_id: 3, role: 'staff', status: 'pending',
    approval_path: 'two_stage', manager_confirmed_by: null };
  S.me = { id: 2, role: 'manager' };
  assert.match(actionButtons('leave', request), /실장 확인/);
  assert.doesNotMatch(actionButtons('leave', request), /반려/);
  assert.equal(actionButtons('leave', { ...request, user_id: 2 }), '<button class="btn ghost sm" data-cancel="leave:7">취소</button>');
  S.me = { id: 1, role: 'owner' };
  assert.equal(actionButtons('leave', request), '-');
  const confirmed = { ...request, manager_confirmed_by: 2 };
  assert.match(actionButtons('leave', confirmed), /최종 승인/);
  assert.match(actionButtons('leave', confirmed), /반려/);
  assert.match(actionButtons('leave', { ...request, role: 'manager', approval_path: 'owner_only' }), /최종 승인/);
});
