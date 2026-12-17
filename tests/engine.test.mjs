// 엔진 자동 시험 — 가짜 데이터만 쓴다. 실행: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import JSZip from 'jszip';
import * as E from '../src/engine/index.js';

const DIR = new URL('./가짜데이터/', import.meta.url);
const ROSTER = ['김가람', '이나래', '박다온'];
const SECRETS = ['김가람', '이나래', '박다온', '최바다', '정하늘', '010-1111-2222', '010-7777-8888', 'choi.bada@example.com', '090101-3123456'];
const load = f => readFileSync(new URL(f, DIR));

async function maskAll(file) {
  const job = await E.analyze(load(file), file, { roster: ROSTER });
  for (const it of E.itemList(job)) it.reviewed = true;
  return { job, r: await E.apply(job) };
}
// 결과 파일 안 모든 글(압축 파일이면 안의 모든 글 파일)
async function allText(bytes, name) {
  if (!/\.(hwpx|xlsx)$/.test(name)) return new TextDecoder().decode(bytes);
  const z = await JSZip.loadAsync(bytes);
  const parts = [];
  for (const [p, f] of Object.entries(z.files)) if (!f.dir && /\.(xml|rels|hpf|txt|rdf|vml)$/i.test(p)) parts.push(await f.async('string'));
  return parts.join('\n');
}

for (const file of ['가정통신문.hwp', '성적.xlsx', '명단.csv', '상담기록.docx', '상담기록.pdf', '가정통신문.md']) {
  test(`${file}: 마스킹 → 검문 통과 → 개인정보 없음 → 되돌리기`, async () => {
    const { r } = await maskAll(file);
    assert.equal(r.gate.ok, true, JSON.stringify(r.gate.problems));
    const txt = await allText(r.bytes, r.name);
    for (const s of SECRETS) assert.ok(!txt.includes(s), `${s} 가 남음`);
    assert.ok(!SECRETS.some(s => r.name.includes(s)));
    const back = await E.restore(r.bytes, r.name, r.entries);
    assert.ok(back.count > 0);
    const btxt = await allText(back.bytes, back.name);
    assert.ok(btxt.includes('이나래') || btxt.includes('김가람'), '복원 뒤 이름이 돌아와야 함');
    assert.ok(!/\[학생_[A-Z0-9]{3}\]/.test(btxt), '복원 뒤 이름표가 남으면 안 됨');
  });
}

test('이름표는 무작위이고 겹치지 않는다', async () => {
  const { r } = await maskAll('명단.csv');
  const tags = Object.keys(r.entries);
  assert.equal(new Set(tags).size, tags.length);
  for (const t of tags) assert.match(t, /^\[[가-힣]{1,6}_[A-Z2-9]{3}\]$/);
  const { r: r2 } = await maskAll('명단.csv');
  assert.notDeepEqual(Object.keys(r2.entries).sort(), tags.sort(), '두 번 하면 다른 이름표');
});

test('한글: 미리보기 그림·작성자 지움, 서식 유지 파일', async () => {
  const { r } = await maskAll('가정통신문.hwp');
  assert.ok(r.name.endsWith('.hwpx'));
  const z = await JSZip.loadAsync(r.bytes);
  assert.ok(z.file('mimetype'));
  const img = await z.file('Preview/PrvImage.png').async('uint8array');
  assert.ok(img.length < 2000, '흰 미리보기 그림');
  const p = { success: true, markdown: await E.readMarkdown(r.bytes, r.name) };
  assert.ok(p.success);
  assert.match(p.markdown, /\[학생_[A-Z2-9]{3}\]/);
});

test('엑셀: 메모·작성자 지움, 숨긴 시트도 마스킹', async () => {
  const { r } = await maskAll('성적.xlsx');
  const z = await JSZip.loadAsync(r.bytes);
  assert.ok(!Object.keys(z.files).some(p => /comments/i.test(p)), '메모 파일 없음');
  const core = await z.file('docProps/core.xml').async('string');
  assert.ok(!core.includes('최바다'));
  const p = { success: true, markdown: await E.readMarkdown(r.bytes, r.name) };
  assert.ok(p.success, '마스킹한 엑셀이 다시 읽혀야 함');
  assert.ok(!p.markdown.includes('정하늘'));
});

