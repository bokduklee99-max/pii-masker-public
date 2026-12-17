// 웹판(csv 전용) 선생님용 사용 설명서: 화면 캡처(manual/web/img/) → PDF(manual/web/개인정보마스킹_웹판_사용설명서.pdf)
// 설명서 본문은 manual/web/index.html을 직접 고친다. 캡처는 가짜 데이터(tests/가짜데이터/)로만 한다.
// 이 스크립트는 빌드하지 않는다. 먼저 npm run build:csv 로 dist/csv/index.html을 만들어 둔다.
// 실행: node scripts/manual-web.mjs        (캡처 + PDF)
//       node scripts/manual-web.mjs pdf    (PDF만)
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readdirSync, unlinkSync, copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const here = p => fileURLToPath(new URL(p, import.meta.url));
const APP = here('../dist/csv/index.html');
const MANUAL = here('../manual/web/index.html');
const IMG = here('../manual/web/img/');
const PDF = here('../manual/web/개인정보마스킹_웹판_사용설명서.pdf');
const FAKE = f => here('../tests/가짜데이터/' + f);
const CH = process.env.CHROME || (process.platform === 'win32'
  ? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
  : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
const onlyPdf = process.argv[2] === 'pdf';
const sleep = ms => new Promise(r => setTimeout(r, ms));
mkdirSync(IMG, { recursive: true });

const port = 9343;
const proc = spawn(CH, ['--headless=new', '--disable-gpu', '--no-first-run', '--hide-scrollbars', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(tmpdir() + '/pii-manual-web-')}`, 'about:blank'], { stdio: 'ignore' });
let ws;
for (let i = 0; i < 60 && !ws; i++) { await sleep(250); try { const l = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); const t = l.find(x => x.type === 'page'); if (t) ws = new WebSocket(t.webSocketDebuggerUrl); } catch {} }
await new Promise(r => (ws.onopen = r));
let id = 0; const pend = {}; const errors = [];
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id && pend[m.id]) { pend[m.id](m); delete pend[m.id]; }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description?.slice(0, 200));
};
const send = (method, params = {}) => new Promise(r => { pend[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
const js = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description); return r.result?.result?.value; };
const waitFor = async (expr, ms = 60000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(expr)) return; await sleep(150); } throw new Error('기다림 초과: ' + expr); };
const click = sel => js(`document.querySelector(${JSON.stringify(sel)}).click(), true`);
const notBusy = "document.getElementById('busy').hidden";
const setFiles = async (sel, files) => { const d = await send('DOM.getDocument'); const q = await send('DOM.querySelector', { nodeId: d.result.root.nodeId, selector: sel }); await send('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files }); };
const W = 1360, H = 820;
// 화면 사진: 전체(maxH로 위쪽만) 또는 한 부분(selector)만. 부분은 여백 pad를 둔다
async function shot(name, sel, pad = 8, maxH = 0, maxW = W) {
  await sleep(300);
  let clip;
  if (!sel && maxH) clip = { x: 0, y: 0, width: maxW, height: maxH, scale: 1 };
  if (sel) {
    const r = await js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }; })()`);
    clip = { x: Math.max(0, r.x - pad), y: Math.max(0, r.y - pad), width: Math.min(W, r.w + pad * 2), height: r.h + pad * 2, scale: 1 };
  }
  const res = await send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip } : {}), captureBeyondViewport: !!clip });
  writeFileSync(IMG + name, Buffer.from(res.result.data, 'base64'));
}
// 설명용 번호 동그라미(사진에만 덧칠, 앱 코드엔 없음). sel 대신 요소를 찾는 식(expr)도 받는다
const badge = (sel, n, dx = 0, dy = 0, corner = 'tl') => js(`(() => {
  const s = ${JSON.stringify(sel)}, el = s.startsWith('=') ? eval(s.slice(1)) : document.querySelector(s);
  const r = el.getBoundingClientRect(), d = document.createElement('div');
  const x = ${JSON.stringify(corner)} === 'tr' ? r.right : ${JSON.stringify(corner)} === 'c' ? r.left + r.width / 2 : r.left;
  d.className = 'mbadge'; d.textContent = '${n}';
  d.style.cssText = 'position:fixed;z-index:9999;left:' + (x + ${dx} - 13) + 'px;top:' + (r.top + ${dy} - 13) + 'px;width:26px;height:26px;border-radius:50%;background:#de3412;color:#fff;font:700 14px/26px sans-serif;text-align:center;box-shadow:0 0 0 2px #fff;';
  document.body.appendChild(d); return true; })()`);
