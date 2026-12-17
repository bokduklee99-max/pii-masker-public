// ODT 시험 — 코드로 만든 가짜 ODT만 쓴다
import { test } from 'node:test';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import * as E from '../src/engine/index.js';
import { parseXml } from '../src/engine/formats/odt.js';
import { fakeOdt, BODY, ODT_MIME } from './fixtures-src/fake-odt.mjs';

const ROSTER = ['김가람', '이나래', '박다온', '최바다', '정하늘'];
const SECRETS = [...ROSTER, '010-1111-2222', '010-7777-8888', 'choi.bada@example.com'];
const enc = s => new TextDecoder().decode(s);

async function mask(bytes, roster = ROSTER) {
  const job = await E.analyze(bytes, '상담기록.odt', { roster });
  for (const it of E.itemList(job)) it.reviewed = true;
  return { job, r: await E.apply(job) };
}
// 압축 안의 모든 항목: 이름, 원문, 태그를 지워 이어 붙인 글
async function dump(bytes) {
  const zip = await JSZip.loadAsync(bytes);
  const out = [];
  for (const [p, f] of Object.entries(zip.files)) {
    const s = enc(await f.async('uint8array'));
    let linked = s; try { linked = decodeURIComponent(s); } catch {}
    out.push({ p, s, all: [p, s, linked, s.replace(/<[^>]+>/g, '')].join('\n') });
  }
  return out;
}
const textOf = (files, p) => files.find(f => f.p === p).s.replace(/<\/text:(p|h)>/g, '\n').replace(/<[^>]+>/g, '');
// ODT 로 열리는 모양인지: mimetype 이 맨 앞·무압축, XML 이 모두 바르고, 목록(manifest)과 내용물이 일치
async function assertOpens(bytes) {
  assert.equal(enc(bytes.subarray(30, 38)), 'mimetype');
  assert.equal(bytes[8], 0, 'mimetype 은 압축하지 않는다');
  assert.equal(enc(bytes.subarray(38, 38 + ODT_MIME.length)), ODT_MIME);
  const zip = await JSZip.loadAsync(bytes);
  for (const [p, f] of Object.entries(zip.files)) if (/\.(xml|rdf)$/.test(p)) assert.doesNotThrow(async () => parseXml(await f.async('string'), p));
  const manifest = await zip.file('META-INF/manifest.xml').async('string');
  const listed = [...manifest.matchAll(/full-path="([^"]*)"/g)].map(m => m[1]).filter(p => p !== '/').sort();
  assert.deepEqual(listed, Object.keys(zip.files).filter(p => !['mimetype', 'META-INF/manifest.xml'].includes(p)).sort());
}

test('odt: 모든 곳의 글을 검수 조각으로 읽고, 나뉜 이름도 찾는다', async () => {
  const { job } = await mask(await fakeOdt());
  const texts = job.doc.segments.map(s => s.text);
  for (const want of ['담당 학생 김가람 은 010-1111-2222 로', '삭제된 문장: 정하늘', '최바다 학생의 메일', '각주 있는 박다온', '이나래 보호자 통화', '글상자 속 정하늘', '담임 최바다', '학생 김가람']) {
    assert.ok(texts.some(t => t.includes(want)), want);
  }
  const notes = new Set(job.doc.view.map(v => v.note).filter(Boolean));
  for (const n of ['삭제한 내용(변경 추적)', '각주', '메모', '글상자', '머리말·꼬리말']) assert.ok(notes.has(n), n);
  assert.equal(job.doc.segments.find(s => s.text === '박다온').header, '성명');
});

test('odt: 마스킹한 파일의 어느 XML·항목에도 가짜 개인정보가 없다', async () => {
  const { r } = await mask(await fakeOdt());
  assert.equal(r.name, '상담기록_마스킹.odt');
  assert.equal(r.gate.ok, true, JSON.stringify(r.gate.problems));
  const files = await dump(r.bytes);
  for (const f of files) for (const s of SECRETS) assert.ok(!f.all.includes(s), `${f.p} 에 ${s} 가 남음`);
  assert.ok(!files.some(f => /Thumbnails|Object|김/.test(f.p)), '미리보기·개체·원래 그림 이름이 없어야 함');
  await assertOpens(r.bytes);
});