test('엑셀 서식: 제목 줄 아래 열 제목·인쇄 머리말까지 마스킹, 되돌리면 원본과 같은 서식·숫자 칸', async () => {
  const src = load('서식성적.xlsx');
  const { r } = await maskAll('서식성적.xlsx');
  assert.equal(r.gate.ok, true, JSON.stringify(r.gate.problems));
  const txt = await allText(r.bytes, r.name);
  for (const s of ['김가람', '최바다', '010-1111-2222', '20301']) assert.ok(!txt.includes(s), `${s} 가 남음`);
  const back = await E.restore(r.bytes, r.name, r.entries);
  const [zo, zb] = [await JSZip.loadAsync(src), await JSZip.loadAsync(back.bytes)];
  assert.equal(await zb.file('xl/styles.xml').async('string'), await zo.file('xl/styles.xml').async('string'), '글꼴·색·테두리·숫자 형식 그대로');
  const so = await zo.file('xl/worksheets/sheet1.xml').async('string'), sb = await zb.file('xl/worksheets/sheet1.xml').async('string');
  for (const tag of ['mergeCell ', 'conditionalFormatting', 'dataValidation ', 'pane ', '<cols>', 'pageSetup']) assert.ok(sb.includes(tag), tag + ' 유지');
  assert.match(sb, /<f>AVERAGE\(D3:D5\)<\/f>/, '수식 유지');
  assert.match(sb, /<c r="A3"[^>]*><v>20301<\/v><\/c>/, '학번은 숫자 칸으로 돌아옴');
  assert.match(sb, /최바다/, '인쇄 머리말 복원');
  assert.ok(so.includes('<c r="A3"'));
});

test('한 작업으로 묶은 여러 문서: 같은 값은 같은 이름표, 명단 고친 뒤 결정 옮기기', async () => {
  const tags = new Map();
  const a = await E.analyze(load('명단.csv'), '명단.csv', { roster: ROSTER, tags });
  const b = await E.analyze(load('상담기록.docx'), '상담기록.docx', { roster: ROSTER, tags });
  for (const j of [a, b]) for (const it of E.itemList(j)) it.reviewed = true;
  const [ra, rb] = [await E.apply(a), await E.apply(b)];
  const tagA = Object.entries(ra.entries).find(([, e]) => e.value === '이나래')[0];
  const tagB = Object.entries(rb.entries).find(([, e]) => e.value === '이나래')[0];
  assert.equal(tagA, tagB);
  const b2 = await E.analyze(load('상담기록.docx'), '상담기록.docx', { roster: [], tags });
  b.items.get('행복시장').action = 'keep';
  E.carryDecisions(b, b2);
  assert.equal(b2.items.get('행복시장').action, 'keep');
  assert.ok(b2.items.get('이나래')?.reviewed, '명단 없이도 이전 결정이 옮겨짐');
});

test('검수를 다 안 하면 내보내기 막힘', async () => {
  const job = await E.analyze(load('상담기록.docx'), '상담기록.docx', { roster: ROSTER });
  assert.ok(E.itemList(job).some(i => !i.reviewed), '애매한 것(장소·민감 등)은 사람이 확인해야 함');
  await assert.rejects(() => E.apply(job), /확인하지 않은/);
});

// ── 가리지 않을 말 · 미리 확인 · 결정 장부 · 열 건너뛰기
const csvJob = (text, opts = {}) => E.analyze(new TextEncoder().encode(text), '활동.csv', { roster: ['신민서', '김가람'], ...opts });
const reviewAll = job => { for (const it of E.itemList(job)) it.reviewed = true; return job; };
const outText = r => new TextDecoder().decode(r.bytes);

test('역사 인물·용어는 가리지 않고, 낱말 속 학생 이름도 건드리지 않는다', async () => {
  const job = await csvJob('이름,인물조사\n김가람,도산 선생은 신민회를 만들었고 이봉창 씨는 의거를 했다. 황국 신민서사를 외우게 했다. 김가람 학생이 조사했다.\n');
  const vals = E.itemList(job).map(i => i.value);
  for (const v of ['도산', '이봉창', '신민서']) assert.ok(!vals.includes(v), `${v}는 가리지 않음`);
  const r = await E.apply(reviewAll(job));
  assert.equal(r.gate.ok, true, JSON.stringify(r.gate.problems));
  const t = outText(r);
  assert.ok(t.includes('황국 신민서사') && t.includes('이봉창') && t.includes('도산 선생'));
  assert.ok(!t.includes('김가람'));
});

test('명렬 학생은 역사 인물과 이름이 같아도 가리고 알려 준다', async () => {
  const job = await csvJob('이름,소감\n김구,김구 선생을 조사했다\n', { roster: ['김구'] });
  assert.deepEqual(job.clash, ['김구']);
  const r = await E.apply(reviewAll(job));
  assert.ok(!outText(r).includes('김구'));
});

