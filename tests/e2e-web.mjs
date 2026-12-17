// 크롬(화면 없이)에서 웹 게시판(csv 전용, dist/web/index.html)을 눌러 보는 시험. 가짜 데이터만 쓴다.
// 흐름: csv 아닌 파일 거절 → 궁궐 응답 csv(CP949) 마스킹·검문·내려받기 → 복원키 → 붙여 넣은 답 되돌리기 → 200명 csv 속도
// 실행: npm run test:web
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, mkdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

const CH = process.env.CHROME || (process.platform === 'win32'
  ? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
  : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
const here = p => fileURLToPath(new URL(p, import.meta.url));
const HTML = here('../dist/csv/index.html');
const SHOTS = here('./spike/out/');
mkdirSync(SHOTS, { recursive: true });
const DL = mkdtempSync(join(tmpdir(), 'pii-dl-'));
const SECRETS = ['김가람', '이나래', '박다온', '최바다', '010-1111-2222', '나래랑', '가람이가', '다온이와'];
const TAG_LEFT = /\[학생_[A-Z0-9]{3}\]/;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const port = 9336;
const proc = spawn(CH, ['--headless=new', '--disable-gpu', '--no-first-run', '--window-size=1400,900', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(tmpdir() + '/pii-chrome-')}`, 'about:blank'], { stdio: 'ignore' });
let ws;
for (let i = 0; i < 60 && !ws; i++) { await sleep(250); try { const l = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); const t = l.find(x => x.type === 'page'); if (t) ws = new WebSocket(t.webSocketDebuggerUrl); } catch {} }
await new Promise(r => (ws.onopen = r));
let id = 0; const pend = {}; const errors = []; const requests = [];
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id && pend[m.id]) { pend[m.id](m); delete pend[m.id]; }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description?.slice(0, 300));
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value ?? a.description).join(' ').slice(0, 300));
  if (m.method === 'Network.requestWillBeSent') requests.push(m.params.request.url.slice(0, 80));
  if (m.method === 'Page.javascriptDialogOpening') { errors.push('대화상자 뜸: ' + m.params.message); send('Page.handleJavaScriptDialog', { accept: true }); }
};
const send = (method, params = {}) => new Promise(r => { pend[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
const js = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description); return r.result?.result?.value; };
const waitFor = async (expr, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(expr)) return true; await sleep(150); } throw new Error('기다림 초과: ' + expr); };
const step = t => console.log('·', t);
const click = sel => js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) throw new Error('없음 ${sel.replace(/'/g, '')}'); b.click(); return true; })()`);
const setFiles = async (sel, paths) => { const d = await send('DOM.getDocument'); const q = await send('DOM.querySelector', { nodeId: d.result.root.nodeId, selector: sel }); await send('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files: paths }); };
const shot = async name => { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(SHOTS + name, Buffer.from(r.result.data, 'base64')); };
const notBusy = "document.getElementById('busy').hidden";
async function zipText(bytes, name) {
  if (!/\.(hwpx|xlsx)$/.test(name)) return new TextDecoder().decode(bytes);
  const z = await JSZip.loadAsync(bytes); const parts = [];
  for (const [p, f] of Object.entries(z.files)) if (!f.dir && /\.(xml|rels|hpf|txt|rdf|vml)$/i.test(p)) parts.push(await f.async('string'));
  return parts.join('\n');
}
const waitDownload = async (pred, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { const f = readdirSync(DL).find(x => pred(x) && !x.endsWith('.crdownload')); if (f) { await sleep(100); return DL + '/' + f; } await sleep(150); } throw new Error('내려받기 안 됨'); };
const take = async pred => { const p = await waitDownload(pred); const b = readFileSync(p); unlinkSync(p); return { path: p, name: p.split('/').pop(), bytes: b }; };


await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable'); await send('DOM.enable');
await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL });
// PII_URL 을 주면 배포한 주소로 시험한다 (예: PII_URL=https://pii-masker-five.vercel.app node tests/e2e-web.mjs)
const URL0 = process.env.PII_URL || 'file://' + HTML + '?tour=0'; // 배포 주소는 쿼리를 붙이면 Vercel 보안 확인이 뜰 수 있어 그대로 연다
await send('Page.navigate', { url: URL0 });
await waitFor('!!window.__app');
await js('localStorage.clear(); true');
let fail = 0;
const check = (ok, what) => { if (!ok) { fail++; console.log('실패:', what); } else console.log('통과:', what); };

step('csv 전용 안내');
check(await js("document.getElementById('file').accept === '.csv' && /csv/.test(document.getElementById('drop-formats').textContent)"), '파일 고르기는 csv만');

step('명렬표 파일로 명단 넣기');
await setFiles('#roster-file', [here('./가짜데이터/명렬표.xlsx')]);
await waitFor("!!document.getElementById('roster-text')");
check(await js("document.getElementById('roster-text').value.split('\\n').length === 6 && /6명/.test(document.getElementById('roster-msg').textContent)"), '명렬표 xlsx → 고치기 칸에 6명');
await shot('web-0-명렬표.png');
await click('#roster-save');
check(await js("document.getElementById('roster-card').textContent.includes('6명')"), '적용하면 명단 6명');
await setFiles('#roster-file', [here('./가짜데이터/명렬표_cp949.csv')]);
await waitFor("!!document.getElementById('roster-text')");
check(await js("/원래 있던 명단과 합쳐 6명/.test(document.getElementById('roster-msg').textContent)"), '명렬표 csv 더하면 겹친 이름은 한 번만');
await click('#roster-cancel');
check(await js("document.getElementById('roster-card').textContent.includes('6명')"), '취소하면 그대로');

step('csv가 아닌 파일은 받지 않음');
await setFiles('#file', [here('./가짜데이터/성적.xlsx')]);
await waitFor(`document.querySelectorAll('#doc-list .doc-card').length === 1 && ${notBusy}`);
check(await js("/csv 파일만/.test(document.querySelector('#doc-list .doc-card').textContent)"), 'xlsx는 안내 문구와 함께 거절');
await click('[data-remove]');
await waitFor("document.querySelectorAll('#doc-list .doc-card').length === 0");

step('궁궐 응답 csv(CP949) 마스킹');
await setFiles('#file', [here('./가짜데이터/궁궐응답_cp949.csv')]);
await waitFor(`document.querySelectorAll('#doc-list .doc-card').length === 1 && ${notBusy}`);
await click('#doc-list [data-open]');
await waitFor("!document.getElementById('view-doc').hidden");
await shot('web-1-검수.png');
await js("for (let k = 0, b; k < 5 && (b = document.querySelector('[data-all]:not([disabled])')); k++) b.click(); true");
await waitFor("!!document.getElementById('cta-apply')");
await click('#cta-apply');
await waitFor(`${notBusy} && (!!document.getElementById('cta-confirm') || !!document.querySelector('[data-fix]'))`, 60000);
check(await js("!document.querySelector('[data-fix]')"), '검문 통과');
await shot('web-2-바뀐뒤.png');
await click('#cta-confirm');
await click('#cta-dl');
const outName = await js('window.__app.S.docs[0].result.name');
const out = await take(x => x === outName);
check(out.bytes[0] === 0xef && out.bytes[1] === 0xbb && out.bytes[2] === 0xbf, '마스킹본 UTF-8 BOM(엑셀에서 한글 안 깨짐)');
const otxt = out.bytes.toString('utf8');
check(!SECRETS.some(s => otxt.includes(s) || out.name.includes(s)), '마스킹본에 개인정보 없음');
check(otxt.includes('\r\n'), '줄 끝 CRLF');

step('복원키 → 붙여 넣은 답 되돌리기');
await click('#back-doc');
await waitFor("!document.getElementById('view-home').hidden");
await js("{ const a=document.getElementById('pw1'),b=document.getElementById('pw2'); a.value=b.value='test-1234'; a.dispatchEvent(new Event('input')); b.dispatchEvent(new Event('input')); } true");
await click('#btn-key');
const key = await take(x => x.endsWith('.복원키.json'));
check(!SECRETS.some(s => key.bytes.toString().includes(s)), '복원키에 실제 값 안 보임');
await click('#history-list [data-restore]');
await waitFor("!document.getElementById('view-restore').hidden");
await js("document.getElementById('r-pw').value='test-1234'; true");
await click('#r-open');
await waitFor("!!document.getElementById('r-go')");
const ent = await js('window.__app.S.docs[0].result.entries');
const full = Object.keys(ent).find(t => ent[t].value === '이나래'), given = Object.keys(ent).find(t => ent[t].value === '나래');
check(full && given && full.slice(-4) === given.slice(-4), '[학생_X]·[이름_X] 같은 글자');
await js(`document.getElementById('r-text').value=${JSON.stringify(`| 이름 | 초안 |\n| --- | --- |\n| ${full} | ${given}는 근정전에서 친구를 도왔다. |`)}; true`);
await click('#r-go');
await waitFor(`${notBusy} && !!document.getElementById('r-dl')`);
await click('#r-dl');
const back = await take(x => x.includes('AI답변_복원.'));
const btxt = back.bytes.toString('utf8');
check(back.name.endsWith('.csv') && back.bytes[0] === 0xef && btxt.includes('이나래') && btxt.includes('나래는'), '붙여 넣은 답 → csv, 이름 되돌림');
await shot('web-3-되돌리기.png');

step('200명 csv 속도');
await click('#back-restore');
await waitFor("!document.getElementById('view-home').hidden");
const F = '김이박최정강조윤장임', G = '가나다라마바사아자차카타파하';
const big = ['"반","번호","이름","오늘의 소감"'];
for (let i = 0; i < 200; i++) { const n = F[i % 10] + G[i % 14] + G[(i * 7 + 3) % 14]; big.push(`"${1 + (i % 8)}","${1 + (i % 25)}","${n}","${n.slice(1)}이랑 같이 다녀서 좋았다. 경회루가 멋있었다."`); }
const bp = DL + '/큰명단.csv'; writeFileSync(bp, '﻿' + big.join('\r\n'));
const t0 = Date.now();
await setFiles('#file', [bp]);
await waitFor(`document.querySelectorAll('#doc-list .doc-card').length === 2 && ${notBusy}`, 60000);
const tRead = Date.now() - t0;
await js("document.querySelectorAll('#doc-list [data-open]')[1].click(); true");
await waitFor("!document.getElementById('view-doc').hidden");
const tOpen = Date.now() - t0 - tRead;
console.log(`200명 읽기 ${tRead}ms · 문서 화면 열기 ${tOpen}ms`);
check(tRead < 10000 && tOpen < 10000, '200명 csv 10초 안에 열림');
await shot('web-4-200명.png');
unlinkSync(bp);

const outside = requests.filter(u => !/^(file|data|blob|about|chrome-extension|devtools):/.test(u) && u.split('?')[0].replace(/\/$/, '') !== URL0.split('?')[0].replace(/\/$/, ''));
console.log('밖으로 나간 요청:', outside.length, outside.slice(0, 5));
console.log('화면 오류:', errors.length, errors.slice(0, 5));
if (outside.length || errors.length) fail++;
ws.close(); proc.kill();
console.log(fail ? `실패 ${fail}개` : '모두 통과');
process.exit(fail ? 1 : 0);
