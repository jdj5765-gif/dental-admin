import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const siteDir = dirname(fileURLToPath(import.meta.url));
const sourceDir = join(siteDir, 'src');
const outputDir = resolve(siteDir, 'dist');
const vendorSource = join(siteDir, 'node_modules', 'html5-qrcode', 'html5-qrcode.min.js');
const apiBase = (process.env.DENTAL_EDGE_FUNCTION_URL ||
  'https://cnhzdbymqrwhwmmhiywi.supabase.co/functions/v1/dental-admin').replace(/\/+$/, '');

const parsed = new URL(apiBase);
if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash ||
    !parsed.pathname.startsWith('/functions/v1/')) {
  throw new Error('DENTAL_EDGE_FUNCTION_URL은 HTTPS Supabase Edge Function 주소여야 합니다.');
}

// Only this known output folder may be replaced by the build.
if (!outputDir.startsWith(siteDir + sep)) throw new Error('잘못된 빌드 출력 경로입니다.');
await rm(outputDir, { recursive: true, force: true });
await cp(sourceDir, outputDir, { recursive: true });
await mkdir(join(outputDir, 'vendor'), { recursive: true });
await cp(vendorSource, join(outputDir, 'vendor', 'html5-qrcode.min.js'));

const apiPrelude = `\nconst DENTAL_EDGE_FUNCTION_URL = ${JSON.stringify(apiBase)};\n` +
  `function dentalApiUrl(path) {\n` +
  `  if (typeof path !== 'string' || !path.startsWith('/api/')) throw new Error('잘못된 API 경로입니다.');\n` +
  `  const url = new URL(DENTAL_EDGE_FUNCTION_URL + path);\n` +
  `  url.searchParams.set('forceFunctionRegion', 'ap-northeast-2');\n` +
  `  return url.toString();\n` +
  `}\n`;

async function patchClient(name) {
  const target = join(outputDir, name);
  let contents = await readFile(target, 'utf8');
  const fetchCall = 'fetch(path, {';
  if (contents.split(fetchCall).length !== 2 || !contents.startsWith("'use strict';")) {
    throw new Error(`${name}의 API 호출 구조가 바뀌었습니다. 빌드 코드를 확인하세요.`);
  }
  contents = contents.replace("'use strict';", "'use strict';" + apiPrelude)
    .replace(fetchCall, 'fetch(dentalApiUrl(path), {');
  if (name === 'app.js') contents = contents.replace('href="/scanner"', 'href="/scanner/"');
  await writeFile(target, contents);
}

await Promise.all([patchClient('app.js'), patchClient('scanner.js')]);

const csp = `default-src 'self'; connect-src 'self' ${parsed.origin}; img-src 'self' data:; ` +
  `style-src 'self' 'unsafe-inline'; script-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'`;
async function patchHtml(name) {
  const target = join(outputDir, name);
  const contents = await readFile(target, 'utf8');
  if (!contents.includes('<meta charset="utf-8" />')) throw new Error(`${name}의 HTML 구조를 확인하세요.`);
  await writeFile(target, contents.replace('<meta charset="utf-8" />',
    `<meta charset="utf-8" />\n  <meta http-equiv="Content-Security-Policy" content="${csp}" />`));
}
await Promise.all([patchHtml('index.html'), patchHtml('scanner.html')]);

await mkdir(join(outputDir, 'scanner'), { recursive: true });
await cp(join(outputDir, 'scanner.html'), join(outputDir, 'scanner', 'index.html'));
console.log(`정적 인사관리 화면 빌드 완료: ${outputDir}`);