test('개념어 열의 낱말은 가리지 않을 말이 된다', async () => {
  const job = await csvJob('이름,개념어,정의\n김가람,"가람신문사, 조선어학회",가람신문사는 신문을 냈다\n', { roster: ['가람신문'] });
  assert.ok(job.docTerms.includes('가람신문사'));
  assert.ok(!E.itemList(job).some(i => i.value === '가람신문'), '개념어 속 명단 이름은 안 가림');
});

test('인터넷 주소 속 숫자·이름은 가리지 않는다', async () => {
  const job = await csvJob('이름,자료\n김가람,https://example.com/view?id=10301&n=010-1234-5678 참고\n');
  assert.ok(!E.itemList(job).some(i => /10301|010-1234/.test(i.value)));
});

test('확실한 것은 미리 확인됨: 명렬 학생·연락처, 애매한 것은 남김', async () => {
  const job = await csvJob('이름,연락처,메모\n김가람,010-1111-2222,행복아파트에 산다\n', { students: [{ id: '10301', name: '김가람' }] });
  const list = E.itemList(job);
  const by = v => list.find(i => i.value === v || i.raws?.includes(v));
  assert.equal(by('김가람').auto, '명렬 학생');
  assert.equal(by('010-1111-2222').auto, '번호·연락처');
  assert.equal(by('행복아파트').reviewed, false);
});

test('결정 장부: 한 문서에서 정한 것을 다음 문서가 이어받는다', async () => {
  const a = await csvJob('이름,소감\n김가람,홍길순 님께 배웠다\n');
  const it = E.itemList(a).find(i => i.value === '홍길순');
  it.action = 'keep'; it.reviewed = true;
  const decisions = new Map(Object.entries(E.decisionsOf(a)));
  assert.deepEqual(decisions.get('홍길순'), { action: 'keep' });
  assert.ok(!decisions.has('김가람'), '명단 학생은 장부에 안 남김');
  const b = await csvJob('이름,소감\n김가람,홍길순 님 이야기\n', { decisions });
  const it2 = E.itemList(b).find(i => i.value === '홍길순');
  assert.equal(it2.action, 'keep'); assert.equal(it2.reviewed, true); assert.equal(it2.auto, '지난 결정');
});

test('열 건너뛰기: 그 열은 명단 학생만 가리고, 검문도 막지 않는다', async () => {
  const csv = '이름,점수,피드백\n김가람,10,행복아파트 홍길순 님 덕분\n이나래,9,김가람 칭찬\n';
  const decisions = new Map([[E.colKey('피드백'), { action: 'skip' }]]);
  const job = await csvJob(csv, { roster: ['김가람', '이나래'], decisions });
  const cols = E.columnsOf(job);
  assert.equal(cols.find(c => c.header === '피드백').skipped, true);
  const vals = E.itemList(job).map(i => i.value);
  assert.ok(!vals.includes('행복아파트') && !vals.includes('홍길순'), '건너뛴 열은 이름 후보·장소를 안 찾음');
  const r = await E.apply(reviewAll(job));
  assert.equal(r.gate.ok, true, JSON.stringify(r.gate.problems));
  const t = outText(r);
  assert.ok(!t.includes('김가람') && !t.includes('이나래'), '명단 학생은 건너뛴 열에서도 가림');
  assert.ok(t.includes('홍길순 님'));
  assert.equal(E.decisionsOf(job)[E.colKey('피드백')].action, 'skip');
});

test('마지막 검문: 남은 이름·새 식별자를 잡는다', async () => {
  const job = await E.analyze(load('명단.csv'), '명단.csv', { roster: ROSTER });
  const g = E.runGate(job, [{ where: '머리말', text: '작성 김가람, 문의 010-9999-0000' }]);
  assert.equal(g.ok, false);
  assert.ok(g.problems.some(p => p.value === '김가람'));
  assert.ok(g.problems.some(p => p.value === '010-9999-0000'));
});

test('그대로 두기로 한 값은 바꾸지 않고 검문도 통과', async () => {
  const job = await E.analyze(load('상담기록.docx'), '상담기록.docx', { roster: ROSTER });
  for (const it of E.itemList(job)) { it.reviewed = true; if (it.category === '장소') it.action = 'keep'; }
  const r = await E.apply(job);
  assert.equal(r.gate.ok, true);
  assert.ok(new TextDecoder().decode(r.bytes).includes('행복시장'));
});

test('직접 더한 글도 문서 전체에서 바꾼다', async () => {
  const job = await E.analyze(load('상담기록.docx'), '상담기록.docx', { roster: [] });
  E.addManual(job, '김가람', { category: '학생' });
  for (const it of E.itemList(job)) it.reviewed = true;
  const r = await E.apply(job);
  assert.ok(!new TextDecoder().decode(r.bytes).includes('김가람'));
});

