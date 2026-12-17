// 명렬표 파일(csv·xlsx·txt)에서 학생 이름만 뽑는다. 이름은 화면 안에서만 쓰고 어디에도 저장하지 않는다.
import JSZip from 'jszip';
import { decodeText, parseCsv } from './formats/text.js';
import { unescapeXml, toU8 } from './util.js';
import { looksLikeName } from './rules.js';

const NAME_HEAD = /^(이름|성명|성\s+명|학생명|학생\s?이름|학생\s?성명|이\s+름)$/;

// 표(행 목록) → 이름. 열 제목(이름·성명)이 있으면 그 열 아래, 없으면 이름처럼 생긴 칸
function namesFromRows(rows) {
  const clean = v => String(v ?? '').replace(/\s+/g, ' ').trim();
  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    const cols = rows[r].map((v, c) => (NAME_HEAD.test(clean(v)) ? c : -1)).filter(c => c >= 0);
    if (!cols.length) continue;
    const names = [];
    for (const row of rows.slice(r + 1)) for (const c of cols) {
      const v = clean(row[c]).replace(/\s/g, '');
      if (/^[가-힣]{2,5}$/.test(v)) names.push(v);
    }
    return { names, how: `열 제목 '${clean(rows[r][cols[0]])}'` };
  }
  const names = [];
  for (const row of rows) for (const v of row) { const w = clean(v); if (/^[가-힣]{2,4}$/.test(w) && looksLikeName(w)) names.push(w); }
  return { names, how: '이름처럼 생긴 칸' };
}

// 표 → 학생 [{ id: 학번 5자리, name }]. 학번 열이 있으면 그것을, 없으면 학년·반·번호로 만든다.
// 학년·반이 열에 없으면 시트 이름·위쪽 제목 줄·파일 이름에서 찾는다(예: 시트 '3반', 제목 '1학년 3반', 파일 '1학년 명렬').
const flat = v => String(v ?? '').replace(/\s+/g, '');
const num = v => { const s = flat(v).replace(/\.0+$/, ''); return /^\d{1,5}$/.test(s) ? +s : null; };
const findGrade = t => { const m = String(t || '').match(/([1-3])\s*학년/); return m ? +m[1] : null; };
const findClass = t => { const m = String(t || '').match(/(?<!\d)(\d{1,2})\s*반/); return m ? +m[1] : null; };
function studentsFromRows(rows, { sheetName = '', fileName = '' } = {}) {
  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    const head = (rows[r] || []).map(flat);
    const nameCol = head.findIndex(h => NAME_HEAD.test(h) || /^(이름|성명|학생명)$/.test(h));
    if (nameCol < 0) continue;
    const col = re => head.findIndex(h => re.test(h));
    const idCol = col(/^학번$/), gCol = col(/^학년$/), cCol = col(/^반$/), nCol = col(/^(출석)?번호$/);
    const above = rows.slice(0, r).flat().join(' ');
    const grade0 = findGrade(sheetName) ?? findGrade(above) ?? findGrade(fileName);
    const class0 = findClass(sheetName) ?? findClass(above);
    const out = [];
    for (const row of rows.slice(r + 1)) {
      const name = flat(row?.[nameCol]);
      if (!/^[가-힣]{2,5}$/.test(name)) continue;
      let id = idCol >= 0 ? num(row[idCol]) : null;
      if (id != null && String(id).length !== 5) id = null;
      if (id == null && nCol >= 0) {
        const g = gCol >= 0 ? num(row[gCol]) : grade0, c = cCol >= 0 ? num(row[cCol]) : class0, n = num(row[nCol]);
        if (g && c && n && g <= 3 && c <= 99 && n <= 99) id = g * 10000 + c * 100 + n;
      }
      if (id != null) out.push({ id: String(id), name });
    }
    return out;
  }
  return [];
}

async function xlsxRows(bytes, { withNames = false } = {}) {
  const z = await JSZip.loadAsync(bytes);
  const ss = [];
  const sst = await z.file('xl/sharedStrings.xml')?.async('string');
  if (sst) for (const si of sst.matchAll(/<si>([\s\S]*?)<\/si>/g)) ss.push(unescapeXml([...si[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(m => m[1]).join('')));
  const wb = await z.file('xl/workbook.xml')?.async('string') || '';
  const rels = await z.file('xl/_rels/workbook.xml.rels')?.async('string') || '';
  const target = id => { const m = rels.match(new RegExp(`<Relationship[^>]*Id="${id}"[^>]*Target="([^"]+)"`)) || rels.match(new RegExp(`<Relationship[^>]*Target="([^"]+)"[^>]*Id="${id}"`)); return m ? 'xl/' + m[1].replace(/^\/?xl\//, '') : null; };
  const sheets = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const id = m[0].match(/r:id="([^"]+)"/)?.[1];
    const sheetName = unescapeXml(m[0].match(/\bname="([^"]*)"/)?.[1] || '');
    const p = id && target(id);
    const xml = p && await z.file(p)?.async('string');
    if (!xml) continue;
    const rows = [];
    for (const row of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells = [];
      for (const c of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = c[1].match(/r="([A-Z]+)\d+"/)?.[1] || '';
        const col = [...ref].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
        const t = c[1].match(/t="([^"]+)"/)?.[1];
        const body = c[2] || '';
        let v = '';
        if (t === 's') v = ss[+(body.match(/<v>([^<]*)<\/v>/)?.[1] ?? -1)] ?? '';
        else if (t === 'inlineStr') v = unescapeXml([...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join(''));
        else v = unescapeXml(body.match(/<v>([^<]*)<\/v>/)?.[1] ?? '');
        cells[col >= 0 ? col : cells.length] = v;
      }
      rows.push(cells);
    }
    sheets.push(withNames ? { rows, sheetName } : rows);
  }
  return sheets;
}

// 반환: { names: [...], students: [{ id, name }], how: '어떻게 찾았는지' }
// students는 학번(또는 학년·반·번호)을 알아낸 학생만. 같은 학생은 어느 문서에서든 같은 이름표 글자를 쓰는 데 쓴다.
export async function rosterFromFile(bytes, name) {
  bytes = toU8(bytes);
  const ext = String(name).toLowerCase().split('.').pop();
  if (ext === 'xls') throw new Error('옛 엑셀(xls) 파일은 못 읽어요. 엑셀에서 [다른 이름으로 저장 → Excel 통합 문서(xlsx)] 또는 [CSV UTF-8]로 저장해 넣어 주세요.');
  let tables;
  if (ext === 'xlsx') tables = await xlsxRows(bytes, { withNames: true });
  else if (ext === 'csv') tables = [{ rows: parseCsv(decodeText(bytes).text) }];
  else if (ext === 'txt') tables = [{ rows: decodeText(bytes).text.split(/\r?\n/).map(l => l.split(/\t|,/)) }];
  else throw new Error('명렬표는 xlsx·csv·txt 파일로 넣어 주세요.');
  const names = [], hows = new Set(), byId = new Map();
  for (const { rows, sheetName } of tables) {
    const r = namesFromRows(rows); if (r.names.length) { names.push(...r.names); hows.add(r.how); }
    for (const s of studentsFromRows(rows, { sheetName, fileName: name })) if (!byId.has(s.id)) byId.set(s.id, s);
  }
  return { names: [...new Set(names)], students: [...byId.values()], how: [...hows].join(', ') };
}
