// 크롬(화면 없이)에서 선생님용 HTML을 실제로 눌러 보는 시험. 가짜 데이터만 쓴다.
// 흐름: 명단 넣기 → 문서 여러 개를 한 작업으로 → 문서마다 검수·검문·내려받기 → 복원키 → 지난 작업에서 되돌리기 → 백업 저장·불러오기
// 실행: npm run build && node tests/e2e-browser.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, mkdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { fakeOdt } from './fixtures-src/fake-odt.mjs';

const CH = process.env.CHROME || (process.platform === 'win32'
  ? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
  : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
const here = p => fileURLToPath(new URL(p, import.meta.url));
const HTML = here('../dist/개인정보-마스킹.html');
const SHOTS = here('./spike/out/');
mkdirSync(SHOTS, { recursive: true });
const DL = mkdtempSync(join(tmpdir(), 'pii-dl-'));
const FILES = ['가정통신문.hwp', '성적.xlsx', '서식성적.xlsx', '명단.csv', '상담기록.docx', '상담기록.pdf', '가정통신문.md', '숨은정보.hwpx', '상담일지.odt'];
// odt 는 저장소에 넣지 않고 시험할 때 만든다
const ODT = join(mkdtempSync(join(tmpdir(), 'pii-odt-')), '상담일지.odt');
writeFileSync(ODT, await fakeOdt());
const SECRETS = ['김가람', '이나래', '박다온', '최바다', '정하늘', '010-1111-2222', '010-7777-8888', 'choi.bada@example.com', '090101-3123456', '010-9876-5432'];
const TAG_LEFT = /\[학생_[A-Z0-9]{3}\]/;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const port = 9335;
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
  if (!/\.(hwpx|xlsx|odt)$/.test(name)) return new TextDecoder().decode(bytes);
  const z = await JSZip.loadAsync(bytes); const parts = [];
  for (const [p, f] of Object.entries(z.files)) if (!f.dir && /\.(xml|rels|hpf|txt|rdf|vml)$/i.test(p)) parts.push(await f.async('string'));
  return parts.join('\n');
}
const waitDownload = async (pred, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { const f = readdirSync(DL).find(x => pred(x) && !x.endsWith('.crdownload')); if (f) { await sleep(100); return DL + '/' + f; } await sleep(150); } throw new Error('내려받기 안 됨'); };
const take = async pred => { const p = await waitDownload(pred); const b = readFileSync(p); unlinkSync(p); return { path: p, name: p.split('/').pop(), bytes: b }; };

await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable'); await send('DOM.enable');
await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL });
// PII_URL 을 주면 배포한 주소에서 같은 흐름을 시험한다(가짜 데이터는 브라우저 밖으로 나가지 않아야 한다)
const PAGE_URL = process.env.PII_URL || 'file://' + HTML;
await send('Page.navigate', { url: PAGE_URL + '?tour=0' });
await waitFor('!!window.__app');
await js('localStorage.clear(); true');

let fail = 0;
const check = (ok, what) => { if (!ok) { fail++; console.log('실패:', what); } };
const results = [];

// 1. 작업대: 처음 화면에는 객체(이번 작업·명단·지난 작업)가 보인다
check(await js("!!document.getElementById('roster-card').textContent.includes('학생 명단') && !!document.getElementById('history-note').textContent"), '첫 화면 객체');
await shot('ui-1-작업대.png');
await click('#roster-edit');
await js("document.getElementById('roster-text').value='김가람\\n이나래\\n박다온'; true");
await click('#roster-save');
check(await js("document.getElementById('roster-card').textContent.includes('3명')"), '명단 3명');

step('문서 넣기');
// 2. 문서 여러 개를 한꺼번에
await setFiles('#file', FILES.map(f => (f.endsWith('.odt') ? ODT : here('./가짜데이터/' + f))));
await waitFor(`document.querySelectorAll('#doc-list .doc-card').length === ${FILES.length} && ${notBusy}`, 120000);
await shot('ui-1-작업대-문서.png');

