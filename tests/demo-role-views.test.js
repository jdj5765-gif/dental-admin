'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const script = fs.readFileSync(path.join(__dirname, '..', 'demo-site', 'src', 'app.js'), 'utf8');

function preview(role) {
  const elements = new Map();
  const element = (selector) => {
    if (!elements.has(selector)) elements.set(selector, {
      hidden: false, innerHTML: '', textContent: '', value: '', listeners: new Map(),
      addEventListener(name, handler) { this.listeners.set(name, handler); },
      focus() {},
    });
    return elements.get(selector);
  };
  const location = { search: `?role=${role}`, href: `https://demo.example/?role=${role}` };
  const changes = [];
  const context = {
    URL, URLSearchParams,
    window: { location, history: { replaceState(_state, _title, url) { changes.push(String(url)); } }, scrollTo() {} },
    document: { querySelector: element, querySelectorAll: () => [] },
    sessionStorage: { getItem: () => '1' },
  };
  vm.runInNewContext(script, context, { filename: 'demo-site/src/app.js' });
  const page = (name) => {
    element('#navigation').listeners.get('click')({ target: { closest: () => ({ dataset: { view: name } }) } });
    return element('#content').innerHTML;
  };
  return { element, page, changes };
}

test('direct demo role links scope employee records and can switch read-only views', () => {
  const staff = preview('staff');
  assert.match(staff.element('#demo-role-chip').textContent, /직원 화면/);
  for (const name of ['dashboard', 'staff', 'leave', 'overtime', 'attendance', 'schedule']) {
    const html = staff.page(name);
    assert.doesNotMatch(html, /박지윤|윤서아|최하린/, `${name} exposed another employee`);
  }
  assert.match(staff.page('staff'), /한도윤/);
  assert.doesNotMatch(staff.page('attendance'), /기기 연결/);
  assert.match(staff.element('#navigation [data-view="staff"]').textContent, /내 정보/);

  const manager = preview('manager');
  assert.match(manager.element('#demo-role-chip').textContent, /실장 화면/);
  assert.match(manager.page('staff'), /윤서아/);
  assert.match(manager.page('attendance'), /기기 연결/);
  assert.match(manager.page('overtime'), /실장은 직원 기록을 먼저 확인/);

  const owner = preview('owner');
  assert.match(owner.element('#demo-role-chip').textContent, /대표원장 화면/);
  assert.match(owner.page('overtime'), /대표원장은 실장 확인 후 최종 승인/);
  owner.element('#demo-role').listeners.get('change')({ target: { value: 'staff' } });
  assert.match(owner.element('#demo-role-chip').textContent, /직원 화면/);
  assert.match(owner.changes.at(-1), /role=staff/);
  assert.doesNotMatch(owner.page('staff'), /윤서아/);
});
