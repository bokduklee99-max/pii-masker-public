import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import JSZip from 'jszip';
import { merge } from '../scripts/merge-submissions.mjs';
import * as E from '../src/engine/index.js';

async function docx(path, lines) {
  const z = new JSZip();
  z.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  z.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  z.file('word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${lines.map(l => `<w:p><w:r><w:t>${l}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`);
  writeFileSync(path, await z.generateAsync({ type: 'nodebuffer' }));
}

test('산출물을 반별 csv로 합치고, 마스킹하면 이름이 남지 않는다', async () => {
  const root = mkdtempSync(join(tmpdir(), 'merge-')), out = mkdtempSync(join(tmpdir(), 'merged-'));
  const a = join(root, '8반', '인물조사'), b = join(root, '8반', '논쟁적 글쓰기');
  mkdirSync(a, { recursive: true }); mkdirSync(b, { recursive: true });
  await docx(join(a, '10833 홍길동 인물조사 수행평가.docx'), ['윤동주를 조사했다, "서시"를 읽었다.']);
  await docx(join(b, '10833 홍길동 논쟁적 글쓰기 수행평가.docx'), ['길동이는 이렇게 생각한다.']);
  await docx(join(b, '10801_가나다_논쟁적 글쓰기.docx'), ['나의 주장']);
  await docx(join(b, '이름없는파일.docx'), ['x']);
  const { summary, problems } = await merge([join(root, '8반')], out);
  assert.deepEqual(readdirSync(out), ['1학년8반.csv']);
  assert.equal(summary[0].students, 2);
  assert.deepEqual(summary[0].counts, [['인물조사', 1], ['논쟁적 글쓰기', 2]]);
  assert.equal(problems.length, 1);
  const csv = readFileSync(join(out, '1학년8반.csv'));
  assert.ok(csv.toString().includes('윤동주'));
  const job = await E.analyze(csv, '1학년8반.csv');
  for (const it of E.itemList(job)) it.reviewed = true;
  const r = await E.apply(job);
  const masked = new TextDecoder().decode(r.bytes);
  for (const v of ['홍길동', '길동이', '가나다', '10833', '10801']) assert.ok(!masked.includes(v), v);
  assert.ok(r.gate.ok);
});
