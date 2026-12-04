import { cp, mkdir, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const output = resolve(root, 'dist');
if (!output.startsWith(root + sep)) throw new Error('잘못된 출력 경로입니다.');
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await cp(join(root, 'src'), output, { recursive: true });
await stat(join(output, 'index.html'));
console.log(`가짜 데이터 데모 빌드 완료: ${output}`);