// 3. 문서마다: 열기 → 모두 확인 → 바꾸고 검문 → (막히면 이것도 바꾸기) → 확인 → 내려받기
for (const [i, f] of FILES.entries()) {
  const row = { file: f };
  step('문서 ' + f);
  try {
    await js(`document.querySelectorAll('#doc-list [data-open]')[${i}].click(); true`);
    await waitFor("!document.getElementById('view-doc').hidden");
    row.items = await js("document.getElementById('bar-text').textContent");
    row.lockedBefore = await js("!!document.querySelector('#bar-cta button[disabled]')");
    if (f === '상담기록.docx') await shot('ui-2-검수.png');
    await js("for (let k = 0, b; k < 5 && (b = document.querySelector('[data-all]:not([disabled])')); k++) b.click(); true");
    await waitFor("!!document.getElementById('cta-apply')");
    await click('#cta-apply');
    await waitFor(`${notBusy} && (!!document.getElementById('cta-confirm') || !!document.querySelector('[data-fix]'))`, 90000);
    if (await js("!!document.querySelector('[data-fix]')")) {
      row.gateBlocked = true;
      if (f === '숨은정보.hwpx') await shot('ui-3-검문막힘.png');
      for (let k = 0; k < 5 && await js("!!document.querySelector('[data-fix]')"); k++) {
        await click('[data-fix]');
        await waitFor(`${notBusy} && (!!document.getElementById('cta-confirm') || !!document.querySelector('[data-fix]'))`, 90000);
      }
    }
    if (f === '상담기록.docx') await shot('ui-3-바뀐뒤.png');
    row.dlLockedBeforeConfirm = await js("document.getElementById('cta-dl').disabled");
    await click('#cta-confirm');
    await click('#cta-dl');
    const outName = await js(`window.__app.S.docs[${i}].result.name`);
    const out = await take(x => x === outName);
    const txt = await zipText(out.bytes, out.name);
    row.out = `${out.name} (${out.bytes.length}B)`;
    row.leftSecrets = SECRETS.filter(s => txt.includes(s) || out.name.includes(s));
    // 모두 미리 확인된 문서(명렬·번호만 있는 명단 등)는 처음부터 바꿀 수 있다
    check(!row.leftSecrets.length && (row.lockedBefore || /^확인 (\d+)\/\1$/.test(row.items)) && row.dlLockedBeforeConfirm, f + ' 마스킹');
    if (f === '숨은정보.hwpx') check(row.gateBlocked, '숨은 정보 검문 막힘');
    await click('#back-doc');
    await waitFor("!document.getElementById('view-home').hidden");
  } catch (e) { row.error = e.message.slice(0, 300); fail++; }
  results.push(row); console.log(JSON.stringify(row));
}
console.log('상태:', await js("[...document.querySelectorAll('#doc-list .doc-card .status')].map(x=>x.textContent).join(',')"));

// 같은 학생은 모든 문서에서 같은 이름표
const sameTag = await js(`(() => { const t = new Set(); for (const d of window.__app.S.docs) for (const [k, e] of Object.entries(d.result?.entries || {})) if (e.value === '이나래') t.add(k); return t.size; })()`);
check(sameTag === 1, '여러 문서에서 같은 이름표');

step('복원키');
// 4. 이번 작업의 복원키
await js("{ const a=document.getElementById('pw1'),b=document.getElementById('pw2'); a.value=b.value='test-1234'; a.dispatchEvent(new Event('input')); b.dispatchEvent(new Event('input')); } true");
await click('#btn-key');
const key = await take(x => x.endsWith('.복원키.json'));
check(!SECRETS.some(s => key.bytes.toString().includes(s)), '복원키에 실제 값 안 보임');
await waitFor("document.querySelectorAll('#history-list .key-card').length === 1");
const stored = await js("localStorage.getItem('pii-masker-history-v1')");
check(!SECRETS.some(s => stored.includes(s)), '작업 기록에 실제 값 안 보임');
await shot('ui-4-복원키.png');

