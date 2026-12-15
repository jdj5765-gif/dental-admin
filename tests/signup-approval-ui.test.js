'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('signup approval opens for PostgreSQL bigint IDs returned as strings', async () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const script = source.replace(/if \(S\.token\) boot\(\); else renderLogin\(\);\s*$/, 'globalThis.__app = { S, PAGES };');
  assert.notEqual(script, source, 'test must replace automatic boot');

  const elements = new Map();
  const element = (selector) => {
    if (!elements.has(selector)) elements.set(selector, {
      innerHTML: '', textContent: '', className: '', onclick: null, onsubmit: null,
      querySelector: element, querySelectorAll: () => [], focus() {},
    });
    return elements.get(selector);
  };
  const approve = { dataset: { signupApprove: '7' }, onclick: null };
  const reject = { dataset: { signupReject: '7' }, onclick: null };
  let rejectPrompted = false;
  const context = {
    console, Intl, Date, Number, String, Object, Math, Promise,
    sessionStorage: { getItem: () => null }, localStorage: { getItem: () => null },
    document: {
      querySelector: element,
      querySelectorAll(selector) {
        if (selector === '[data-signup-approve]') return [approve];
        if (selector === '[data-signup-reject]') return [reject];
        return [];
      },
    },
    fetch: async (url) => ({
      ok: true, status: 200,
      json: async () => url === '/api/signup-requests'
        ? [{ id: '7', name: '가입 직원', username: 'new_staff', created_at: '2026-12-10' }]
        : [],
    }),
    confirm: () => { rejectPrompted = true; return false; },
    setTimeout: () => 1, clearTimeout() {},
  };
  vm.runInNewContext(script, context, { filename: 'public/app.js' });
  context.__app.S.me = { id: 1, role: 'owner', username: 'owner' };
  context.__app.S.settings = { annual_default: 15 };
  context.__app.S.token = 'test';
  await context.__app.PAGES.staff(element('#view'));

  approve.onclick();
  assert.match(element('#modal').innerHTML, /가입 직원 가입 승인/);
  assert.match(element('#modal').innerHTML, /<option value="manager">실장<\/option>/);
  context.__app.S.me.role = 'manager';
  await context.__app.PAGES.staff(element('#view'));
  approve.onclick();
  assert.doesNotMatch(element('#modal').innerHTML, /<option value="manager">/);
  await reject.onclick();
  assert.equal(rejectPrompted, true);
});