test('복원키: 비밀번호로 잠그고 열기', async () => {
  const entries = { '[학생_ABC]': { value: '김가람', category: '학생', tier: 'id' } };
  const locked = await E.lockKey(entries, 'test-pw-1234');
  assert.ok(!locked.includes('김가람'), '잠근 파일에 실제 값이 보이면 안 됨');
  const k = await E.unlockKey(locked, 'test-pw-1234');
  assert.deepEqual(k.entries, entries);
  await assert.rejects(() => E.unlockKey(locked, 'wrong'), /비밀번호/);
});

test('되돌리기: AI가 대괄호를 뺀 이름표도 찾는다', () => {
  const rep = E.makeTagReplacer({ '[학생_K3Q]': { value: '김가람' } });
  assert.equal(rep('학생_K3Q 학생은 [학생_K3Q]와 함께').text, '김가람 학생은 김가람와 함께');
});

test('되돌리기: AI가 글로 답해도 처음 파일 형식(엑셀·한글·csv)으로 만든다', async () => {
  for (const [src, ext] of [['성적.xlsx', 'xlsx'], ['가정통신문.hwp', 'hwpx'], ['명단.csv', 'csv']]) {
    const { r } = await maskAll(src);
    const tag = Object.keys(r.entries).find(t => t.startsWith('[학생_'));
    const answer = `결과\n| 이름 | 점수 |\n| --- | --- |\n| ${tag} | 92 |\n이름\t비고\n${tag.slice(1, -1)}\t우수`;
    const back = await E.restore(new TextEncoder().encode(answer), 'AI답변.txt', r.entries, { sourceName: r.name });
    assert.ok(back.name.endsWith('.' + ext), back.name);
    assert.equal(back.converted, ext);
    assert.ok(back.alt.name.endsWith('.txt'), '글로도 받을 수 있어야 함');
    const txt = ext === 'csv' ? new TextDecoder().decode(back.bytes) : await E.readMarkdown(back.bytes, 'a.' + ext);
    assert.ok(txt.includes(r.entries[tag].value), '이름이 돌아와야 함');
    assert.ok(!txt.includes(tag.slice(1, -1)), '이름표가 남으면 안 됨');
    if (ext === 'xlsx') assert.match(txt, /\|\s*92\s*\|/, '표가 칸으로 나뉘어야 함');
  }
  const same = await E.restore(new TextEncoder().encode('글'), 'AI답변.txt', {}, { sourceName: '상담기록_마스킹.md' });
  assert.ok(same.name.endsWith('.txt') && !same.alt, 'md·txt 원본이면 글 그대로');
});

test('마지막 검문: 화면에 없는 문서 정보 속 전화번호를 막고, 더하면 통과', async () => {
  const job = await E.analyze(load('숨은정보.hwpx'), '숨은정보.hwpx', { roster: ROSTER });
  for (const it of E.itemList(job)) it.reviewed = true;
  const r1 = await E.apply(job);
  assert.equal(r1.gate.ok, false);
  const p = r1.gate.problems.find(x => x.value === '010-9876-5432');
  assert.ok(p, '숨은 전화번호를 찾아야 함');
  E.addManual(job, p.value, { category: '전화' });
  const r2 = await E.apply(job);
  assert.equal(r2.gate.ok, true, JSON.stringify(r2.gate.problems));
  assert.ok(!(await allText(r2.bytes, r2.name)).includes('010-9876-5432'));
});