test('odt: 서식은 그대로, 글자만 바뀐다', async () => {
  const src = await fakeOdt();
  const { r } = await mask(src);
  const [a, b] = [await dump(src), await dump(r.bytes)];
  const part = (files, p, re) => files.find(f => f.p === p).s.match(re)[0];
  assert.equal(part(b, 'content.xml', /<office:automatic-styles>.*<\/office:automatic-styles>/s), part(a, 'content.xml', /<office:automatic-styles>.*<\/office:automatic-styles>/s));
  const c = b.find(f => f.p === 'content.xml').s;
  // 이름표는 이름 첫 글자의 서식을 따르고, 나머지 조각의 태그는 남는다
  assert.match(c, /<text:span text:style-name="T1">\[학생_[A-Z2-9]{3}\]<\/text:span><text:span text:style-name="T2"><text:soft-page-break\/><\/text:span>/);
  assert.match(c, /<table:table-column table:number-columns-repeated="2"\/>/);
  assert.match(c, /<text:s text:c="2"\/>/);
  assert.ok(!c.includes('office:value="20301"'), '글을 바꾼 칸의 저장 값은 지운다');
});

test('odt: 되돌리면 실제 값이 돌아오고 ODT 로 열린다', async () => {
  const { r } = await mask(await fakeOdt());
  const back = await E.restore(r.bytes, r.name, r.entries, { sourceName: r.name });
  assert.equal(back.name, '상담기록_복원.odt');
  assert.ok(back.count > 0);
  await assertOpens(back.bytes);
  const files = await dump(back.bytes);
  const body = textOf(files, 'content.xml') + textOf(files, 'styles.xml');
  for (const s of SECRETS) assert.ok(body.includes(s), `${s} 가 돌아와야 함`);
  assert.ok(!/\[[가-힣]{1,6}_[A-Z2-9]{3}\]/.test(files.map(f => f.all).join('')), '이름표가 남으면 안 됨');
  // 되돌린 파일을 다시 읽을 수 있어야 한다
  await E.analyze(back.bytes, back.name, { roster: ROSTER });
});

test('odt: AI 가 이름표를 서식 조각으로 나눠 놓아도 되돌린다', async () => {
  const bytes = await fakeOdt({ body: '<text:p>[학생_<text:span text:style-name="T1">K3Q</text:span>] 그리고 학생<text:span>_K3Q</text:span></text:p>' });
  const back = await E.restore(bytes, 'AI결과.odt', { '[학생_K3Q]': { value: '김가람' } });
  const c = textOf(await dump(back.bytes), 'content.xml');
  assert.ok(c.includes('김가람 그리고 김가람'), c);
});

