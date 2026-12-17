// 교사용 사용 설명서: 화면 캡처(manual/img/) → PDF(manual/개인정보마스킹_사용설명서.pdf)
// 설명서 본문은 manual/index.html을 직접 고친다. 캡처는 가짜 데이터(tests/가짜데이터/)로만 한다.
// 실행: npm run build && node scripts/manual.mjs        (캡처 + PDF)
//       node scripts/manual.mjs pdf                       (PDF만)
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const here = p => fileURLToPath(new URL(p, import.meta.url));
const APP = here('../dist/개인정보-마스킹.html');
const MANUAL = here('../manual/index.html');
const IMG = here('../manual/img/');
const PDF = here('../manual/개인정보마스킹_사용설명서.pdf');
const FAKE = f => here('../tests/가짜데이터/' + f);
const CH = process.env.CHROME || (process.platform === 'win32'
  ? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
  : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
const onlyPdf = process.argv[2] === 'pdf';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const port = 9341;
const proc = spawn(CH, ['--headless=new', '--disable-gpu', '--no-first-run', '--hide-scrollbars', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(tmpdir() + '/pii-manual-')}`, 'about:blank'], { stdio: 'ignore' });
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
// 화면 사진: 전체 또는 한 부분(selector)만. 부분은 여백 pad를 둔다
async function shot(name, sel, pad = 8, maxH = 0) {
  await sleep(250);
  let clip;
  if (!sel && maxH) clip = { x: 0, y: 0, width: W, height: maxH, scale: 1 };
  if (sel) {
    // 화면 기준 위치 + 스크롤한 만큼 (문서 기준 좌표로 잘라야 함)
    const r = await js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }; })()`);
    clip = { x: Math.max(0, r.x - pad), y: Math.max(0, r.y - pad), width: Math.min(W, r.w + pad * 2), height: r.h + pad * 2, scale: 1 };
  }
  const res = await send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip } : {}), captureBeyondViewport: !!clip });
  writeFileSync(IMG + name, Buffer.from(res.result.data, 'base64'));
}
// 설명용 번호 동그라미(사진에만 덧칠, 앱 코드엔 없음)
const badge = (sel, n, dx = 0, dy = 0, corner = 'tl') => js(`(() => {
  const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(), d = document.createElement('div');
  const x = ${JSON.stringify(corner)} === 'tr' ? r.right : ${JSON.stringify(corner)} === 'c' ? r.left + r.width / 2 : r.left;
  d.className = 'mbadge'; d.textContent = '${n}';
  d.style.cssText = 'position:fixed;z-index:9999;left:' + (x + ${dx} - 13) + 'px;top:' + (r.top + ${dy} - 13) + 'px;width:26px;height:26px;border-radius:50%;background:#de3412;color:#fff;font:700 14px/26px sans-serif;text-align:center;box-shadow:0 0 0 2px #fff;';
  document.body.appendChild(d); return true; })()`);
const clearBadges = () => js("document.querySelectorAll('.mbadge').forEach(e => e.remove()), true");
const allConfirm = () => js("for (let k = 0, b; k < 5 && (b = document.querySelector('[data-all]:not([disabled])')); k++) b.click(); true");
const hideToast = () => js("document.getElementById('toast').hidden = true, true");

await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable');
const DL = mkdtempSync(tmpdir() + '/pii-manual-dl-');
await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL });

