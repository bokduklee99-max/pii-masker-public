// Claude Code 훅·작업판 서버 시험: 훅 프로그램을 실제처럼 따로 실행해 stdin JSON을 넣는다. 가짜 데이터만 쓴다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, copyFileSync, readFileSync, writeFileSync, readdirSync, realpathSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as E from '../src/engine/index.js';

const here = p => fileURLToPath(new URL(p, import.meta.url));
const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'pii-hook-')));
const userHome = join(base, '사용자');
mkdirSync(join(userHome, 'Desktop'), { recursive: true });
const env = { ...process.env, PII_HOOK_HOME: join(base, '저장소'), PII_NO_BROWSER: '1', USERPROFILE: userHome, HOME: userHome };
if (!existsSync(here('../dist/hook.html'))) spawnSync('node', [here('../scripts/build.mjs'), '--hook']);
test.after(() => { // 시험이 켠 작업판 서버만 끈다
  const dir = join(env.PII_HOOK_HOME, 'review');
  if (existsSync(dir)) for (const f of readdirSync(dir)) try { process.kill(JSON.parse(readFileSync(join(dir, f), 'utf8')).pid); } catch {}
});
const W = join(base, '생기부');
const d = k => join(W, { roster: '0_명단', source: '1_원본', ai: '2_AI용', result: '3_AI결과', final: '4_완성본' }[k]);
const SECRETS = ['김가람', '이나래', '박다온', '010-1111-2222'];

function run(ev, cwd = base, extra = {}) {
  const r = spawnSync('node', [here('../src/hook/hook.mjs')], { input: typeof ev === 'string' ? ev : JSON.stringify({ cwd, session_id: 'ws', ...ev }), env: { ...env, ...extra }, encoding: 'utf8' });
  return { code: r.status, out: r.stdout ? JSON.parse(r.stdout) : null, err: r.stderr };
}
const say = (prompt, session_id = 'ws', cwd = W) => run({ hook_event_name: 'UserPromptSubmit', prompt, session_id }, cwd).out;
const why = (tool_name, tool_input, session_id = 'ws', cwd = W) => run({ hook_event_name: 'PreToolUse', tool_name, tool_input, session_id }, cwd).out?.hookSpecificOutput;
const use = (...a) => why(...a)?.permissionDecision ?? 'pass';
let url = '';
const get = async r => (await fetch(url + r)).json();
const post = (route, body) => fetch(url + route, { method: 'POST', body: JSON.stringify(body) });
// 작업판 화면이 하는 일: 문서를 받아 검수 끝내고 넘기기
async function review(x) {
  const st = await get('state');
  const doc = await get('doc?rel=' + encodeURIComponent(x.rel));
  const j = await E.analyze(Buffer.from(doc.bytes, 'base64'), doc.alias, { roster: st.roster.names, tags: new Map(st.tags) });
  for (const it of E.itemList(j)) it.reviewed = true;
  const r = await E.apply(j);
  assert.ok(r.gate.ok, doc.alias);
  return { rel: doc.rel, sig: doc.sig, name: r.name, bytes: Buffer.from(r.bytes).toString('base64'), entries: r.entries };
}

