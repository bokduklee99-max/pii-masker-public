// 작업판 서버 흐름에서 명렬 학번 묶기: 날짜를 달리해 넘긴 문서도 같은 학생은 같은 코드. 가짜 데이터만 쓴다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as E from '../src/engine/index.js';

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'pii-students-')));
process.env.PII_HOOK_HOME = join(base, '저장소'); // 실제 ~/.pii-masker 를 건드리지 않게, 불러오기 전에 정한다
const S = await import('../src/hook/sync.mjs');
const W = join(base, '생기부');
const dir = k => join(W, { roster: '0_명단', source: '1_원본', ai: '2_AI용', result: '3_AI결과', final: '4_완성본' }[k]);
const bom = s => '﻿' + s;

// 작업판 화면이 하는 일: 문서를 받아 명렬과 함께 찾고, 동명이인은 사람이 고르고, 넘긴다
async function reviewAndApprove(rel, pick) {
  const st = await S.state(W);
  const doc = await S.docBytes(W, rel);
  const job = await E.analyze(Buffer.from(doc.bytes, 'base64'), doc.alias, { roster: st.roster.names, students: st.roster.students, tags: new Map(st.tags) });
  if (pick) pick(job);
  for (const it of E.itemList(job)) it.reviewed = true;
  const r = await E.apply(job);
  assert.ok(r.gate.ok, JSON.stringify(r.gate.problems));
  await S.approve(W, { rel: doc.rel, sig: doc.sig, name: r.name, bytes: Buffer.from(r.bytes).toString('base64'), entries: r.entries });
  return readFileSync(join(dir('ai'), r.name), 'utf8');
}

test('작업판: 명렬 학번으로 다른 날 넘긴 문서의 같은 학생을 한 코드로 묶고, 되돌리면 실제 이름', async () => {
  S.makeDirs(W);
  writeFileSync(join(dir('roster'), '1학년 명렬.csv'), bom('학번,이름\n10301,김하늘\n10315,김하늘\n10302,박도윤\n'));
  writeFileSync(join(dir('source'), '1학년3반_수행.csv'), bom('학번,이름,인물조사\n10301,김하늘,안창호\n10315,김하늘,유관순\n10302,박도윤,김구\n'));
  let st = await S.state(W);
  assert.deepEqual(st.roster.students.map(s => s.id), ['10301', '10315', '10302']);
  const a = await reviewAndApprove('1학년3반_수행.csv');
  const code = (t, kind, i) => t.trim().split(/\r?\n/)[i].split(',')[kind].slice(-4, -1);
  const c301 = code(a, 0, 1), c315 = code(a, 0, 2), c302 = code(a, 0, 3);
  assert.equal(code(a, 1, 1), c301); assert.equal(code(a, 1, 2), c315);
  assert.notEqual(c301, c315);

  // 다음 날: 학생이 직접 쓴 탐구 질문 자료(학번 열 없음, 동명이인은 고른다)
  writeFileSync(join(dir('source'), '1학년3반_탐구질문.csv'), bom('이름,답\n김하늘,첫째\n도윤이,둘째\n10302 박도윤,셋째\n'));
  st = await S.state(W);
  const b = await reviewAndApprove('1학년3반_탐구질문.csv', job => {
    const amb = E.itemList(job).filter(i => i.ambiguous);
    assert.equal(amb.length, 1);
    E.chooseStudent(job, amb[0], '10315');
  });
  const rows = b.trim().split(/\r?\n/).slice(1).map(l => l.split(',')[0]);
  assert.equal(rows[0], `[학생_${c315}]`);
  assert.equal(rows[1], `[이름_${c302}]이`);
  assert.equal(rows[2], `[학번_${c302}] [학생_${c302}]`);

  // AI 결과를 되돌리면 같은 학생은 같은 실제 이름
  writeFileSync(join(dir('result'), '04과세특_결과.md'), `[학생_${c315}]은 유관순을 조사하고 첫째 질문을 함. [학생_${c302}]은 김구를 조사함.`);
  const { final } = await S.restoreResult(W, '04과세특_결과.md');
  assert.equal(readFileSync(join(dir('final'), final), 'utf8'), '김하늘은 유관순을 조사하고 첫째 질문을 함. 박도윤은 김구를 조사함.');
  for (const n of readdirSync(dir('ai'))) for (const s of ['김하늘', '박도윤', '10301', '10315', '10302']) assert.ok(!readFileSync(join(dir('ai'), n), 'utf8').includes(s), n + ' ' + s);
});

test('작업판: 결정 장부와 열 건너뛰기가 작업 폴더에 남아 다음 문서·다시 검수에 이어진다', async () => {
  writeFileSync(join(dir('source'), '1학년3반_글쓰기.csv'), bom('학번,이름,점수,글\n10302,박도윤,9,홍길순 님께 배운 내용\n'));
  let st = await S.state(W);
  const doc = await S.docBytes(W, '1학년3반_글쓰기.csv');
  const decisions = new Map(st.decisions);
  decisions.set(E.colKey('점수'), { action: 'skip' });
  const job = await E.analyze(Buffer.from(doc.bytes, 'base64'), doc.alias, { roster: st.roster.names, students: st.roster.students, tags: new Map(st.tags), decisions });
  const it = E.itemList(job).find(i => i.value === '홍길순');
  assert.equal(it.reviewed, false, '처음 보는 이름 후보는 사람이 본다');
  it.action = 'keep'; it.reviewed = true;
  assert.ok(E.itemList(job).every(i => i.reviewed), '명렬 학생·학번은 미리 확인됨');
  const r = await E.apply(job);
  await S.approve(W, { rel: doc.rel, sig: doc.sig, name: r.name, bytes: Buffer.from(r.bytes).toString('base64'), entries: r.entries, decisions: E.decisionsOf(job), allow: job.docTerms });
  st = await S.state(W);
  const saved = new Map(st.decisions);
  assert.deepEqual(saved.get('홍길순'), { action: 'keep' });
  assert.deepEqual(saved.get(E.colKey('점수')), { action: 'skip' });
  assert.ok(![...saved.keys()].some(k => k.includes('박도윤')), '명렬 학생 이름은 장부에 안 남김');
  // 다시 검수: 장부만으로 모두 확인된 상태로 열린다
  const again = await E.analyze(Buffer.from(doc.bytes, 'base64'), doc.alias, { roster: st.roster.names, students: st.roster.students, tags: new Map(st.tags), decisions: saved });
  assert.ok(E.reviewState(again).done, '새로 물을 게 없음');
  assert.ok(E.columnsOf(again).find(c => c.header === '점수').skipped);
});
