// 웹판 '작업 폴더' 방식 시험. 고른 폴더 대신 브라우저 안의 비공개 폴더(OPFS)를 쓴다(같은 API). 가짜 데이터만.
// 흐름: 새 폴더 → 비밀번호 → 명단·원본 자동 감지 → 검수·넘기기 → 그대로 두기 기억 → AI 결과 거르기·되돌리기 → 다시 열기
// 실행: npm run test:folder
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const CH = process.env.CHROME || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
const html = readFileSync(fileURLToPath(new URL('../dist/web/index.html', import.meta.url)));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const web = createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(html); });
await new Promise(r => web.listen(0, '127.0.0.1', r));
const port = 9371, profile = mkdtempSync(join(tmpdir(), 'pii-folder-'));
const proc = spawn(CH, ['--headless=new', '--disable-gpu', '--no-first-run', '--window-size=1400,900', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
let failed = 0;
const ok = (c, t) => { console.log(c ? '  ✓' : '  ✗', t); if (!c) failed++; };
try {
  let ws;
  for (let i = 0; i < 60 && !ws; i++) { await sleep(250); try { const t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page'); if (t) ws = new WebSocket(t.webSocketDebuggerUrl); } catch {} }
  await new Promise(r => (ws.onopen = r));
  let id = 0; const pend = {}, errors = [], outside = [];
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pend[m.id]) { pend[m.id](m); delete pend[m.id]; }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description?.slice(0, 300));
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value ?? a.description).join(' ').slice(0, 300));
    if (m.method === 'Network.requestWillBeSent') { const u = m.params.request.url; if (!/^(data|blob|about):/.test(u) && !u.startsWith(`http://127.0.0.1:${web.address().port}/`)) outside.push(u.slice(0, 80)); }
  };
  const send = (method, params = {}) => new Promise(r => { pend[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
  const js = async x => { const r = await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'js'); return r.result?.result?.value; };
  const until = async (x, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(x)) return; await sleep(150); } throw new Error('기다림 초과: ' + x); };
  await send('Runtime.enable'); await send('Network.enable'); await send('Page.enable');
  const open = async () => {
    await send('Page.navigate', { url: `http://127.0.0.1:${web.address().port}/?tour=0` });
    await until('!!window.__app');
    await js(`(async () => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('일', { create: true });
      window.T = {
        root,
        async dir(p) { return root.getDirectoryHandle(p, { create: true }); },
        async write(p, name, text) { const w = await (await (await this.dir(p)).getFileHandle(name, { create: true })).createWritable(); await w.write(text); await w.close(); },
        async list(p) { const out = []; for await (const [n] of (await this.dir(p)).entries()) out.push(n); return out.sort(); },
        async read(p, name) { const h = p ? await this.dir(p) : root; return (await (await h.getFileHandle(name)).getFile()).text(); },
      };
    })()`);
  };
  const pw = randomBytes(9).toString('base64url');
  const unlock = async (value, again) => {
    await js(`window.__app.pickFolder(T.root)`);
    await until("!!document.getElementById('folder-pw')");
    await js(`document.getElementById('folder-pw').value=${JSON.stringify(value)}; if (document.getElementById('folder-pw2')) document.getElementById('folder-pw2').value=${JSON.stringify(again ?? value)}; document.getElementById('folder-form').requestSubmit(); true`);
  };
  const idle = "document.getElementById('busy').hidden";
  const review = async rel => {
    await js(`document.querySelector('[data-open=${JSON.stringify(rel)}]').click(); true`);
    await until(`${idle} && !document.getElementById('view-doc').hidden`);
    await js(`document.querySelectorAll('#items details').forEach(d => d.open = true); true`);
    for (let i = 0; i < 40; i++) if (!await js(`(() => { const c = document.querySelector('#items [data-review]:not(:checked)'); if (c) c.click(); return !!c; })()`)) break;
  };
  const handOver = async () => {
    await js("document.getElementById('cta-apply').click(); true");
    await until(`${idle} && !!document.getElementById('cta-confirm')`);
    await js("document.getElementById('cta-confirm').click(); document.getElementById('cta-dl').click(); true");
    await until(`${idle} && !document.getElementById('view-home').hidden`);
  };

  await open();
  await js(`T.write('0_명단', '명렬표.csv', '학번,이름\\n10101,김가람\\n10102,이나래\\n')`);
  await js(`T.write('1_원본', '상담.txt', '김가람 학생 상담. 연락처 010-1111-2222. 이나래와 함께.\\n')`);
  await js(`T.write('1_원본', '메모.zip', 'x')`);
  if (process.env.PII_SHOT) { const r = await send('Page.captureScreenshot', { format: 'png' }); (await import('node:fs')).writeFileSync(process.env.PII_SHOT.replace('.png', '-start.png'), Buffer.from(r.result.data, 'base64')); }
  await unlock(pw, pw + 'x');
  await until("document.getElementById('folder-msg').textContent.includes('달라요')");
  ok(true, '새 폴더: 비밀번호 두 번이 다르면 열지 않음');
  await unlock(pw);
  await until(`${idle} && !!document.querySelector('[data-open]')`);
  ok(await js("document.getElementById('board').textContent.includes('학생 2명') && document.getElementById('board').textContent.includes('못 읽는 형식')"), '명단·원본이 자동으로 나타남');
  ok(await js("!document.querySelector('[data-folder]')"), '웹에서는 폴더 열기 단추가 없음');
  await review('상담.txt'); await handOver();
  const made = await js("T.list('2_AI용')");
  ok(made.join() === '문서02_마스킹.txt', `2_AI용에 마스킹본: ${made}`);
  const masked = await js(`T.read('2_AI용', ${JSON.stringify(made[0])})`);
  ok(!/김가람|이나래|1111-2222/.test(masked), '마스킹본에 실제 값이 없음');
  const lock = await js("T.read(null, '작업판.복원키.json')");
  ok(!/김가람|이나래|1111|상담/.test(lock), '대응표 파일은 잠겨 있음(이름·파일명 안 보임)');

  await js(`T.write('1_원본', '둘째.txt', '새 문서. 김가람 연락처 010-1111-2222.\\n')`);
  await until("!!document.querySelector('[data-open=\"둘째.txt\"]')", 8000);
  ok(true, '나중에 넣은 파일이 저절로 나타남');

  const tag = masked.match(/\[학생_[A-Z0-9]{3}\]/)[0];
  for (const n of ['01한국사_1반_v01초안', '01한국사_1반_v02윤문', '01한국사_2반_v01초안', '02자율_1반_v01초안']) await js(`T.write('3_AI결과', ${JSON.stringify(n + '.txt')}, ${JSON.stringify(tag + ' 학생은 성실함')})`);
  await until("document.querySelectorAll('.res-card').length === 4", 8000);
  ok(await js("document.querySelectorAll('details.fgroup').length === 2 && !!document.querySelector('.fq')"), 'AI 결과 4개가 영역으로 묶이고 찾기 칸이 있음');
  await js("document.querySelector('.fchip[data-k=latest]').click(); true");
  await until("document.querySelectorAll('.res-card').length === 3", 5000);
  ok(true, '최신 판만 거르기');
  await js("document.querySelector('.fchip[data-k=latest]').click(); true");
  if (process.env.PII_SHOT) { const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }); (await import('node:fs')).writeFileSync(process.env.PII_SHOT, Buffer.from(r.result.data, 'base64')); }
  await js("document.querySelector('[data-restore-all]').click(); true");
  await until(`${idle} && document.querySelectorAll('.fin-card').length === 3`);
  const fin = await js("T.list('4_완성본')");
  const names = await Promise.all(fin.map(n => js(`T.read('4_완성본', ${JSON.stringify(n)})`)));
  ok(fin.length === 3 && names.every(t => /김가람|이나래/.test(t)), `묶음 한 번에 되돌리기: ${fin.length}개`);

  // 다시 열기: 틀린 비밀번호 거절, 맞으면 상태·이름표가 그대로
  await open();
  await unlock(pw + 'x');
  await until("(document.getElementById('folder-msg')?.textContent || '').includes('맞지 않')");
  ok(true, '틀린 비밀번호는 거절');
  await unlock(pw);
  await until(`${idle} && !!document.querySelector('[data-open]')`);
  ok(await js("!!document.querySelector('[data-again=\"상담.txt\"]')"), '다시 열면 넘긴 상태가 남아 있음');
  await review('둘째.txt'); await handOver();
  ok((await js("T.read('2_AI용', '문서03_마스킹.txt')")).includes(tag), '같은 학생은 다시 열어도 같은 이름표');

  // 훅 작업판 폴더처럼 잠금 파일 없이 2_AI용에 파일이 있으면 열지 않는다
  await js("T.root.removeEntry('작업판.복원키.json')");
  await open();
  await js("window.__app.pickFolder(T.root)");
  await sleep(500);
  ok(await js("!document.getElementById('folder-pw')"), '다른 곳에서 만든 작업 폴더는 섞지 않음');
  ok(await js("!!document.getElementById('file') && !document.getElementById('view-home').hidden"), '업로드 방식도 그대로 있음');
  ok(!errors.length, '화면 오류 0 ' + errors.join(' | '));
  ok(!outside.length, '밖으로 나간 요청 0 ' + outside.join(' '));
  ws.close();
} catch (e) { failed++; console.log('  ✗', e.message); }
proc.kill(); web.close(); await sleep(300); try { rmSync(profile, { recursive: true, force: true }); } catch {}
console.log(failed ? `실패 ${failed}` : '모두 통과');
process.exit(failed ? 1 : 0);