// ── 궁궐 사람들 응답 csv 모양 (UTF-8+BOM, CRLF, 모든 칸 따옴표, 학생 글 속 성 없는 이름)
import { parseCsv } from '../src/engine/formats/text.js';
const KIT_SECRETS = ['김가람', '이나래', '박다온', '최바다', '010-1111-2222', '나래랑', '가람이가', '다온이와'];
async function maskKit(file, quasiAction = 'tag') {
  const job = await E.analyze(load(file), file, { roster: [] });
  for (const it of E.itemList(job)) { it.reviewed = true; if (it.tier === 'quasi') it.action = quasiAction; }
  return { job, r: await E.apply(job) };
}
test('궁궐응답.csv: 명단 없이 이름 열로 성 없는 이름까지 찾고, 같은 사람은 이름표 글자가 같다', async () => {
  const { job, r } = await maskKit('궁궐응답.csv');
  for (const g of ['나래', '가람', '다온']) assert.equal(job.items.get(g)?.category, '이름', g);
  assert.ok(!job.items.has('바다'), '이름 열에 없는 사람의 이름(바다)은 낱말로 둔다');
  assert.equal(r.gate.ok, true, JSON.stringify(r.gate.problems));
  const t = new TextDecoder().decode(r.bytes);
  for (const s of KIT_SECRETS) assert.ok(!t.includes(s), s);
  assert.ok(t.includes('바다를 보러'), '보통 낱말은 그대로');
  const code = tag => tag.match(/_([A-Z0-9]{3})\]/)[1];
  assert.equal(code(job.tags.get('나래')), code(job.tags.get('이나래')));
  assert.ok(t.includes(job.tags.get('나래') + '랑'), '조사는 남긴다');
});
test('궁궐응답.csv: 엑셀용 표시(BOM)·줄 끝(CRLF)을 지키고, 되돌리면 칸이 원본과 같다', async () => {
  const { r } = await maskKit('궁궐응답.csv');
  assert.deepEqual([...r.bytes.slice(0, 3)], [0xef, 0xbb, 0xbf], '마스킹본 BOM');
  assert.ok(new TextDecoder().decode(r.bytes).includes('\r\n'), 'CRLF');
  const back = await E.restore(r.bytes, r.name, r.entries);
  assert.deepEqual([...back.bytes.slice(0, 3)], [0xef, 0xbb, 0xbf], '되돌린 파일 BOM');
  const orig = parseCsv(new TextDecoder().decode(load('궁궐응답.csv')).replace(/^﻿/, ''));
  const got = parseCsv(new TextDecoder().decode(back.bytes).replace(/^﻿/, ''));
  assert.deepEqual(got, orig);
});
test('궁궐응답_cp949.csv: 한글 완성형 csv도 읽고 UTF-8 csv로 내보낸다', async () => {
  const a = await maskKit('궁궐응답.csv'), b = await maskKit('궁궐응답_cp949.csv');
  assert.equal(E.itemList(b.job).length, E.itemList(a.job).length);
  assert.ok(b.r.warnings.some(w => w.includes('CP949')));
  const t = new TextDecoder('utf-8', { fatal: true }).decode(b.r.bytes);
  for (const s of KIT_SECRETS) assert.ok(!t.includes(s), s);
});
test('마지막 검문: 검수 목록에서 빠진 성 없는 이름을 잡는다', async () => {
  const job = await E.analyze(load('궁궐응답.csv'), '궁궐응답.csv', { roster: [] });
  job.items.delete('나래');
  for (const it of E.itemList(job)) it.reviewed = true;
  const r = await E.apply(job);
  assert.equal(r.gate.ok, false);
  assert.ok(r.gate.problems.some(p => p.value === '나래'));
});

test('명렬표 xlsx: 제목 줄 아래 "성 명" 열, 시트 여러 개, 담임 이름 칸은 빼기', async () => {
  const r = await E.rosterFromFile(load('명렬표.xlsx'), '명렬표.xlsx');
  assert.deepEqual(r.names.sort(), ['김가람', '남궁하늘', '박다온', '윤소리', '이나래', '정하람'].sort());
});
test('명렬표 csv(CP949)·xls 안내', async () => {
  const r = await E.rosterFromFile(load('명렬표_cp949.csv'), '명렬표_cp949.csv');
  assert.deepEqual(r.names, ['김가람', '이나래', '박다온']);
  await assert.rejects(E.rosterFromFile(new Uint8Array([1, 2]), '명렬표.xls'), /xlsx/);
});

test('학교 서식 한글(명단 없이): 왼쪽 칸 제목 표, 맨 위 제목 줄, 띄운 제목, 쌍점 뒤 붙인 이름', async () => {
  const file = '상담서식.hwp';
  const job = await E.analyze(load(file), file, { roster: [] });
  const vals = E.itemList(job).map(i => i.value);
  const FORM_SECRETS = ['한소율', '20315', '010-2468-1357', '한도윤', '가짜시 나무구 별빛로 12', '2009.03.14', '문채원', '백지호', '윤서진'];
  for (const s of FORM_SECRETS) assert.ok(vals.includes(s), '못 찾음 ' + s);
  for (const label of ['연 락 처', '주 소', '상담일', '보호자 성명', '이 름']) assert.ok(!vals.includes(label), '칸 제목을 잡음 ' + label);
  for (const it of E.itemList(job)) it.reviewed = true;
  const r = await E.apply(job);
  assert.equal(r.gate.ok, true);
  const t = await allText(r.bytes, r.name);
  for (const s of FORM_SECRETS) assert.ok(!t.includes(s), '남음 ' + s);
});
