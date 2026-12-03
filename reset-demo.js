'use strict';
// 명시적으로 선택한 데모 데이터베이스만 초기화한다.
if (process.env.DENTAL_DEMO_RESET !== '1')
  throw new Error('데모 초기화는 DENTAL_DEMO_RESET=1을 명시한 경우에만 실행할 수 있습니다.');

const fs = require('node:fs');
const path = require('node:path');
const databasePath = path.resolve(process.env.DENTAL_DB_PATH || path.join(__dirname, 'data.db'));
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(databasePath + suffix, { force: true });
console.log(`데모 데이터베이스를 초기화했습니다: ${databasePath}`);