if (!onlyPdf) {
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1.5, mobile: false });
  await send('Page.navigate', { url: 'file://' + APP + '?tour=0' });
  await waitFor('!!window.__app');
  await js('localStorage.clear(), true');
  await send('Page.reload'); await waitFor('!!window.__app'); await sleep(600);

  // 1. 작업대 첫 화면 + 번호
  await badge('#steps-in', 1, 4, 6); await badge('#drop', 2, 8, 8); await badge('#roster-card', 3, 8, 8); await badge('#key-drop', 4, 8, 8);
  await shot('home-empty.png', null, 0, 520); await clearBadges();
  // 2. 학생 명단 넣기
  await click('#roster-edit');
  await js("document.getElementById('roster-text').value='김가람\\n이나래\\n박다온'; true");
  await shot('roster-edit.png', '#roster-card', 6);
  await click('#roster-save');
  // 3. 문서 4개를 한꺼번에
  await setFiles('#file', ['성적.xlsx', '가정통신문.hwp', '상담기록.docx', '숨은정보.hwpx'].map(FAKE));
  await waitFor(`document.querySelectorAll('#doc-list .doc-card').length === 4 && ${notBusy}`, 120000);
  await badge('#steps-in', 1, 4, 6); await badge('#doc-list .doc-card', 2, 8, 8); await badge('#doc-list .doc-card .status', 3, 0, -14, 'c'); await badge('#doc-list [data-open]', 4, 0, -2, 'tr');
  await shot('home-docs.png'); await clearBadges();

  // 4. 문서 화면(상담기록.docx) 검수 + 번호
  const openDoc = async name => { await js(`[...document.querySelectorAll('#doc-list .doc-card')].find(c => c.textContent.includes(${JSON.stringify(name)})).querySelector('[data-open]').click(), true`); await waitFor("!document.getElementById('view-doc').hidden"); await sleep(400); };
  await openDoc('상담기록.docx');
  await js("document.querySelector('#items [data-review]').click(), true"); await hideToast();
  await badge('#steps-in', 1, 4, 6); await badge('.toggle', 2, 0, 0); await badge('#doc .m', 3, -16, 0); await badge('#items .item-card', 4, 0, 4);
  await badge('#items .item-card select', 5, 0, 0, 'tr'); await badge('#items [data-all]', 6, 0, 0); await badge('.bar-prog', 7, -18, 0); await badge('#bar-cta', 8, 0, 0, 'tr');
  await shot('doc-review.png'); await clearBadges();
  // 5. 빠진 곳 직접 더하기 (글을 끌어 고르기)
  await js(`(() => { const w = document.createTreeWalker(document.getElementById('doc'), NodeFilter.SHOW_TEXT); let node; while ((node = w.nextNode()) && !node.textContent.includes('우리동네')); const i = node.textContent.indexOf('우리동네'); const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + 4); const s = getSelection(); s.removeAllRanges(); s.addRange(r); document.dispatchEvent(new Event('selectionchange')); return true; })()`);
  await waitFor("!document.getElementById('addbar').hidden");
  await shot('addbar.png', '#docbox', 6);
  await js("getSelection().removeAllRanges(); document.getElementById('addbar').hidden = true; true");
  // 6. 모두 확인 → 바꾸고 검문 → 바뀐 뒤
  await allConfirm(); await hideToast();
  await click('#cta-apply'); await waitFor(`${notBusy} && !!document.getElementById('cta-confirm')`, 90000); await hideToast();
  await badge('.toggle', 1, 0, 0, 'tr'); await badge('#items-sum', 2, 0, 0); await badge('.bar-cta .check', 3, 0, 0); await badge('#cta-dl', 4, 0, 0, 'tr');
  await shot('doc-masked.png'); await clearBadges();
  await click('#cta-confirm'); await click('#cta-dl'); await sleep(300); await hideToast();
  await click('#back-doc');
  // 나머지 문서도 마치기 (숨은정보는 검문에 막힌 화면을 찍는다)
  for (const name of ['성적.xlsx', '가정통신문.hwp', '숨은정보.hwpx']) {
    await openDoc(name); await allConfirm(); await hideToast();
    await click('#cta-apply'); await waitFor(`${notBusy} && (!!document.getElementById('cta-confirm') || !!document.querySelector('[data-fix]'))`, 90000); await hideToast();
    if (await js("!!document.querySelector('[data-fix]')")) {
      await shot('gate-blocked.png', '#panel', 6);
      await click('[data-fix]'); await waitFor(`${notBusy} && !!document.getElementById('cta-confirm')`, 90000); await hideToast();
    }
    await click('#cta-confirm'); await click('#cta-dl'); await sleep(300); await hideToast();
    await click('#back-doc');
  }
  // 7. 이번 작업의 복원키
  await js("document.getElementById('work-key').scrollIntoView({ block: 'center' }), true");
  await js("{ const a=document.getElementById('pw1'),b=document.getElementById('pw2'); a.value=b.value='test-1234'; a.dispatchEvent(new Event('input')); b.dispatchEvent(new Event('input')); } true");
  await shot('key-make.png', '#work-key', 6);
  await click('#btn-key'); await waitFor("!!document.getElementById('btn-copy')"); await hideToast();
  await js("document.getElementById('work-key').scrollIntoView({ block: 'center' }), true");
  await shot('key-saved.png', '#work-key', 6);
  await js('window.scrollTo(0, 0), true');
  await shot('history.png', '.col-side', 6);
  // 8. 되돌리기: 지난 작업 → 비밀번호 → 붙여 넣은 답 → 되돌린 파일
  await click('#history-list [data-restore]'); await waitFor("!document.getElementById('view-restore').hidden");
  await js("document.getElementById('r-pw').value='test-1234'; true"); await click('#r-open'); await waitFor("!!document.getElementById('r-go')");
  const xi = await js("window.__app.S.docs.findIndex(d => d.name === '성적.xlsx')");
  const tag = await js(`Object.keys(window.__app.S.docs[${xi}].result.entries).find(t => t.startsWith('[학생_'))`);
  await js(`document.getElementById('r-text').value=${JSON.stringify(`성적 분석 결과\n| 이름 | 점수 | 한 줄 평 |\n| --- | --- | --- |\n| ${tag} | 92 | 탐구 보고서가 꼼꼼함 |`)}; document.getElementById('r-target').value='${xi}'; true`);
  await click('#r-go'); await waitFor(`${notBusy} && !!document.getElementById('r-dl')`);
  await badge('#r-key .key-card', 1, 8, 8); await badge('#r-ai .obj', 2, 8, 8); await badge('#r-target', 3, 0, 0); await badge('#r-out .obj', 4, 8, 8);
  await shot('restore.png'); await clearBadges();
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
