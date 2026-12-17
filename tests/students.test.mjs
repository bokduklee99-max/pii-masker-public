// 명렬 기준 학생 묶기 시험 — 가짜 학생만 쓴다. 실행: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import * as E from '../src/engine/index.js';

// 김하늘이 두 명(동명이인)
const STUDENTS = [
  { id: '10301', name: '김하늘' }, { id: '10315', name: '김하늘' },
  { id: '10302', name: '박도윤' }, { id: '10303', name: '최서아' }, { id: '10404', name: '정민재' },
];
const ROSTER = [...new Set(STUDENTS.map(s => s.name))];
const csv = s => new TextEncoder().encode('﻿' + s);
const text = b => new TextDecoder().decode(b).replace(/^﻿/, '');
// 작업판처럼: 대응표(entries)에서 이름표 장부를 다시 만든다
const tagsFrom = entries => new Map(Object.entries(entries).map(([t, e]) => [e.key ?? e.value, t]));
const codeOf = (entries, sid) => [...new Set(Object.entries(entries).filter(([, e]) => e.sid === sid).map(([t]) => t.slice(-4, -1)))];

async function mask(src, name, entries = {}, { students = STUDENTS, pick } = {}) {
  const job = await E.analyze(csv(src), name, { roster: ROSTER, students, tags: tagsFrom(entries) });
  if (pick) pick(job);
  for (const it of E.itemList(job)) it.reviewed = true;
  const r = await E.apply(job);
  assert.deepEqual(r.gate.problems, [], name + ' 검문');
  return { job, r, out: text(r.bytes), entries: { ...entries, ...r.entries } };
}

test('명렬 학생: 다른 날 넘긴 문서에서도 같은 코드, 학번·이름·변형은 같은 글자', async () => {
  const a = await mask('학번,이름,인물조사\n10301,김하늘,안창호\n10315,김하늘,유관순\n10302,박도윤,김구\n10303,최서아,윤봉길\n', '문서01.csv');
  const c = sid => { const x = codeOf(a.entries, sid); assert.equal(x.length, 1, sid); return x[0]; };
  assert.notEqual(c('10301'), c('10315'), '동명이인은 같은 줄 학번으로 가린다');
  assert.match(a.out, new RegExp(`\\[학번_${c('10301')}\\],\\[학생_${c('10301')}\\],안창호`));
  assert.match(a.out, new RegExp(`\\[학번_${c('10315')}\\],\\[학생_${c('10315')}\\],유관순`));

  // 학번만 있는 자료(다음 날)
  const b = await mask('학번,점수\n10301,18\n10302,15\n', '문서02.csv', a.entries);
  assert.match(b.out, new RegExp(`\\[학번_${c('10301')}\\],18`));
  assert.match(b.out, new RegExp(`\\[학번_${c('10302')}\\],15`));

  // 학생이 직접 쓴 이름(또 다른 날): 띄어쓰기·부르는 말·학번 붙여 쓰기·여러 학번 모양
  const d = await mask('이름,답\n도윤이,질문\n최 서아,질문\n10302박도윤,질문\n1-3-15 김하늘,질문\n3반 3번,질문\n', '문서03.csv', b.entries);
  const lines = d.out.trim().split(/\r?\n/).slice(1).map(l => l.split(',')[0]);
  assert.equal(lines[0], `[이름_${c('10302')}]이`);
  assert.equal(lines[1], `[학생_${c('10303')}]`);
  assert.equal(lines[2], `[학번_${c('10302')}][학생_${c('10302')}]`);
  assert.equal(lines[3], `[학번_${c('10315')}] [학생_${c('10315')}]`, '같은 줄 학번으로 동명이인을 가린다');
  assert.equal(lines[4], `[학번_${c('10303')}]`, '한 학년 명렬이면 반·번호도 학번');

  // 되돌리면 명렬의 바른 값으로
  const back = text((await E.restore(d.r.bytes, d.r.name, d.entries)).bytes);
  assert.ok(back.includes('도윤이,') && back.includes('최서아,') && back.includes('10302박도윤,') && back.includes('10315 김하늘,') && back.includes('10303,'), back);
  // AI가 쓴 글도 같은 학생으로 되돌린다
  const ai = new TextEncoder().encode(`[학생_${c('10315')}]은 유관순을 조사함. [이름_${c('10302')}]이는 질문함.`);
  assert.equal(text((await E.restore(ai, '결과.md', d.entries)).bytes), '김하늘은 유관순을 조사함. 도윤이는 질문함.');
});