// 사진에만 두르는 빨간 테두리
const ring = expr => js(`(() => { const el = ${expr}; const r = el.getBoundingClientRect(), d = document.createElement('div'); d.className = 'mbadge';
  d.style.cssText = 'position:fixed;z-index:9998;pointer-events:none;left:' + (r.left - 3) + 'px;top:' + (r.top - 3) + 'px;width:' + (r.width + 6) + 'px;height:' + (r.height + 6) + 'px;border:2.5px solid #de3412;border-radius:8px;';
  document.body.appendChild(d); return true; })()`);
const clearBadges = () => js("document.querySelectorAll('.mbadge').forEach(e => e.remove()), true");
const allConfirm = () => js("for (let k = 0, b; k < 5 && (b = document.querySelector('[data-all]:not([disabled])')); k++) b.click(); true");
const hideToast = () => js("document.getElementById('toast').hidden = true, true");

await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable');
const DL = mkdtempSync(tmpdir() + '/pii-manual-web-dl-');
await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL });

if (!onlyPdf) {
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1.5, mobile: false });
  await send('Page.navigate', { url: 'file://' + APP + '?tour=0' });
  await waitFor('!!window.__app');
  await js('localStorage.clear(), true');
  await send('Page.reload'); await waitFor('!!window.__app'); await sleep(600);

  // 1. 첫 화면 + 번호
  await badge('#steps-in', 1, 4, 6); await badge('#drop', 2, 8, 8); await badge('#roster-card', 3, 8, 8); await badge('#key-drop', 4, 8, 8);
  await js("document.getElementById('history-note').style.visibility = 'hidden', true");
  await shot('home-empty.png', null, 0, 478); await js("document.getElementById('history-note').style.visibility = '', true"); await clearBadges();

  // 2. 명렬표 파일로 명단 넣기 → 확인 → 적용
  await setFiles('#roster-file', [FAKE('명렬표.xlsx')]);
  await waitFor("!!document.getElementById('roster-text')"); await sleep(200);
  await badge('#roster-msg', 1, -16, 10); await badge('#roster-text', 2, -16, 10); await badge('#roster-save', 3, 0, 0, 'tr');
  await shot('roster-file.png', '#roster-card', 22); await clearBadges();
  await click('#roster-save'); await sleep(200);

  // 3. csv가 아닌 파일은 거절
  await setFiles('#file', [FAKE('명렬표.xlsx')]);
  await waitFor(`document.querySelectorAll('#doc-list .doc-card').length === 1 && ${notBusy}`);
  await shot('reject-xlsx.png', '#doc-list', 6);
  await click('#doc-list [data-remove]'); await waitFor("document.querySelectorAll('#doc-list .doc-card').length === 0");

  // 4. 궁궐 응답 csv 넣기
  await setFiles('#file', [FAKE('궁궐응답.csv')]);
  await waitFor(`document.querySelectorAll('#doc-list .doc-card').length === 1 && ${notBusy}`);
  await badge('#doc-list .doc-card', 1, 8, 8); await badge('#doc-list .doc-card .status', 2, 0, -14, 'c'); await badge('#doc-list [data-open]', 3, 0, -16, 'c');
  await shot('home-doc.png', null, 0, 440); await clearBadges();

  // 5. 문서 화면 검수 + 번호
  await click('#doc-list [data-open]'); await waitFor("!document.getElementById('view-doc').hidden"); await sleep(500);
  await js("document.querySelector('#items [data-review]').click(), true"); await hideToast();
  await badge('#steps-in', 1, 4, 6); await badge('.toggle', 2, 0, 0); await badge('#doc .m', 3, -16, 0); await badge('#items .item-card', 4, 0, 4);
  await badge('#items .item-card select', 5, 0, 0, 'tr'); await badge('#items [data-all]', 6, 0, 0); await badge('.bar-prog', 7, -18, 0); await badge('#bar-cta', 8, 0, 0, 'tr');
  await shot('doc-review.png'); await clearBadges();

  // 6. 이어진 이름표: 성까지 붙은 이름과 성 없이 부른 이름 (같은 뒤 글자)
  const pair = await js(`(() => {
    const items = window.__app.E.itemList(window.__app.S.docs[0].job);
    for (const g of items) { if (g.category !== '이름') continue; const f = items.find(x => x.category === '학생' && x.value.length === g.value.length + 1 && x.value.endsWith(g.value)); if (f) return [f.id, g.id]; }
    return null; })()`);
  if (pair) {
    await ring(`document.querySelector('#items .item-card[data-id="${pair[0]}"] .to')`); await ring(`document.querySelector('#items .item-card[data-id="${pair[1]}"] .to')`);
    await shot('items-linked.png', '#panel', 6); await clearBadges();
  } else console.log('이어진 이름표 쌍을 찾지 못함');

  // 7. 모두 확인 → 바꾸고 검문 → 바뀐 뒤
  await allConfirm(); await hideToast();
  await click('#cta-apply'); await waitFor(`${notBusy} && !!document.getElementById('cta-confirm')`, 90000); await hideToast();
  await badge('.toggle', 1, 0, 0, 'tr'); await badge('#items-sum', 2, 0, 0); await badge('.bar-cta .check', 3, -18, 0); await badge('#cta-dl', 4, 0, 0, 'tr');
  await shot('doc-masked.png'); await clearBadges();
  await click('#cta-confirm'); await click('#cta-dl'); await sleep(300); await hideToast();
  await click('#back-doc');

  // 8. 이번 작업의 복원키
  await js("document.getElementById('work-key').scrollIntoView({ block: 'center' }), true");
  await js("{ const a=document.getElementById('pw1'),b=document.getElementById('pw2'); a.value=b.value='test-1234'; a.dispatchEvent(new Event('input')); b.dispatchEvent(new Event('input')); } true");
  await shot('key-make.png', '#work-key', 6);
  await click('#btn-key'); await waitFor("!!document.getElementById('btn-copy')"); await hideToast();
  await js("document.getElementById('work-key').scrollIntoView({ block: 'center' }), true");
  await badge('#btn-key-again', 1, 0, 0, 'tr'); await badge('#ask-text', 2, -22, 12); await badge('#btn-copy', 3, 0, 0, 'tr');
  await shot('key-saved.png', '#work-key', 14); await clearBadges();
  await js('window.scrollTo(0, 0), true');

  // 9. 되돌리기: 지난 작업 → 비밀번호 → 붙여 넣은 답 → 되돌린 파일
  await click('#history-list [data-restore]'); await waitFor("!document.getElementById('view-restore').hidden");
  await js("document.getElementById('r-pw').value='test-1234'; true"); await click('#r-open'); await waitFor("!!document.getElementById('r-go')");
  const tags = await js(`(() => { const e = window.__app.S.docs[0].result.entries; const ks = Object.keys(e);
    for (const g of ks) { if (!g.startsWith('[이름_')) continue; const f = ks.find(k => k.startsWith('[학생_') && k.slice(-4) === g.slice(-4)); if (f) return [f, g]; } return [ks.find(k => k.startsWith('[학생_')), null]; })()`);
  const answer = `| 이름 | 생기부 근거 정리 |\n| --- | --- |\n| ${tags[0]} | 근정전 미션에서 친구와 함께 사진 기록을 남김. ${tags[1] || tags[0]}는 경회루에서 연못을 판 까닭을 질문함. |`;
  await js(`document.getElementById('r-text').value=${JSON.stringify(answer)}; true`);
  await click('#r-go'); await waitFor(`${notBusy} && !!document.getElementById('r-dl')`);
  await badge('#r-key .key-card', 1, 8, 8); await badge('#r-ai .obj', 2, 8, 8); await badge('#r-out .obj', 3, 8, 8);
  await shot('restore.png', null, 0, 625, 960); await clearBadges();

  // 10. 검문에 막힌 모습: 파일 이름에 담임 이름이 들어간 경우(가짜 자료를 이름만 바꿔 복사)
  await click('#back-restore'); await waitFor("!document.getElementById('view-home').hidden");
  await click('#btn-new-work'); await sleep(200);
  const tmp = mkdtempSync(tmpdir() + '/pii-manual-web-in-');
  const named = tmp + '/1반 담임 정하늘 궁궐응답.csv';
  copyFileSync(FAKE('궁궐응답.csv'), named);
  await setFiles('#file', [named]);
  await waitFor(`document.querySelectorAll('#doc-list .doc-card').length === 1 && ${notBusy}`);
  await click('#doc-list [data-open]'); await waitFor("!document.getElementById('view-doc').hidden"); await sleep(400);
  await allConfirm(); await hideToast();
  await click('#cta-apply'); await waitFor(`${notBusy} && (!!document.getElementById('cta-confirm') || !!document.querySelector('[data-fix]'))`, 90000); await hideToast();
  if (await js("!!document.querySelector('[data-fix]')")) {
    await badge('.problems .item-card', 1, 0, 4); await badge('[data-fix]', 2, 0, 0, 'tr'); await badge('[data-keepfix]', 3, -18, 10); await badge('#bar-cta button', 4, 0, 0, 'tr');
    await shot('gate-blocked.png'); await clearBadges();
  } else console.log('검문이 막히지 않아 gate-blocked.png를 찍지 못함');
  rmSync(tmp, { recursive: true, force: true });

  await send('Emulation.clearDeviceMetricsOverride');
  for (const f of readdirSync(DL)) unlinkSync(DL + '/' + f);
}

// PDF
await send('Page.navigate', { url: 'file://' + MANUAL });
await sleep(1500);
await js('document.fonts.ready.then(() => true)');
const pdf = await send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true });
writeFileSync(PDF, Buffer.from(pdf.result.data, 'base64'));
proc.kill();
console.log('done ->', PDF, '화면 오류', errors.length ? errors : '없음');
process.exit(0);