test('install: 다섯 폴더·등록·훅·바탕화면 시작 파일', () => {
  const r = spawnSync('node', [here('../src/hook/install.mjs'), W, '--shortcut'], { env: { ...env, PII_SKIP_BUILD: '1' }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  for (const k of ['roster', 'source', 'ai', 'result', 'final']) assert.ok(existsSync(d(k)), k);
  assert.deepEqual(JSON.parse(readFileSync(join(env.PII_HOOK_HOME, 'workspaces.json'), 'utf8')), [W]);
  const hooks = JSON.parse(readFileSync(join(W, '.claude', 'settings.json'), 'utf8')).hooks;
  assert.deepEqual(Object.keys(hooks).sort(), ['PreToolUse', 'SessionStart', 'UserPromptSubmit']);
  const cmd = readFileSync(join(userHome, 'Desktop', '생기부 작업 시작.cmd'), 'utf8');
  assert.match(cmd, /^@echo off\r\nchcp 65001>nul\r\ncd \/d "[^"]+생기부"\r\nclaude\r\n$/);
  assert.match(readFileSync(join(userHome, 'Desktop', '생기부 작업판.cmd'), 'utf8'), /node "[^"]+board\.mjs" "[^"]+생기부" \|\| pause\r\n$/);
  copyFileSync(here('./가짜데이터/명렬표.xlsx'), join(d('roster'), '명렬표.xlsx'));
  for (const [from, to] of [['가정통신문.hwp', '김가람_가정통신문.hwp'], ['성적.xlsx', '성적.xlsx'], ['궁궐응답.csv', '궁궐응답.csv']])
    copyFileSync(here('./가짜데이터/' + from), join(d('source'), to));
});

test('작업 폴더 밖에서 켠 대화에는 보호가 없다', () => {
  assert.equal(use('Bash', { command: 'ls' }, 'other', base), 'pass');
  assert.equal(run({ hook_event_name: 'SessionStart', source: 'startup', session_id: 'other' }, base, { PII_ASK: '0' }).out, null); // 자동화용: 묻지 않음
});

test('작업 폴더에서 켜면 대화가 묶이고 주소는 사용자에게만 보이며, 승인 전에는 2_AI용이 비어 있다', () => {
  const o = run({ hook_event_name: 'SessionStart', source: 'startup' }, W).out;
  url = o.systemMessage.match(/http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]+\//)[0];
  assert.ok(!JSON.stringify(o.hookSpecificOutput).includes(url), '주소는 AI에게 안 알려 줌');
  assert.match(o.hookSpecificOutput.additionalContext, /2_AI용/);
  assert.deepEqual(readdirSync(d('ai')), []);
  for (const s of SECRETS) assert.ok(!JSON.stringify(o).includes(s), '훅 답');
  assert.equal(JSON.parse(readFileSync(join(env.PII_HOOK_HOME, 'sessions', 'ws.json'), 'utf8')).folder, W);
});

test('/state: 명단은 0_명단에서, 문서는 1_원본에서 온다. 서버는 암호 주소로만 열린다', async () => {
  assert.equal((await fetch(new URL('/state', url))).status, 404);
  assert.equal((await fetch(new URL('/' + '0'.repeat(48) + '/state', url))).status, 404);
  assert.match(await (await fetch(url)).text(), /connect-src 'self'/);
  const st = await get('state');
  assert.deepEqual(Object.keys(st).sort(), ['decisions', 'docs', 'finalTimes', 'finals', 'results', 'roster', 'tags']);
  assert.deepEqual(st.roster.files, ['명렬표.xlsx']);
  assert.ok(st.roster.count > 0 && st.roster.bad === 0 && st.roster.names.length === st.roster.count);
  assert.deepEqual(st.docs.map(x => x.name).sort(), ['궁궐응답.csv', '김가람_가정통신문.hwp', '성적.xlsx']);
  assert.ok(!st.docs.some(x => x.name === '명렬표.xlsx'), '명단은 검수 목록에 없다');
  for (const x of st.docs) { assert.equal(x.status, 'pending'); assert.equal(x.stale, false); assert.match(x.alias, /^문서\d\d\.\w+$/); assert.deepEqual(Object.keys(x).sort(), ['alias', 'ext', 'name', 'rel', 'sig', 'stale', 'status']); }
  assert.deepEqual([st.results, st.finals, st.tags], [[], [], []]);
  // 새 파일이 곧바로 보인다
  copyFileSync(here('./가짜데이터/명단.csv'), join(d('source'), '새파일.csv'));
  assert.equal((await get('state')).docs.length, 4);
  const { rmSync } = await import('node:fs');
  rmSync(join(d('source'), '새파일.csv'));
  assert.equal((await get('state')).docs.length, 3);
  assert.equal((await fetch(url + 'doc?rel=' + encodeURIComponent('../0_명단/명렬표.xlsx'))).status, 400);
});

test('승인한 문서만 2_AI용에 생기고(개인정보·원래 이름 없음), 다시 검수하면 거둔다', async () => {
  const docs = (await get('state')).docs;
  for (const x of docs) {
    const body = await review(x);
    assert.equal((await post('approve', { ...body, name: '../' + body.name })).status, 400);
    assert.equal((await post('approve', { ...body, sig: '0:0' })).status, 400);
    const res = await post('approve', body);
    assert.equal(res.status, 200, x.alias + ' ' + await res.text());
  }
  let st = await get('state');
  assert.ok(st.docs.every(x => x.status === 'ok' && !x.stale));
  assert.ok(st.tags.length > 0);
  const before = readdirSync(d('ai')).length;
  assert.equal((await post('retract', { rel: docs[0].rel })).status, 200);
  assert.ok(readdirSync(d('ai')).length < before);
  assert.equal((await get('state')).docs.find(x => x.rel === docs[0].rel).status, 'pending');
  await post('approve', await review(docs[0]));
  const names = readdirSync(d('ai'));
  assert.ok(names.some(n => n.endsWith('.hwpx')) && names.some(n => n.endsWith('.md')) && names.some(n => n.endsWith('.csv')));
  for (const n of names) {
    for (const s of SECRETS) assert.ok(!n.includes(s), '파일 이름');
    if (/\.(md|csv)$/.test(n)) { const t = readFileSync(join(d('ai'), n), 'utf8'); for (const s of SECRETS) assert.ok(!t.includes(s), n); }
  }
});

test('명단이 바뀌면 넘긴 문서에 다시 검수 권함(stale)이 뜬다', async () => {
  copyFileSync(here('./가짜데이터/명단.csv'), join(d('roster'), '추가명단.csv'));
  const st = await get('state');
  assert.deepEqual(st.roster.files.sort(), ['명렬표.xlsx', '추가명단.csv']);
  assert.ok(st.docs.every(x => x.status === 'ok' && x.stale));
  assert.equal((await get('state')).docs.length, 3, '명단 파일은 문서가 아니다');
  const { rmSync } = await import('node:fs');
  rmSync(join(d('roster'), '추가명단.csv'));
  assert.ok((await get('state')).docs.every(x => !x.stale));
});

test('되돌리기: 원본 이름을 따른 완성본에 실제 값이 돌아오고, 경로를 넣은 이름은 거절한다', async () => {
  const st = await get('state');
  const csv = st.docs.find(x => x.ext === 'csv');
  const n = csv.alias.match(/\d\d/)[0];
  const masked = readdirSync(d('ai')).find(f => f.startsWith(`문서${n}`) && f.endsWith('.csv'));
  writeFileSync(join(d('result'), `문서${n}_정리.csv`), readFileSync(join(d('ai'), masked)));
  writeFileSync(join(d('result'), '아무거나.csv'), 'a,b\n1,2\n');
  let s2 = await get('state');
  const r2 = s2.results.find(r => r.name === `문서${n}_정리.csv`);
  assert.deepEqual({ ...r2, mtime: undefined }, { name: `문서${n}_정리.csv`, doc: csv.rel, restored: false, mtime: undefined });
  assert.ok(r2.mtime > 0, '결과에 수정 시각이 붙는다(작업판 정렬용)');
  assert.equal(s2.results.find(r => r.name === '아무거나.csv').doc, null);
  for (const bad of ['../0_명단/명렬표.xlsx', '..\\x.csv', 'a/b.csv', join(d('source'), '성적.xlsx'), '없는파일.csv', '', '..', '.hidden', null]) {
    const res = await post('restore', { name: bad });
    assert.equal(res.status, 400, String(bad));
    assert.ok(!(await res.text()).includes('김가람'));
  }
  const res = await post('restore', { name: `문서${n}_정리.csv` });
  assert.equal(res.status, 200);
  const { final } = await res.json();
  assert.equal(final, csv.name.replace(/\.csv$/, '') + '_정리_완성.csv');
  assert.ok(readFileSync(join(d('final'), final), 'utf8').includes('김가람'));
  s2 = await get('state');
  assert.ok(s2.results.find(r => r.name === `문서${n}_정리.csv`).restored);
  assert.deepEqual(s2.finals, [final]);
  // 문서를 못 찾으면 결과 이름 + _완성
  assert.equal((await (await post('restore', { name: '아무거나.csv' })).json()).final, '아무거나_완성.csv');
  // 명령줄 되돌리기: 개수만 찍는다
  const r = spawnSync('node', [here('../src/hook/restore.mjs'), W, `문서${n}_정리.csv`], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  for (const s of SECRETS) assert.ok(!r.stdout.includes(s));
  // 폴더 열기: 정해진 곳만(시험에서는 실제로 열지 않음)
  assert.equal((await post('open', { where: 'result' })).status, 200);
  assert.equal((await post('open', { where: '../..' })).status, 400);
});

test('막기: 어느 대화도 명단·원본·완성본·저장소를 못 연다', () => {
  for (const s of ['ws', 'other']) {
    for (const f of [join(d('source'), '성적.xlsx'), join(d('roster'), '명렬표.xlsx'), join(d('final'), '궁궐응답_정리_완성.csv'), join(env.PII_HOOK_HOME, 'workspaces.json')]) {
      assert.equal(use('Read', { file_path: f }, s, W), 'deny', f);
      assert.equal(use('Read', { file_path: f }, s, base), 'deny', f);
    }
    assert.equal(use('Read', { file_path: join(d('source'), '성적.xlsx').toUpperCase() }, s, base), process.platform === 'linux' ? 'pass' : 'deny');
    assert.equal(use('Grep', { pattern: '김', path: base }, s, base), 'deny');
    assert.equal(use('Grep', { pattern: '김', path: W }, s, base), 'deny');
    assert.equal(use('Glob', { pattern: '**/*', path: W }, s, base), 'deny');
    assert.equal(use('Write', { file_path: join(d('roster'), 'x.csv'), content: 'x' }, s, base), 'deny');
  }
  assert.equal(use('Bash', { command: `cat "${join(d('source'), '성적.xlsx').replace(/\\/g, '/')}"` }, 'other', base), 'deny');
  assert.equal(use('Bash', { command: 'ls' }, 'other', base), 'pass');
});

test('막기: 작업 폴더 대화는 2_AI용 읽기, 3_AI결과 읽기·쓰기만 된다', () => {
  const o = why('Read', { file_path: join(d('source'), '성적.xlsx') });
  assert.equal(o.permissionDecision, 'deny');
  assert.match(o.permissionDecisionReason, /2_AI용/); // 대신 읽을 마스킹본을 알려 준다
  assert.equal(use('Read', { file_path: join(d('ai'), 'x.md') }), 'pass');
  assert.equal(use('Read', { file_path: join(d('result'), 'x.md') }), 'pass');
  assert.equal(use('Write', { file_path: join(d('ai'), '문서99_마스킹.md'), content: 'x' }), 'deny');
  assert.equal(use('Edit', { file_path: join(d('ai'), readdirSync(d('ai'))[0]), old_string: 'a', new_string: 'b' }), 'deny');
  assert.equal(use('Write', { file_path: join(d('result'), '답.md'), content: 'x' }), 'pass');
  assert.equal(use('Write', { file_path: join(W, '메모.md'), content: 'x' }), 'deny');
  assert.equal(use('Read', { file_path: join(W, '지침', '공통.md') }), 'pass');
  assert.equal(use('Write', { file_path: join(W, '지침', '공통.md'), content: 'x' }), 'pass');
  assert.equal(use('Glob', { pattern: '**/*.md', path: join(W, '지침') }), 'pass');
  assert.equal(use('Read', { file_path: join(W, '지침', '..', '1_원본', '성적.xlsx') }), 'deny');
  assert.equal(use('Write', { file_path: join(W, '.claude', 'settings.json'), content: '{}' }), 'deny');
  assert.equal(use('Glob', { pattern: '**/*' }), 'deny'); // cwd가 작업 폴더 뿌리
  assert.equal(use('Glob', { pattern: '*' , path: d('ai') }), 'pass');
  assert.equal(use('Grep', { pattern: '학생', path: d('result') }), 'pass');
  assert.equal(use('Glob', { pattern: '../**', path: d('ai') }), 'deny');
  for (const t of ['Bash', 'PowerShell']) assert.equal(use(t, { command: 'ls' }), 'deny');
  assert.equal(use('WebFetch', { url: 'https://example.com' }), 'deny');
  assert.equal(use('mcp__notion__notion-create-pages', {}), 'deny');
  assert.equal(use('mcp__ieumoffice__search', { query: 'x' }), 'deny');
  assert.equal(use('mcp__ieumoffice__hwp_read', { file: join(d('ai'), 'a.hwpx') }), 'pass');
  assert.equal(use('mcp__ieumoffice__hwp_read', { file: join(d('source'), 'a.hwp') }), 'deny');
  assert.equal(use('mcp__ieumoffice__hwp_apply', { file: join(d('ai'), 'a.hwpx'), out: join(d('result'), 'b.hwpx') }), 'pass');
  assert.equal(use('mcp__ieumoffice__hwp_apply', { file: join(d('ai'), 'a.hwpx'), out: join(d('ai'), 'b.hwpx') }), 'deny');
});

test('채팅 글의 명단 이름·전화번호, @원본, 옛 명령은 보내기 전에 막는다', () => {
  for (const p of ['김가람 학생 상담 내용 정리해 줘', '번호는 010-1111-2222야']) {
    const o = say(p);
    assert.equal(o.decision, 'block');
    assert.equal(o.hookSpecificOutput.suppressOriginalPrompt, true);
    assert.ok(!o.reason.includes('김가람') && !o.reason.includes('1111'));
  }
  assert.equal(say(`@"${join(d('source'), '성적.xlsx')}" 봐 줘`, 'other', base).decision, 'block');
  assert.match(say(`개인정보 폴더: ${W}`).reason, /저절로/);
  assert.match(say('개인정보 해제: C:\\x').reason, /저절로/);
  assert.match(say('성적 평균을 내 줘').hookSpecificOutput.additionalContext, /승인된 마스킹본/);
});

const sess = id => JSON.parse(readFileSync(join(env.PII_HOOK_HOME, 'sessions', id + '.json'), 'utf8'));
const start = (id, cwd = base, extra = {}) => run({ hook_event_name: 'SessionStart', source: 'startup', session_id: id }, cwd, extra).out;

test('전역 묻기: 작업 폴더 밖에서 켜면 ask, 도구는 모두 막히고 훅 답에 개인정보가 없다', () => {
  const o = start('q1');
  assert.equal(o.systemMessage, '개인정보를 다룰 건가요? 다루면 "개인정보 모드", 아니면 "일반"이라고 입력하세요.');
  assert.match(o.hookSpecificOutput.additionalContext, /먼저.*묻고 기다리세요/s);
  assert.equal(sess('q1').mode, 'ask');
  for (const [t, i] of [['Read', { file_path: join(base, 'a.txt') }], ['Bash', { command: 'ls' }], ['Skill', {}], ['Write', { file_path: join(base, 'a.txt'), content: 'x' }]]) {
    const r = why(t, i, 'q1', base);
    assert.equal(r.permissionDecision, 'deny', t);
    assert.match(r.permissionDecisionReason, /아직 개인정보를 다룰지 정하지 않았습니다/);
  }
  // 아무 말이나 하면 막지 않고 먼저 물으라고 일러 준다
  const p = say('안녕', 'q1', base);
  assert.equal(p.decision, undefined);
  assert.match(p.hookSpecificOutput.additionalContext, /묻고 기다리세요/);
  assert.equal(sess('q1').mode, 'ask');
});

test('전역 묻기: "일반"이면 일반 모드(Bash 됨, 원본은 여전히 막힘), 개인정보 모드로 올라가면 되돌릴 수 없다', () => {
  const n = say('일반', 'q1', base);
  assert.match(n.hookSpecificOutput.additionalContext, /다루지 않겠다고/);
  assert.equal(sess('q1').mode, 'normal');
  assert.equal(use('Bash', { command: 'ls' }, 'q1', base), 'pass');
  assert.equal(use('Read', { file_path: join(d('source'), '성적.xlsx') }, 'q1', base), 'deny');
  assert.equal(say('일반', 'q1', base), null);
  // 일반 → 개인정보 모드 (등록된 작업 폴더가 하나)
  const o = say('개인정보 모드.', 'q1', base);
  const link = o.systemMessage.match(/http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]+\//)?.[0];
  assert.ok(link, '주소는 사용자에게');
  assert.ok(!JSON.stringify(o.hookSpecificOutput).includes(link), '주소는 AI에게 안 알려 줌');
  assert.match(o.hookSpecificOutput.additionalContext, /2_AI용/);
  assert.deepEqual([sess('q1').mode, sess('q1').folder], ['private', W]);
  assert.equal(use('Bash', { command: 'ls' }, 'q1', base), 'deny');
  assert.equal(use('Read', { file_path: join(d('ai'), 'x.md') }, 'q1', base), 'pass');
  for (const t of ['일반', '아니요', '일반 모드!']) {
    const b = say(t, 'q1', base);
    assert.equal(b.decision, 'block');
    assert.match(b.reason, /끌 수 없어요/);
  }
  assert.equal(say('개인정보모드', 'q1', base).systemMessage.startsWith('이미 개인정보 모드'), true);
  assert.equal(sess('q1').mode, 'private');
  // 개인정보 모드 중에도 이름 차단은 그대로
  assert.equal(say('김가람 정리해 줘', 'q1', base).decision, 'block');
});

test('전역 묻기: 세션 파일이 없으면 일반, PII_ASK=0이면 묻지 않고 일반', () => {
  assert.equal(use('Bash', { command: 'ls' }, 'nofile', base), 'pass');
  assert.equal(say('안녕', 'nofile', base), null);
  assert.equal(start('auto', base, { PII_ASK: '0' }), null);
  assert.equal(sess('auto').mode, 'normal');
  assert.equal(use('Bash', { command: 'ls' }, 'auto', base), 'pass');
  assert.equal(use('Bash', { command: 'ls' }, 'q1x', base), 'pass');
  // 작업 폴더 안에서 켜면 ask 없이 바로 개인정보 모드
  const o = start('inW', W);
  assert.match(o.systemMessage, /개인정보 보호 켬/);
  assert.equal(sess('inW').mode, 'private');
});

test('전역 묻기: 작업 폴더가 여럿이면 이름을 고르게 하고, 없으면 만드는 법을 알려 준다', () => {
  const W2 = join(base, '상담기록');
  const store = join(env.PII_HOOK_HOME, 'workspaces.json');
  const orig = readFileSync(store, 'utf8');
  try {
    writeFileSync(store, '[]');
    start('m0');
    const none = say('개인정보 모드', 'm0', base);
    assert.equal(none.decision, 'block');
    assert.match(none.reason, /install\.mjs <작업폴더>/);
    assert.equal(sess('m0').mode, 'ask');
    const r = spawnSync('node', [here('../src/hook/install.mjs'), W2], { env: { ...env, PII_SKIP_BUILD: '1' }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    writeFileSync(store, JSON.stringify([W, W2]));
    start('m1');
    const many = say('개인정보 모드', 'm1', base);
    assert.equal(many.decision, 'block');
    assert.ok(many.reason.includes('생기부') && many.reason.includes('상담기록') && !many.reason.includes(base), '이름만 나열');
    assert.equal(sess('m1').mode, 'ask');
    assert.equal(say('개인정보 모드: 없는폴더', 'm1', base).decision, 'block');
    const ok = say('개인정보 모드: 상담기록', 'm1', base);
    assert.equal(ok.decision, undefined);
    assert.deepEqual([sess('m1').mode, sess('m1').folder], ['private', W2]);
    assert.equal(say('개인정보 모드: 생기부', 'm1', base).decision, 'block', '다른 폴더로 옮기기 불가');
    start('m2');
    assert.equal(sess('m2').mode, 'ask');
    say('개인정보 모드: ' + W.toUpperCase(), 'm2', base); // 경로로도 고른다
    assert.equal(sess('m2').folder, process.platform === 'linux' ? undefined : W);
  } finally { writeFileSync(store, orig); }
});

test('install --global: 전역 설정에 걸고 작업 폴더의 겹친 훅을 빼며, 전역이 있으면 작업 폴더에는 걸지 않는다', () => {
  const gfile = join(userHome, '.claude', 'settings.json');
  const wfile = join(W, '.claude', 'settings.json');
  const sh = (...a) => spawnSync('node', [here('../src/hook/install.mjs'), ...a], { env: { ...env, PII_SKIP_BUILD: '1' }, encoding: 'utf8' });
  mkdirSync(join(userHome, '.claude'), { recursive: true });
  writeFileSync(gfile, JSON.stringify({ model: 'x', hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo' }] }] } }));
  const wset = JSON.parse(readFileSync(wfile, 'utf8'));
  wset.hooks.PreToolUse.push({ matcher: 'Edit', hooks: [{ type: 'command', command: 'other' }] });
  writeFileSync(wfile, JSON.stringify(wset));
  const r = sh('--global');
  assert.equal(r.status, 0, r.stderr);
  const g = JSON.parse(readFileSync(gfile, 'utf8'));
  assert.equal(g.model, 'x');
  assert.deepEqual(Object.keys(g.hooks).sort(), ['PreToolUse', 'SessionStart', 'UserPromptSubmit']);
  assert.equal(g.hooks.PreToolUse.length, 2); // 남의 훅은 그대로
  assert.ok(readdirSync(join(userHome, '.claude')).some(f => f.startsWith('settings.json.backup-')));
  const w = JSON.parse(readFileSync(wfile, 'utf8'));
  assert.deepEqual(Object.keys(w.hooks), ['PreToolUse']);
  assert.equal(w.hooks.PreToolUse.length, 1);
  assert.equal(w.hooks.PreToolUse[0].hooks[0].command, 'other');
  // 전역이 있을 때 작업 폴더 등록: 폴더만 만들고 훅은 안 건다
  const r2 = sh(W);
  assert.equal(r2.status, 0, r2.stderr);
  assert.match(r2.stdout, /전역 훅이 이미/);
  assert.ok(!JSON.stringify(JSON.parse(readFileSync(wfile, 'utf8'))).includes('hook.mjs'));
  assert.ok(JSON.parse(readFileSync(join(env.PII_HOOK_HOME, 'workspaces.json'), 'utf8')).includes(W));
  // 빼기
  const r3 = sh('--global', '--remove');
  assert.equal(r3.status, 0, r3.stderr);
  const g2 = JSON.parse(readFileSync(gfile, 'utf8'));
  assert.deepEqual(Object.keys(g2.hooks), ['PreToolUse']);
  assert.equal(g2.hooks.PreToolUse[0].hooks[0].command, 'echo');
  assert.equal(g2.model, 'x');
  // 전역이 없으면 다시 작업 폴더에 건다
  assert.match(sh(W).stdout, /훅을 걸었어요/);
  assert.ok(JSON.stringify(JSON.parse(readFileSync(wfile, 'utf8'))).includes('hook.mjs'));
});


test('훅이 고장 나면 통과시키지 않고 막는다(exit 2)', () => {
  assert.equal(run('깨진 입력').code, 2);
  writeFileSync(join(env.PII_HOOK_HOME, 'workspaces.json'), '{깨짐');
  assert.equal(run({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: join(d('source'), '성적.xlsx') } }).code, 2);
});