test('동명이인인데 줄에 학번이 없으면 줄마다 고르기 전에는 넘기지 않는다', async () => {
  const base = await mask('학번,이름\n10301,김하늘\n10315,김하늘\n', '문서01.csv');
  const src = '이름,답\n김하늘,첫째 질문\n김하늘,둘째 질문\n박도윤,셋째 질문\n';
  const job = await E.analyze(csv(src), '문서02.csv', { roster: ROSTER, students: STUDENTS, tags: tagsFrom(base.entries) });
  const amb = E.itemList(job).filter(i => i.ambiguous);
  assert.equal(amb.length, 2, '줄마다 따로');
  assert.deepEqual(amb[0].choices.sort(), ['10301', '10315']);
  for (const it of E.itemList(job)) it.reviewed = true;
  assert.equal(E.reviewState(job).done, false);
  await assert.rejects(E.apply(job), /동명이인이 2곳/);
  assert.equal(E.studentLabel(job, '10315'), '김하늘 · 10315');

  const r = await mask(src, '문서02.csv', base.entries, { pick: j => { const [x, y] = E.itemList(j).filter(i => i.ambiguous); E.chooseStudent(j, x, '10315'); E.chooseStudent(j, y, '10301'); } });
  const [l1, l2] = r.out.trim().split(/\r?\n/).slice(1);
  assert.ok(l1.startsWith(`[학생_${codeOf(base.entries, '10315')[0]}],`), l1);
  assert.ok(l2.startsWith(`[학생_${codeOf(base.entries, '10301')[0]}],`), l2);

  // 명렬을 고쳐 다시 찾아도 고른 것이 이어진다
  const again = await E.analyze(csv(src), '문서02.csv', { roster: ROSTER, students: STUDENTS, tags: tagsFrom(r.entries) });
  E.carryDecisions(r.job, again);
  assert.equal(E.itemList(again).filter(i => i.ambiguous).length, 0);
});

test('명렬에 없는 이름은 한 글자 다른 학생을 알려 주고, 고르면 그 학생 코드', async () => {
  const job = await E.analyze(csv('학번,이름\n10404,정민제\n'), '문서01.csv', { roster: ROSTER, students: STUDENTS, tags: new Map() });
  const off = E.itemList(job).find(i => i.offRoster);
  assert.equal(off.value, '정민제');
  assert.deepEqual(off.choices, ['10404']);
  E.chooseStudent(job, off, '10404');
  for (const it of E.itemList(job)) it.reviewed = true;
  const r = await E.apply(job);
  const [, row] = text(r.bytes).trim().split(/\r?\n/);
  const [h, n] = row.split(',');
  assert.equal(h.slice(-4), n.slice(-4), '학번과 이름이 같은 글자');
  assert.equal(E.studentSummary(job).linked, 1);
});

test('명렬 학생이 아닌 사람의 이름표는 학생 코드와 글자가 겹치지 않는다', async () => {
  const r = await mask('학번,이름,담임\n10301,김하늘,최선생\n10302,박도윤,최선생\n', '문서01.csv');
  const codes = Object.keys(r.entries).map(t => t.slice(-4, -1));
  const studentCodes = new Set(Object.values(r.entries).filter(e => e.sid).map(e => e.sid));
  assert.equal(studentCodes.size, 2);
  const teacher = Object.entries(r.entries).find(([, e]) => e.value === '최선생');
  assert.ok(teacher, '교사도 바꿈');
  assert.equal(codes.filter(c => c === teacher[0].slice(-4, -1)).length, 1, '교사 글자는 혼자');
});

test('명렬(학번 없이)만 주면 예전처럼 이름 글자로만 묶는다', async () => {
  const job = await E.analyze(csv('이름\n김하늘\n김하늘\n'), '문서01.csv', { roster: ROSTER });
  assert.equal(E.studentSummary(job), null);
  assert.equal(E.itemList(job).filter(i => i.value === '김하늘').length, 1);
});

async function xlsx(sheets) {
  const z = new JSZip();
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  z.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
  z.file('xl/workbook.xml', `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`);
  z.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="x" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`);
  sheets.forEach((s, i) => z.file(`xl/worksheets/sheet${i + 1}.xml`, `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${s.rows.map((row, r) => `<row r="${r + 1}">${row.map((v, c) => `<c r="${String.fromCharCode(65 + c)}${r + 1}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`).join('')}</row>`).join('')}</sheetData></worksheet>`));
  return z.generateAsync({ type: 'uint8array' });
}

test('명렬표에서 학번 읽기: 학번 열 / 학년·반·번호 열 / 반별 시트와 파일 이름', async () => {
  const a = await E.rosterFromFile(csv('학번,이름\n10301,김하늘\n10302,박도윤\n합계,\n'), '명렬.csv');
  assert.deepEqual(a.students, [{ id: '10301', name: '김하늘' }, { id: '10302', name: '박도윤' }]);
  const b = await E.rosterFromFile(csv('학년,반,번호,성 명\n1,3,15,김하늘\n1,10,2,최서아\n'), '명렬.csv');
  assert.deepEqual(b.students, [{ id: '10315', name: '김하늘' }, { id: '11002', name: '최서아' }]);
  const c = await E.rosterFromFile(await xlsx([
    { name: '3반', rows: [['번호', '이름'], ['1', '김하늘'], ['15', '김하늘']] },
    { name: 'Sheet2', rows: [['2026학년도 4반 명렬'], ['번호', '이름'], ['4', '정민재']] },
  ]), '2026 1학년 전체 명렬.xlsx');
  assert.deepEqual(c.students, [{ id: '10301', name: '김하늘' }, { id: '10315', name: '김하늘' }, { id: '10404', name: '정민재' }]);
  assert.deepEqual(c.names, ['김하늘', '정민재']);
  const d = await E.rosterFromFile(csv('번호,이름\n1,김하늘\n'), '명단.csv');
  assert.deepEqual(d.students, [], '학년·반을 모르면 학번을 만들지 않는다');
});
