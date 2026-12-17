// 선생님용 프로그램을 HTML 파일 하나로 묶는다 → dist/개인정보-마스킹.html
// 인터넷 없이 돌도록 한글 엔진(wasm)과 PDF 글자 대응표까지 파일 안에 넣는다
import * as esbuild from 'esbuild';
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'fflate';

// --web: 인터넷에 올리는 csv 전용 판 → dist/web/index.html (한글·엑셀·ODT 처리 부품을 빼서 가볍게)
const WEB = process.argv.includes('--web');
// --hook: Claude Code 훅의 검수 화면 → dist/hook.html (같은 컴퓨터의 검수 서버하고만 주고받음)
const HOOK = process.argv.includes('--hook');
// --roster <명렬표> --out <파일>: 학생 명단을 미리 넣은 판. 명단이 파일 안에 들어가므로 공개 웹·Git에 올리지 않는다(기본 출력 개인정보/, .gitignore)
const argOf = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const ROSTER_PATH = argOf('--roster');
let preset = null;
if (ROSTER_PATH) {
  const { rosterFromFile } = await import('../src/engine/roster.js');
  const { basename } = await import('node:path');
  preset = await rosterFromFile(await readFile(ROSTER_PATH), basename(ROSTER_PATH));
  if (!preset.names.length) { console.error('명렬표에서 이름을 찾지 못함'); process.exit(1); }
  console.log(`명단 ${preset.names.length}명 넣음 (${preset.how})`); // 이름은 찍지 않는다
}
const here = p => fileURLToPath(new URL(p, import.meta.url));
const shim = here('./shims/');
const empty = /^((node:)?(fs|fs\/promises|os|module|path|url|child_process|worker_threads|crypto|stream|net|tls|http|https)|onnxruntime-node|onnxruntime-web|sharp|@napi-rs\/canvas|canvas)(\/.*)?$/;

const r = await esbuild.build({
  entryPoints: [here('../src/app/app.js')],
  bundle: true, platform: 'browser', format: 'esm', write: false, minify: true, charset: 'utf8',
  logLevel: 'error', legalComments: 'none',
  define: { __PII_HOOK__: String(HOOK), ...(WEB ? { __PII_ONLY__: '"csv"' } : {}), ...(preset ? { __PII_ROSTER__: JSON.stringify(preset.names), __PII_ROSTER_LABEL__: JSON.stringify(argOf('--roster-label') || '미리 넣어 둔 명단') } : {}) },
  plugins: [{
    name: 'browser-shims',
    setup(b) {
      b.onResolve({ filter: /.*/ }, a => {
        if (WEB && /formats[\\/](hwpx|xlsx|odt)\.js$/.test(a.path)) return { path: shim + 'web-formats.mjs' };
        if (empty.test(a.path)) return { path: shim + 'empty.mjs' };
      });
    },
  }],
}).catch(e => { console.error('빌드 실패', e.errors?.slice(0, 5)); process.exit(1); });

const js = r.outputFiles[0].text;
// 한글 PDF 의 글자 대응표(CMap)를 파일 안에 넣는다
const cmaps = {};
if (!WEB) for (const f of await readdir(here('../node_modules/pdfjs-dist/cmaps/'))) if (/^(Adobe-Korea1|KSC|UniKS)/.test(f)) cmaps[f] = (await readFile(here('../node_modules/pdfjs-dist/cmaps/' + f))).toString('base64');
const cmapScript = WEB ? '' : `globalThis.__cmaps=${JSON.stringify(cmaps)};`;
// 학교 안심폰트(KERIS, OFL-1.1, 임베딩 허용): 본문 바른돋움 보통·굵게, 제목 곧은제목 굵게 — 인터넷 없이 쓰도록 HTML 안에 넣는다
const FONTS = [
  ['학교안심 바른돋움', 400, '@kfonts/hakgyoansim-bareondotum/HakgyoansimBareondotumR.woff2'],
  ['학교안심 바른돋움', 700, '@kfonts/hakgyoansim-bareondotum/HakgyoansimBareondotumB.woff2'],
  ['학교안심 곧은제목', 700, '@kfonts/hakgyoansim-godeunjemok/HakgyoansimGodeunjemokB.woff2'],
];
let fontCss = '/* 글꼴: 학교안심 바른돋움(윤디자인 제작)·학교안심 곧은제목 — 한국교육학술정보원(KERIS) 학교 안심폰트, SIL Open Font License 1.1 (https://openfontlicense.org) */\n';
for (const [family, weight, p] of FONTS) {
  const b64 = (await readFile(here('../node_modules/' + p))).toString('base64');
  fontCss += `@font-face{font-family:"${family}";font-weight:${weight};font-style:normal;font-display:swap;src:url(data:font/woff2;base64,${b64}) format("woff2")}\n`;
}
const css = fontCss + await readFile(here('../src/app/style.css'), 'utf8');
let html = await readFile(here('../src/app/index.html'), 'utf8');
const safe = s => s.replace(/<\/script/gi, '<\\/script');
// 이음 오피스 한글 엔진(rhwp)도 파일 안에 넣는다
const rhwp = WEB ? null : await readFile(here('../vendor/rhwp-core/rhwp_bg.wasm'));
const rhwpScript = WEB ? '' : `globalThis.__rhwpWasmGz="${Buffer.from(gzipSync(rhwp, { level: 9 })).toString('base64')}";globalThis.__rhwpWasm=async()=>{const b=Uint8Array.from(atob(globalThis.__rhwpWasmGz),c=>c.charCodeAt(0));const s=new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip"));return new Response(s).arrayBuffer();};`;
html = html.replace('/*STYLE*/', () => css).replace('/*WASM*/', () => cmapScript + rhwpScript).replace('/*SCRIPT*/', () => safe(js));
if (HOOK) html = html.replace("connect-src 'none'", "connect-src 'self'").replace('<title>개인정보 마스킹</title>', '<title>개인정보 검수 (Claude Code)</title>');
if (WEB) html = html.replace('<title>개인정보 마스킹</title>', '<title>개인정보 마스킹 (csv)</title>');
const { dirname, resolve } = await import('node:path');
const out = argOf('--out') ? resolve(argOf('--out')) : preset ? here('../개인정보/개인정보-마스킹(명단포함).html') : here(HOOK ? '../dist/hook.html' : WEB ? '../dist/web/index.html' : '../dist/개인정보-마스킹.html');
await mkdir(dirname(out), { recursive: true });
await writeFile(out, html);
console.log('만듦', out, Math.round(html.length / 1024 / 1024 * 10) / 10, 'MB');