test('odt: AI 가 읽을 글(md)에도 개인정보가 없다', async () => {
  const { r } = await mask(await fakeOdt());
  const md = await E.odtToText(r.bytes);
  assert.match(md, /\| 성명 \| 학번 \|/);
  assert.match(md, /메모: \[/);
  for (const s of SECRETS) assert.ok(!md.includes(s), s);
});

test('odt: 링크에만 있는 식별자는 검문이 막는다', async () => {
  const bytes = await fakeOdt({ body: '<text:p><text:a xlink:type="simple" xlink:href="mailto:only.link@example.com">보내기</text:a></text:p>' });
  const { job, r } = await mask(bytes);
  assert.equal(r.gate.ok, false);
  E.addManual(job, 'only.link@example.com', { category: '메일' });
  const r2 = await E.apply(job);
  assert.equal(r2.gate.ok, true, JSON.stringify(r2.gate.problems));
  for (const f of await dump(r2.bytes)) assert.ok(!f.all.includes('only.link@example.com'), f.p);
});

test('odt: 변경 추적으로 이름 일부만 지운 곳은 검문이 막는다', async () => {
  const body = '<text:tracked-changes><text:changed-region text:id="c9"><text:deletion><office:change-info><dc:creator/><dc:date>2026-03-02T10:00:00</dc:date></office:change-info><text:p>가</text:p></text:deletion></text:changed-region></text:tracked-changes><text:p>오늘은 김<text:change text:change-id="c9"/>람 참석</text:p>';
  const { r } = await mask(await fakeOdt({ body }));
  assert.equal(r.gate.ok, false);
  assert.ok(r.gate.problems.some(p => p.value === '김가람' && p.where.startsWith('변경 추적')));
});

test('odt: 처리할 수 없는 내용은 통과시키지 않고 오류', async () => {
  const cases = [
    [{ mimetype: 'application/vnd.oasis.opendocument.spreadsheet' }, /ODT 문서가 아니/],
    [{ manifest: '<manifest:file-entry manifest:full-path="content.xml"><manifest:encryption-data/></manifest:file-entry>' }, /암호/],
    [{ extra: { 'Basic/Standard/Module1.xml': '<a/>' } }, /매크로/],
    [{ extra: { 'Scripts/python/a.py': '#' } }, /매크로/],
    [{ extra: { 'memo/secret.bin': 'x' } }, /알 수 없는/],
    [{ body: BODY + '<text:p><draw:frame><draw:plugin xlink:href="a"/></draw:frame></text:p>' }, /플러그인/],
    [{ forms: '<office:forms><form:form xmlns:form="urn:oasis:names:tc:opendocument:xmlns:form:1.0"/></office:forms>' }, /입력 양식/],
    [{ body: '<text:p><![CDATA[김가람]]></text:p>' }, /CDATA/],
    [{ body: '<text:p>김가람</text:span>' }, /짝이 맞지/],
    [{ body: '<x:p xmlns:x="urn:oasis:names:tc:opendocument:xmlns:text:1.0">김가람</x:p>' }, /이름 규칙/],
  ];
  for (const [opt, why] of cases) await assert.rejects(async () => E.analyze(await fakeOdt(opt), 'a.odt', { roster: ROSTER }), why);
  await assert.rejects(() => E.analyze(new TextEncoder().encode('글'), 'a.odt'), /깨졌거나/);
});

test('odt: 편집기가 만드는 숫자 설정·자동 책갈피·내장 글꼴은 검문을 막지 않는다', async () => {
  const item = (n, v) => `<config:config-item config:name="${n}" config:type="long">${v}</config:config-item>`;
  const settings = `<?xml version="1.0" encoding="UTF-8"?><office:document-settings xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0"><office:settings><config:config-item-set config:name="ooo:view-settings">${item('ViewTop', '010')}${item('ViewLeft', '12345')}${item('Rsid', '6789012')}${item('RsidRoot', '3456789')}</config:config-item-set></office:settings></office:document-settings>`;
  const body = '<text:p><text:bookmark text:name="__RefHeading___Toc1234_010-1234-5678"/>평범한 글</text:p>';
  const { r } = await mask(await fakeOdt({ body, extra: { 'settings.xml': settings, 'Fonts/a.ttf': 'font', 'layout-cache': 'x', 'Configurations2/accelerator/current.xml': '' } }));
  assert.equal(r.gate.ok, true, JSON.stringify(r.gate.problems));
  assert.ok((await dump(r.bytes)).some(f => f.p === 'Fonts/a.ttf'), '내장 글꼴은 그대로');
});

test('odt: 저장된 이전 버전은 오류', async () => {
  await assert.rejects(async () => E.analyze(await fakeOdt({ extra: { 'Versions/Version1': 'x' } }), 'a.odt'), /Versions/);
});

test('odt: 되돌릴 때 파일 목록(manifest)은 받은 그대로 두고, 닫는 괄호가 없는 이름표도 되돌린다', async () => {
  const manifest = '<manifest:file-entry manifest:full-path="Object 1/" manifest:media-type="application/vnd.oasis.opendocument.chart"/>';
  const bytes = await fakeOdt({ body: '<text:p>[학생_K3Q 학생</text:p>', manifest });
  const back = await E.restore(bytes, 'AI결과.odt', { '[학생_K3Q]': { value: '김가람' } });
  const files = await dump(back.bytes);
  assert.ok(files.find(f => f.p === 'META-INF/manifest.xml').s.includes(manifest));
  assert.ok(textOf(files, 'content.xml').includes('[김가람 학생'));
});

test('odt: 전에 못 읽어 건너뛴 파일은 업데이트 뒤 검수 대기가 된다', async () => {
  const W = mkdtempSync(join(tmpdir(), 'pii-odt-w-'));
  // 실제 저장소(~/.pii-masker)를 건드리지 않게, 경로를 정하는 모듈을 읽기 전에 임시 저장소를 지정한다
  process.env.PII_HOOK_HOME = join(W, '.store');
  const { sync } = await import('../src/hook/sync.mjs');
  const { dirOf, loadKey, saveKey } = await import('../src/hook/paths.mjs');
  try {
    await sync(W);
    writeFileSync(join(dirOf(W, 'source'), '상담.odt'), await fakeOdt());
    await sync(W);
    const key = loadKey(W);
    key.files['상담.odt'].status = 'skipped'; // 옛 버전이 남긴 기록
    saveKey(W, key);
    assert.equal((await sync(W)).pending, 1);
    assert.equal(loadKey(W).files['상담.odt'].n, 1, '문서 번호는 그대로');
  } finally { rmSync(W, { recursive: true, force: true }); }
});
