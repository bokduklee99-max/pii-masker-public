// 훅의 작업판을 크롬(화면 없이)에서 눌러 보는 시험. 가짜 데이터만 쓴다.
// 흐름: 작업 폴더 등록·훅으로 작업판 켜기 → 문서 검수·넘기기 → 새 파일 자동 등장 → AI 결과 되돌리기 → 명단 바뀜 → 다시 검수
// 실행: npm run test:review
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, copyFileSync, readFileSync, readdirSync, writeFileSync, realpathSync, existsSync } from 'node:fs';
import { fakeOdt } from './fixtures-src/fake-odt.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const CH = process.env.CHROME || (process.platform === 'win32'
  ? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
  : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
const here = p => fileURLToPath(new URL(p, import.meta.url));
const SHOTS = here('./spike/out/');
mkdirSync(SHOTS, { recursive: true });
const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'pii-review-')));
const userHome = join(base, '사용자');
mkdirSync(join(userHome, 'Desktop'), { recursive: true });
const env = { ...process.env, PII_HOOK_HOME: join(base, '저장소'), PII_NO_BROWSER: '1', USERPROFILE: userHome, HOME: userHome };
const W = join(base, '학생자료');
const d = k => join(W, { roster: '0_명단', source: '1_원본', ai: '2_AI용', result: '3_AI결과', final: '4_완성본' }[k]);
const fake = n => here('./가짜데이터/' + n);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const SECRETS = ['김가람', '이나래', '010-1111-2222'];

// 작업 폴더 등록(설치와 같은 결과) → 가짜 파일 넣기
const inst = spawnSync('node', [here('../src/hook/install.mjs'), W], { env: { ...env, PII_SKIP_BUILD: '1' }, encoding: 'utf8' });
assert.equal(inst.status, 0, inst.stderr);
copyFileSync(fake('명렬표.xlsx'), join(d('roster'), '명렬표.xlsx'));
for (const [from, to] of [['가정통신문.hwp', '김가람_가정통신문.hwp'], ['성적.xlsx', '성적.xlsx'], ['숨은정보.hwpx', '숨은정보.hwpx'], ['궁궐응답.csv', '응답.csv'], ['상담기록.pdf', '상담기록.pdf']])
  copyFileSync(fake(from), join(d('source'), to));
writeFileSync(join(d('source'), '상담일지.odt'), await fakeOdt()); // odt 는 시험할 때 만든다

