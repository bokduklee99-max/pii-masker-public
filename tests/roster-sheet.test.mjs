// 학년 전체 명렬표 모양: '번호 | 이름' 열이 반마다 나란히, 일부 칸은 다른 파일을 끌어오는 수식. 가짜 이름만 쓴다.
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import * as E from '../src/engine/index.js';

const A = ['김가람', '이나래', '박다온', '최라온'], B = ['정마루', '강바다', '조사랑', '윤아라'];
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const str = (r, v, f = '') => (f ? `<c r="${r}" t="str">${f}<v>${v}</v></c>` : `<c r="${r}" t="inlineStr"><is><t>${v}</t></is></c>`);
const num = (r, v) => `<c r="${r}"><v>${v}</v></c>`;

async function sheet() {
  const rows = [`<row r="1">${str('A1', '번호')}${str('B1', '1반')}${str('C1', '번호')}${str('D1', '2반')}</row>`];
  A.forEach((a, i) => {
    const r = i + 2;
    const f = i === 0 ? '<f t="shared" ref="D2:D5" si="0">[1]Sheet1!A1</f>' : '<f t="shared" si="0"/>';
    rows.push(`<row r="${r}">${num('A' + r, i + 1)}${str('B' + r, a)}${num('C' + r, i + 1)}${str('D' + r, B[i], f)}</row>`);
  });
  const z = new JSZip();
  z.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/externalLinks/externalLink1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.externalLink+xml"/></Types>');
  z.file('_rels/.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  z.file('xl/workbook.xml', `<?xml version="1.0"?><workbook ${NS}><sheets><sheet name="명렬" sheetId="1" r:id="rId1"/></sheets><externalReferences><externalReference r:id="rId2"/></externalReferences></workbook>`);
  z.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}externalLink" Target="externalLinks/externalLink1.xml"/></Relationships>`);
  z.file('xl/worksheets/sheet1.xml', `<?xml version="1.0"?><worksheet ${NS}><sheetData>${rows.join('')}</sheetData></worksheet>`);
  z.file('xl/externalLinks/externalLink1.xml', `<?xml version="1.0"?><externalLink ${NS}><externalBook r:id="rId1"><sheetDataSet><sheetData sheetId="0"><row r="1">${[...B, '한숨은'].map(n => `<cell r="A1" t="str"><v>${n}</v></cell>`).join('')}</row></sheetData></sheetDataSet></externalBook></externalLink>`);
  z.file('xl/externalLinks/_rels/externalLink1.xml.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}externalLinkPath" Target="원본.xlsx" TargetMode="External"/></Relationships>`);
  return z.generateAsync({ type: 'uint8array' });
}

test('번호와 바로 오른쪽 이름은 같은 학생: 이름표 글자가 같고, 반이 다르면 같은 번호도 다르다', async () => {
  for (const roster of [[], [...A, ...B]]) {
    const bytes = await sheet();
    const job = await E.analyze(bytes, '명렬.xlsx', { roster });
    for (const it of E.itemList(job)) it.reviewed = true;
    const r = await E.apply(job);
    assert.deepEqual(r.gate.problems, []);
    const code = (value, key) => Object.entries(r.entries).filter(([, e]) => e.value === value && (!key || e.key?.endsWith(key))).map(([t]) => t.slice(-4, -1));
    const codes = new Set();
    for (const [i, name] of [...A, ...B].entries()) {
      const n = String(i % 4 + 1);
      assert.equal(code(name).length, 1, name);
      assert.deepEqual(code(n, '\u0000' + name), code(name), `${i} 번호와 이름`);
      codes.add(code(name)[0]);
    }
    assert.equal(codes.size, 8);

    const z = await JSZip.loadAsync(r.bytes);
    assert.ok(!Object.keys(z.files).some(p => p.startsWith('xl/externalLinks/')), '숨은 복사본을 지움');
    for (const f of Object.values(z.files).filter(f => !f.dir)) {
      const x = await f.async('string');
      for (const name of [...A, ...B, '한숨은']) assert.ok(!x.includes(name), f.name);
      assert.ok(!/externalLink|\[1\]|<f\b/.test(x), f.name);
    }
    const back = await E.restore(r.bytes, r.name, r.entries);
    const xml = await (await JSZip.loadAsync(back.bytes)).file('xl/worksheets/sheet1.xml').async('string');
    for (const name of [...A, ...B]) assert.ok(xml.includes(name), name);
    assert.ok(xml.includes('<c r="C5"><v>4</v></c>'), '번호는 숫자 칸으로');
  }
});
