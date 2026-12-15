'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { makeHrCsv, safeFilename } = require('../public/hr-csv.js');

test('monthly HR CSV opens as UTF-8 and quotes every cell', () => {
  const csv = makeHrCsv(['직원', '사유'], [
    ['김가람', '쉼표, 따옴표 " 포함'],
    ['이서연', '줄바꿈\n포함'],
  ]);
  assert.equal(csv, '\uFEFF"직원","사유"\r\n"김가람","쉼표, 따옴표 "" 포함"\r\n' +
    '"이서연","줄바꿈\n포함"\r\n');
  assert.equal(csv, makeHrCsv(['직원', '사유'], [
    ['김가람', '쉼표, 따옴표 " 포함'], ['이서연', '줄바꿈\n포함'],
  ]));
  assert.equal(fs.readFileSync(path.join(__dirname, '..', 'site', 'src', 'hr-csv.js'), 'utf8'),
    fs.readFileSync(path.join(__dirname, '..', 'public', 'hr-csv.js'), 'utf8'));
});

test('monthly HR CSV treats formula-like user values as text', () => {
  const csv = makeHrCsv(['이름', '사유'], [
    ['=1+2', '  +SUM(1,2)'],
    ['@cmd', '－3'],
  ]);
  assert.match(csv, /"\t=1\+2","\t  \+SUM\(1,2\)"/);
  assert.match(csv, /"\t@cmd","\t－3"/);
  assert.throws(() => makeHrCsv(['이름'], [['가', '나']]), /CSV 열과 행/);
  assert.equal(safeFilename('근태/12월.csv'), '근태-12월.csv');
  assert.equal(safeFilename('../abc.csv'), '-abc.csv');
});