const t0 = Date.now();
const hook = spawnSync('node', [here('../src/hook/hook.mjs')], { input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 's1', cwd: W }), env, encoding: 'utf8' });
console.log(`· 훅 응답 ${Date.now() - t0}ms`);
const url = JSON.parse(hook.stdout).systemMessage.match(/http:\/\/\S+\//)[0];

const port = 9337;
const proc = spawn(CH, ['--headless=new', '--disable-gpu', '--no-first-run', '--window-size=1400,900', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'pii-chrome-'))}`, 'about:blank'], { stdio: 'ignore' });
const cleanup = () => {
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' }); else proc.kill();
  const dir = join(env.PII_HOOK_HOME, 'review');
  if (existsSync(dir)) for (const f of readdirSync(dir)) try { process.kill(JSON.parse(readFileSync(join(dir, f), 'utf8')).pid); } catch {}
};
process.on('exit', cleanup);
let ws;
for (let i = 0; i < 60 && !ws; i++) { await sleep(250); try { const l = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); const t = l.find(x => x.type === 'page'); if (t) ws = new WebSocket(t.webSocketDebuggerUrl); } catch {} }
await new Promise(r => (ws.onopen = r));
let id = 0; const pend = {}; const errors = []; const outside = [];
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id && pend[m.id]) { pend[m.id](m); delete pend[m.id]; }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description?.slice(0, 300));
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value ?? a.description).join(' ').slice(0, 300));
  if (m.method === 'Network.requestWillBeSent') { const u = m.params.request.url; if (!/^(data:|blob:|about:)/.test(u) && !u.startsWith(new URL(url).origin)) outside.push(u.slice(0, 80)); }
};
const send = (method, params = {}) => new Promise(r => { pend[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
const js = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description); return r.result?.result?.value; };
const waitFor = async (expr, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(expr)) return true; await sleep(150); } throw new Error('기다림 초과: ' + expr); };
const shot = async name => { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(SHOTS + name, Buffer.from(r.result.data, 'base64')); };
const ok = (c, t) => { assert.ok(c, t); console.log('통과:', t); };
const idle = "document.getElementById('busy').hidden";
const home = "!document.getElementById('view-home').hidden";
const board = `window.__app.S.board`;
const countOf = s => js(`document.querySelectorAll(${JSON.stringify(s)}).length`);
const docsWith = t => js(`[...document.querySelectorAll('#sec-docs .doc-card')].filter(c => c.textContent.includes(${JSON.stringify(t)})).length`);

await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable');
await send('Page.navigate', { url });
await waitFor(`!!window.__app && !!${board} && ${idle} && ${home}`);

// 1. 처음 작업판
ok(await countOf('#sec-docs .doc-card') === 6, '문서 6개가 목록에 있음');
ok(await docsWith('검수 필요') === 6, '모두 검수 필요');
ok(await js("document.getElementById('sec-roster').textContent.includes('명렬표.xlsx')"), '명단 카드에 명단 파일이 보임');
ok(await js(`${board}.roster.count`) > 0, '명단에서 학생 수를 읽음');
ok(!await js("document.getElementById('sec-docs').textContent.includes('명렬표')"), '명단 파일은 문서 목록에 없음');
ok(await js("document.querySelectorAll('#steps-in .step').length") === 4, '위쪽에 4칸 흐름');
ok(readdirSync(d('ai')).length === 0, '넘기기 전에는 2_AI용이 비어 있음');
await sleep(300); await shot('board-1.png');

// 2. 문서마다 검수하고 넘기기
for (let n = 1; n <= 6; n++) {
  await js("document.querySelector('[data-open]').click(); true");
  await waitFor(`!document.getElementById('view-doc').hidden && ${idle}`);
  if (n === 1) { await sleep(300); await shot('board-3.png'); }
  await js("(() => { for (let b; (b = document.querySelector('#items [data-all]:not([disabled])'));) b.click(); return true; })()");
  await js("document.getElementById('cta-apply').click(); true");
  await sleep(100); await waitFor(idle);
  for (let k = 0; k < 10 && await js("!!document.querySelector('#items [data-fix]')"); k++) { await js("document.querySelector('#items [data-fix]').click(); true"); await sleep(100); await waitFor(idle); }
  await waitFor("!!document.getElementById('cta-confirm')");
  ok(await js("document.getElementById('cta-dl').disabled && document.getElementById('cta-dl').textContent === 'AI에게 넘기기'"), `문서 ${n}: 끝까지 확인하기 전에는 못 넘김`);
  await js("document.getElementById('cta-confirm').click(); true");
  await js("document.getElementById('cta-dl').click(); true");
  await waitFor(`${home} && ${idle} && ${board}.docs.filter(x => x.status === 'ok').length === ${n}`);
}
ok(await docsWith('AI에게 넘김') === 6, '작업판으로 돌아오면 6개 모두 AI에게 넘김');
const names = readdirSync(d('ai'));
ok(names.length >= 6, `마스킹본 ${names.length}개 생김`);
for (const f of [...names, ...names.filter(f => /\.(md|csv)$/.test(f)).map(f => readFileSync(join(d('ai'), f), 'utf8'))]) for (const s of SECRETS) assert.ok(!f.includes(s), '2_AI용에 개인정보');
ok(true, '2_AI용 파일 이름·글에 개인정보 없음');

// 3. 작업판을 연 채 새 파일 복사
copyFileSync(fake('가정통신문.md'), join(d('source'), '추가자료.md'));
await waitFor(`document.querySelectorAll('#sec-docs .doc-card').length === 7`, 6000);
ok(await docsWith('검수 필요') === 1, '새로 넣은 파일이 새로 고침 없이 검수 필요로 나타남');

// 4. AI 결과 되돌리기
const alias = await js(`${board}.docs.find(x => x.name === '응답.csv').alias`);
const num = alias.match(/문서(\d+)/)[1];
const masked = readdirSync(d('ai')).find(f => f.startsWith(`문서${num}`) && f.endsWith('.csv'));
ok(!!masked, '응답.csv의 마스킹본이 있음');
copyFileSync(join(d('ai'), masked), join(d('result'), `문서${num}_반별정리.csv`));
await waitFor("!!document.querySelector('[data-restore]')", 6000);
ok(await js("document.querySelector('.res-card').textContent.includes('응답')"), 'AI 결과가 응답.csv의 것으로 이어져 보임');
await js("document.querySelector('[data-restore]').click(); true");
await waitFor(`${idle} && document.querySelectorAll('.fin-card').length === 1 && document.querySelector('.res-card').textContent.includes('✔ 되돌림')`, 8000);
const fin = readdirSync(d('final'));
ok(fin.length === 1 && /^응답.*_완성\.csv$/.test(fin[0]), '4_완성본에 원본 이름을 따른 _완성 파일');
ok(SECRETS.some(s => readFileSync(join(d('final'), fin[0]), 'utf8').includes(s)), '완성본에 실제 값이 돌아옴');
ok(!await js("!!document.querySelector('[data-restore]')"), '되돌린 결과에는 되돌리기 단추가 없음');
await js("document.querySelector('[data-folder=final]').click(); true"); await sleep(300);
await sleep(300); await shot('board-2.png');

// 5. 명단 바꾸기
copyFileSync(fake('명단.csv'), join(d('roster'), '명단.csv'));
await waitFor(`document.getElementById('sec-roster').textContent.includes('명단.csv') && document.querySelectorAll('#sec-docs .doc-card').length === 7`, 6000);
await waitFor("[...document.querySelectorAll('#sec-docs .doc-card')].filter(c => c.textContent.includes('다시 검수 권함')).length === 6", 6000);
ok(true, '명단을 바꾸니 넘긴 문서 6개에 다시 검수 권함');

// 6. 다시 검수
const before = readdirSync(d('ai')).length;
await js("document.querySelector('[data-again]').click(); true");
await waitFor(`!document.getElementById('view-doc').hidden && ${idle}`);
ok(readdirSync(d('ai')).length < before, '다시 검수하면 넘긴 마스킹본을 거둠');
await js("document.getElementById('back-doc').click(); true");
await waitFor(`${home} && ${board}.docs.filter(x => x.status === 'ok').length === 5`);
await send('Page.reload');
await waitFor(`!!window.__app && !!${board} && ${idle} && ${home} && ${board}.docs.length === 7`);
ok(await js(`${board}.docs.filter(x => x.status === 'ok').length === 5 && ${board}.docs.filter(x => x.status === 'pending').length === 2`), '새로 고쳐도 상태가 그대로');
ok(await js(`${board}.finals.length === 1 && ${board}.results.length === 1`), '새로 고쳐도 AI 결과·완성본이 그대로');

// 7. 학번이 든 명렬: 같은 학생은 문서가 달라도 한 코드, 동명이인은 줄마다 골라야 넘어간다
writeFileSync(join(d('roster'), '학번명렬.csv'), '﻿학번,이름\n10301,김하늘\n10315,김하늘\n10302,박도윤\n');
writeFileSync(join(d('source'), '수행.csv'), '﻿학번,이름,과제\n10301,김하늘,안창호\n10315,김하늘,유관순\n');
writeFileSync(join(d('source'), '탐구질문.csv'), '﻿이름,답\n김하늘,첫째\n도윤이,둘째\n');
await waitFor(`${board}.roster.students?.some(s => s.id === '10315') && ${board}.docs.length === 9`, 6000);
await waitFor(`document.getElementById('sec-roster').textContent.includes('학번까지 아는 학생 ' + ${board}.roster.students.length + '명')`, 6000);
ok(true, '명단 카드에 학번까지 아는 학생 수가 보임');
async function reviewRel(rel, before) {
  await js(`document.querySelector('[data-open=${JSON.stringify(rel)}]').click(); true`);
  await waitFor(`!document.getElementById('view-doc').hidden && ${idle}`);
  if (before) await before();
  await js("(() => { for (let b; (b = document.querySelector('#items [data-all]:not([disabled])'));) b.click(); return true; })()");
  await js("document.getElementById('cta-apply').click(); true");
  await sleep(100); await waitFor(idle);
  await waitFor("!!document.getElementById('cta-confirm')");
  await js("document.getElementById('cta-confirm').click(); true");
  await js("document.getElementById('cta-dl').click(); true");
  await waitFor(`${home} && ${idle} && ${board}.docs.find(x => x.rel === ${JSON.stringify(rel)}).status === 'ok'`);
}
const aiOf = async rel => { const a = (await js(`${board}.docs.find(x => x.rel === ${JSON.stringify(rel)}).alias`)).replace(/\.\w+$/, ''); return readFileSync(join(d('ai'), readdirSync(d('ai')).find(f => f.startsWith(a + '_') && f.endsWith('.csv'))), 'utf8').replace(/^﻿/, '').trim().split(/\r?\n/).slice(1).map(l => l.split(',')); };
await reviewRel('수행.csv');
const [s1, s2] = await aiOf('수행.csv');
ok(s1[0].slice(-4) === s1[1].slice(-4) && s2[0].slice(-4) === s2[1].slice(-4) && s1[1] !== s2[1], '학번과 이름이 같은 글자, 동명이인은 다른 글자');
await reviewRel('탐구질문.csv', async () => {
  ok(await js("document.getElementById('items-sum').textContent.includes('동명이인 고르기 1곳')"), '동명이인 고르기 안내가 보임');
  ok(await js("document.querySelectorAll('#items select[data-who] option').length") === 4, '고르기 칸에 학생 둘과 다른 사람');
  await js("document.querySelector('#items select[data-who]').scrollIntoView(); true"); await sleep(300); await shot('board-students.png');
  await js("(() => { for (let b; (b = document.querySelector('#items [data-all]:not([disabled])'));) b.click(); return true; })()");
  ok(await js("!document.getElementById('cta-apply') && document.getElementById('bar-cta').textContent.includes('동명이인 1곳 남음')"), '고르기 전에는 바꾸기 단추가 잠기고 까닭이 보임');
  await js("(() => { const s = document.querySelector('#items select[data-who]'); s.value = [...s.options].find(o => o.textContent.includes('10315')).value; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()");
  await waitFor("!document.querySelector('#items select[data-who]')");
});
const [q1, q2] = await aiOf('탐구질문.csv');
ok(q1[0] === s2[1], '탐구 질문의 김하늘을 10315로 고르니 수행평가의 그 학생과 같은 이름표');
ok(/^\[이름_[A-Z0-9]{3}\]이$/.test(q2[0]), '도윤이는 성 없이 부른 이름으로');
for (const f of readdirSync(d('ai'))) for (const s of ['김하늘', '박도윤', '10301', '10315']) assert.ok(!readFileSync(join(d('ai'), f)).toString().includes(s), f);
ok(true, '2_AI용에 명렬 학생 이름·학번 없음');

// 8. 역사 인물·열 건너뛰기·결정 장부: 한 반에서 정한 것이 다른 반 문서에 이어진다
const essay = (a, b) => `﻿학번,이름,인물조사,피드백\n10301,김하늘,도산 선생은 신민회를 만들었다. ${a} 님을 인터뷰했다,행복아파트 이야기가 좋음\n10302,박도윤,황국 신민서사와 이봉창 씨의 의거,${b} 님 칭찬\n`;
writeFileSync(join(d('source'), '글쓰기_1반.csv'), essay('홍길순', '정다운'));
await waitFor(`${board}.docs.some(x => x.rel === '글쓰기_1반.csv')`, 6000);
await reviewRel('글쓰기_1반.csv', async () => {
  const vals = await js("window.__app.E.itemList(window.__app.S.docs.find(x => x.rel === '글쓰기_1반.csv').job).map(i => i.value)");
  ok(!vals.some(v => ['도산', '이봉창', '신민회'].includes(v)), '역사 인물·용어는 항목에 없음');
  ok(await js("document.querySelector('#items .auto-group summary').textContent.includes('미리 확인됨')"), '명렬 학생·학번은 미리 확인됨으로 접혀 있음');
  await js("document.querySelector('#items-sum details.cols').open = true; true");
  await js("(() => { const c = document.querySelector('#items-sum [data-col=\"피드백\"]'); c.checked = false; c.dispatchEvent(new Event('change', { bubbles: true })); return true; })()");
  await sleep(100); await waitFor(idle);
  ok(await js("document.querySelector('#items-sum details.cols summary').textContent.includes('건너뛴 열 1개')"), '피드백 열을 끄니 건너뛴 열 1개');
  const after = await js("window.__app.E.itemList(window.__app.S.docs.find(x => x.rel === '글쓰기_1반.csv').job).map(i => i.value)");
  ok(!after.includes('정다운') && !after.includes('행복아파트') && after.includes('홍길순'), '끈 열의 이름 후보·장소는 안 찾고, 켠 열은 그대로');
  await js("(() => { const s = [...document.querySelectorAll('#items select[data-action]')].find(x => x.closest('.item-card').textContent.includes('홍길순')); s.value = 'keep'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()");
  await sleep(300); await shot('board-ledger.png');
});
const a1 = (await js(`${board}.docs.find(x => x.rel === '글쓰기_1반.csv').alias`)).replace(/\.\w+$/, '');
const g1 = readFileSync(join(d('ai'), readdirSync(d('ai')).find(f => f.startsWith(a1 + '_'))), 'utf8');
ok(g1.includes('도산 선생') && g1.includes('황국 신민서사') && g1.includes('이봉창') && g1.includes('홍길순') && g1.includes('정다운 님'), '마스킹본에 인물·용어·그대로 둔 말이 남음');
writeFileSync(join(d('source'), '글쓰기_2반.csv'), essay('홍길순', '최고은'));
await waitFor(`${board}.docs.some(x => x.rel === '글쓰기_2반.csv')`, 6000);
await js("document.querySelector('[data-open=\"글쓰기_2반.csv\"]').click(); true");
await waitFor(`!document.getElementById('view-doc').hidden && ${idle}`);
ok(await js("document.querySelector('#items-sum details.cols summary').textContent.includes('건너뛴 열 1개')"), '다른 반 문서도 피드백 열을 건너뜀');
ok(await js("window.__app.E.reviewState(window.__app.S.docs.find(x => x.rel === '글쓰기_2반.csv').job).done && !!document.getElementById('cta-apply')"), '지난 결정으로 물을 것이 없어 바로 바꿀 수 있음');
await js("document.getElementById('back-doc').click(); true");
await waitFor(home);
// 9. AI 결과가 많을 때: 묶기·거르기·찾기·정렬·최신 판만·묶음 되돌리기 (가짜 이름의 결과 파일)
for (const n of ['04과세특-한국사2_3반_v01초안.md', '04과세특-한국사2_3반_v02윤문.md', '04과세특-한국사2_문서09_v03윤문.md',
  '02동아리-연극_전체_v01초안.md', '02동아리-연극_전체_v02윤문.csv', '03행특_4반_v01초안.md', '00_작업대장.md']) {
  writeFileSync(join(d('result'), n), '가짜 결과 글\n');
  await sleep(30); // 최근 바뀐 순이 갈리게
}
await waitFor(`${board}.results.length === 8 && !!document.getElementById('fq-res')`, 8000);
const groups = () => js(`[...document.querySelectorAll('#flist-res details.fgroup')].map(g => g.dataset.g).join(',')`);
ok((await groups()).split(',').includes('04과세특-한국사2') && (await groups()).endsWith('기타'), '영역별로 묶이고 규칙에 안 맞는 파일은 기타: ' + await groups());
ok(await js(`document.querySelector('#flist-res .res-card .obj-meta').textContent.includes(':')`), '결과 카드에 바뀐 시각이 보임');
await js(`document.querySelector('.fchip[data-k=stages][data-val=윤문]').click(); true`);
await waitFor(`document.querySelectorAll('#flist-res .res-card').length === 3`, 4000);
ok(true, '단계 윤문만 거르면 3개');
await js(`document.querySelector('.fchip[data-k=stages][data-val=윤문]').click(); true`);
await js(`{ const q = document.getElementById('fq-res'); q.focus(); q.value = '연극'; q.dispatchEvent(new Event('input', { bubbles: true })); } true`);
ok(await js(`document.querySelectorAll('#flist-res .res-card').length === 2 && document.activeElement.id === 'fq-res'`), '찾기 칸에 연극 → 2개, 입력 칸에서 손을 떼지 않음');
await sleep(2500); // 2초 새로 고침이 지나도
ok(await js(`document.activeElement.id === 'fq-res' && document.getElementById('fq-res').value === '연극' && document.querySelectorAll('#flist-res .res-card').length === 2`), '새로 고침 뒤에도 찾은 결과와 입력 칸 유지');
await js(`{ const q = document.getElementById('fq-res'); q.value = ''; q.dispatchEvent(new Event('input', { bubbles: true })); } true`);
await js(`document.querySelector('.fchip[data-k=latest]').click(); true`);
await waitFor(`![...document.querySelectorAll('#flist-res .res-card')].some(c => c.dataset.res === '04과세특-한국사2_3반_v01초안.md')`, 4000);
ok(await js(`[...document.querySelectorAll('#flist-res .res-card')].some(c => c.dataset.res === '04과세특-한국사2_3반_v02윤문.md')`), '최신 판만: 같은 영역·대상의 v01은 숨고 v02만');
await js(`document.querySelector('.fchip[data-k=latest]').click(); true`);
await js(`{ const s = document.querySelector('select[data-k=group]'); s.value = 'stage'; s.dispatchEvent(new Event('change', { bubbles: true })); } true`);
await waitFor(`[...document.querySelectorAll('#flist-res details.fgroup')].map(g => g.dataset.g).join(',') === '초안,윤문,기타'`, 4000);
ok(true, '단계로 묶으면 초안·윤문·기타 차례');
await js(`document.querySelector('details.fgroup[data-g=초안] [data-restore-all]').click(); true`);
await waitFor(`${idle} && document.querySelector('details.fgroup[data-g=초안]').textContent.includes('안 되돌림 0개')`, 10000);
ok(['04과세특-한국사2_3반_v01초안_완성.md', '02동아리-연극_전체_v01초안_완성.md', '03행특_4반_v01초안_완성.md'].every(f => readdirSync(d('final')).includes(f)), '묶음의 안 되돌린 초안 3개를 한 번에 되돌림');
ok(await js(`!!document.getElementById('fq-fin')`), '완성본도 4개가 넘으니 도구줄이 생김');
await js(`{ const s = document.querySelector('select[data-k=group]'); s.value = 'area'; s.dispatchEvent(new Event('change', { bubbles: true })); } true`);
await sleep(300); await shot('board-filter.png');

ok(outside.length === 0, '이 컴퓨터 밖으로 나간 요청 없음');
ok(errors.length === 0, '화면 오류 없음 ' + errors.join(' | '));
console.log('모두 통과');
process.exit(0);