step('되돌리기');
// 5. 지난 작업에서 되돌리기 (틀린 비밀번호 → 맞는 비밀번호)
await click('#history-list [data-restore]');
await waitFor("!document.getElementById('view-restore').hidden");
await js("document.getElementById('r-pw').value='wrong'; true");
await click('#r-open');
await waitFor(`${notBusy} && /비밀번호/.test(document.getElementById('r-key').textContent)`);
const wrongMsg = await js("document.querySelector('#r-key .msg')?.textContent || ''");
await js("document.getElementById('r-pw').value='test-1234'; true");
await click('#r-open');
await waitFor("!!document.getElementById('r-go')");
// 마스킹 프로그램으로 마스킹본을 다시 만들어 넣는다(AI가 파일을 돌려준 경우)
const restoreRows = [];
for (const [i, f] of FILES.entries()) {
  const row = { file: f };
  try {
    const name = await js(`window.__app.S.docs[${i}].result.name`);
    const p = DL + '/r_' + i + '_' + name;
    writeFileSync(p, Buffer.from(await js(`Array.from(window.__app.S.docs[${i}].result.bytes)`)));
    await js("window.__app.S.restore.out=null; document.getElementById('r-out').innerHTML=''; document.getElementById('r-text').value=''; true");
    await setFiles('#r-file', [p]);
    await click('#r-go');
    await waitFor(`${notBusy} && !!document.getElementById('r-dl')`, 60000);
    await click('#r-dl');
    const back = await take(x => x.includes('_복원.'));
    unlinkSync(p);
    const btxt = await zipText(back.bytes, back.name);
    row.back = back.name;
    row.names = ['김가람', '이나래', '박다온'].filter(s => btxt.includes(s)).length;
    check(row.names > 0 && !TAG_LEFT.test(btxt) && back.name.split('.').pop() === name.split('.').pop(), f + ' 되돌리기(형식 유지)');
  } catch (e) { row.error = e.message.slice(0, 300); fail++; }
  restoreRows.push(row);
}
// AI가 채팅 글로 답한 경우: 고른 문서(엑셀) 형식으로
const xi = FILES.indexOf('성적.xlsx');
const xtag = await js(`Object.keys(window.__app.S.docs[${xi}].result.entries).find(t => t.startsWith('[학생_'))`);
await js(`window.__app.S.restore.file=null; window.__app.S.restore.out=null; document.getElementById('r-out').innerHTML=''; document.getElementById('r-text').value=${JSON.stringify(`분석 결과\n| 이름 | 점수 |\n| --- | --- |\n| ${xtag} | 90 |`)}; document.getElementById('r-target').value='${xi}'; true`);
await click('#r-go');
await waitFor(`${notBusy} && !!document.getElementById('r-dl')`);
check(await js("!!document.getElementById('r-dl2')"), '글로 받기 단추');
await click('#r-dl');
const pasted = await take(x => x.includes('AI답변_복원.'));
check(pasted.name.endsWith('.xlsx'), '붙여 넣은 답 → 엑셀');
const ptxt = await zipText(pasted.bytes, pasted.name);
check(['김가람', '이나래', '박다온'].some(s => ptxt.includes(s)), '붙여 넣은 답 이름 복원');
await shot('ui-5-되돌리기.png');

step('백업');
// 6. 백업 파일로 저장 → 기록 지우고 다시 열기 → 백업 불러오기
await click('#back-restore');
await click('#btn-backup');
const backup = await take(x => x.includes('작업기록'));
check(!SECRETS.some(s => backup.bytes.toString().includes(s)), '백업에 실제 값 안 보임');
const bp = DL + '/백업.json'; writeFileSync(bp, backup.bytes);
await js('localStorage.clear(); true');
await send('Page.reload');
await waitFor('!!window.__app');
check(await js("document.querySelectorAll('#history-list .key-card').length === 0"), '기록 지움');
check(await js("window.__app.S.docs.length === 0"), '창을 다시 열면 이번 작업은 비어 있음');
await setFiles('#backup-file', [bp]);
await waitFor("document.querySelectorAll('#history-list .key-card').length === 1");
unlinkSync(bp);

for (const r of results) console.log(JSON.stringify(r));
for (const r of restoreRows) console.log(JSON.stringify(r));
console.log('같은 학생 이름표 종류:', sameTag, '/ 틀린 비밀번호:', wrongMsg, '/ 붙여 넣은 답:', pasted.name);
const own = process.env.PII_URL ? new URL(PAGE_URL).origin : null; // 페이지 자체를 받아 온 요청은 뺀다
const outside = requests.filter(u => !/^(file|data|blob|about|chrome-extension|devtools):/.test(u) && !(own && u.startsWith(own)));
console.log('밖으로 나간 요청:', outside.length, outside.slice(0, 5));
console.log('화면 오류:', errors.length, errors.slice(0, 5));
if (!/비밀번호/.test(wrongMsg)) fail++;
console.log(fail || outside.length || errors.length ? `실패 ${fail}` : '모두 통과');
proc.kill();
process.exit(fail || outside.length || errors.length ? 1 : 0);
