import { cp, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const siteDir = dirname(fileURLToPath(import.meta.url));
const sourceDir = resolve(siteDir, '..', 'public');
const targetDir = resolve(siteDir, 'src');
if (!targetDir.startsWith(siteDir + sep)) throw new Error('잘못된 화면 소스 경로입니다.');
if (!(await stat(sourceDir)).isDirectory()) throw new Error('원본 public/ 폴더를 찾을 수 없습니다.');
await rm(targetDir, { recursive: true, force: true });
await cp(sourceDir, targetDir, { recursive: true });
console.log(`현재 public/ 화면을 복사했습니다: ${join(siteDir, 'src')}`);
