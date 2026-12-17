// 엑셀(xlsx): 칸 단위로 읽고, 바꾼 칸만 글 칸으로 다시 쓴다. 숨긴 시트·행도 함께 검사, 메모는 지운다
import JSZip from 'jszip';
import { escapeXml, unescapeXml, replaceInXmlText, xmlToText, xmlAttrValues } from '../util.js';
import { headerRule } from '../rules.js';

const colNum = ref => { let n = 0; for (const ch of ref.replace(/\d+/g, '')) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };
const colName = n => { let s = ''; n++; while (n) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
const attr = (a, k) => (a.match(new RegExp(`\\b${k}="([^"]*)"`)) || [])[1];
const textOfSi = si => [...si.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(m => unescapeXml(m[1])).join('');
const resolve = (base, target) => {
  if (target.startsWith('/')) return target.slice(1);
  const parts = base.split('/').slice(0, -1);
  for (const p of target.split('/')) { if (p === '..') parts.pop(); else if (p !== '.') parts.push(p); }
  return parts.join('/');
};
const relsPath = p => p.replace(/([^/]+)$/, '_rels/$1.rels');
const CELL_RE = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
// 인쇄할 때 찍히는 머리말·꼬리말 (시트 XML 안 <headerFooter>)
const HF_RE = /<(oddHeader|oddFooter|evenHeader|evenFooter|firstHeader|firstFooter)\b([^>]*)>([\s\S]*?)<\/\1>/g;
const HF_LABEL = { oddHeader: '인쇄 머리말', oddFooter: '인쇄 꼬리말', evenHeader: '짝수 쪽 머리말', evenFooter: '짝수 쪽 꼬리말', firstHeader: '첫 쪽 머리말', firstFooter: '첫 쪽 꼬리말' };

async function readRels(zip, partPath) {
  const f = zip.file(relsPath(partPath));
  if (!f) return [];
  const x = await f.async('string');
  return [...x.matchAll(/<Relationship\b([^>]*)\/?>/g)].map(m => ({ raw: m[0], id: attr(m[1], 'Id'), type: attr(m[1], 'Type') || '', target: resolve(partPath, attr(m[1], 'Target') || '') }));
}

export async function openXlsx(bytes) {
  const zip = await JSZip.loadAsync(bytes);
  const wb = await zip.file('xl/workbook.xml').async('string');
  const wbRels = await readRels(zip, 'xl/workbook.xml');
  const sst = zip.file('xl/sharedStrings.xml') ? [...(await zip.file('xl/sharedStrings.xml').async('string')).matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => textOfSi(m[1])) : [];
  const segments = [], view = [], notes = [], sheets = [];
  let n = 0;
  const sheetTags = [...wb.matchAll(/<sheet\b([^>]*)\/?>/g)];
  for (const [si, m] of sheetTags.entries()) {
    const name = unescapeXml(attr(m[1], 'name') || `시트${si + 1}`);
    const hidden = /state="(hidden|veryHidden)"/.test(m[1]);
    const rid = attr(m[1], 'r:id');
    const path = wbRels.find(r => r.id === rid)?.target;
    if (!path || !zip.file(path)) continue;
    const xml = await zip.file(path).async('string');
    const nameSeg = { id: `s${n++}`, text: name, ref: { sheetName: si }, header: null };
    segments.push(nameSeg);
    const grid = new Map(); let maxC = 0;
    const hiddenRows = new Set();
    for (const rm of xml.matchAll(/<row\b([^>]*)>/g)) if (/hidden="(1|true)"/.test(rm[1])) hiddenRows.add(+attr(rm[1], 'r'));
    const formulas = new Set();
    for (const cm of xml.matchAll(CELL_RE)) {
      const a = cm[1], body = cm[2] || '';
      const ref = attr(a, 'r'); if (!ref) continue;
      const t = attr(a, 't');
      const v = (body.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      let text = null;
      if (t === 's' && v != null) text = sst[+v] ?? '';
      else if (t === 'inlineStr') text = [...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(x => unescapeXml(x[1])).join('');
      else if (t === 'b' || t === 'e') continue;
      else if (v != null) text = unescapeXml(v);
      if (text == null || text === '') continue;
      if (/<f\b/.test(body)) formulas.add(ref);
      const r = +ref.replace(/[A-Z]+/g, '') - 1, c = colNum(ref);
      maxC = Math.max(maxC, c);
      if (!grid.has(r)) grid.set(r, new Map());
      grid.get(r).set(c, { ref, text });
    }
    const rows = [...grid.keys()].sort((a, b) => a - b);
    // 위쪽에 제목 줄이 있어도 '이름·학번·연락처' 같은 열 제목이 있는 줄을 찾는다 (앞 10줄 안)
    const headerRow = rows.slice(0, 10).find(r => [...grid.get(r).values()].some(c => headerRule(c.text))) ?? rows[0];
    const viewRows = [];
    for (const r of rows) {
      const line = [];
      for (let c = 0; c <= maxC; c++) {
        const cell = grid.get(r).get(c);
        if (!cell) { line.push(null); continue; }
        const id = `s${n++}`;
        segments.push({ id, text: cell.text, ref: { sheet: si, cell: cell.ref, formula: formulas.has(cell.ref) }, header: r > headerRow ? grid.get(headerRow)?.get(c)?.text ?? null : null });
        line.push(id);
      }
      viewRows.push({ cells: line, label: String(r + 1), hidden: hiddenRows.has(r + 1) });
    }
    const hf = [];
    for (const hm of xml.matchAll(HF_RE)) {
      const text = unescapeXml(hm[3]);
      if (!text.trim()) continue;
      const id = `s${n++}`;
      segments.push({ id, text, ref: { sheet: si, hf: hm[1] }, header: null });
      hf.push({ label: HF_LABEL[hm[1]], seg: id });
    }
    const comments = [];
    for (const rel of await readRels(zip, path)) {
      if (!/\/comments$/.test(rel.type) || !zip.file(rel.target)) continue;
      const cx = await zip.file(rel.target).async('string');
      for (const cm of cx.matchAll(/<comment\b[^>]*ref="([^"]+)"[^>]*>([\s\S]*?)<\/comment>/g)) comments.push(`${cm[1]}: ${textOfSi(cm[2])}`);
    }
    view.push({ type: 'sheet', title: nameSeg.id, hidden, cols: [...Array(maxC + 1).keys()].map(colName), rows: viewRows, comments, hf });
    sheets.push({ path, index: si, name });
    if (hidden) notes.push(`숨긴 시트 「${name}」도 함께 검사합니다.`);
    if (hiddenRows.size) notes.push(`「${name}」의 숨긴 행 ${hiddenRows.size}개도 함께 검사합니다.`);
    if (comments.length) notes.push(`「${name}」의 메모 ${comments.length}개는 내보낼 때 지웁니다.`);
  }
  if (Object.keys(zip.files).some(p => p.startsWith('xl/externalLinks/'))) notes.push('다른 파일을 가리키는 연결(외부 링크)은 마스킹본에서 지우고, 지금 보이는 값만 남깁니다.');
  return { kind: 'xlsx', outExt: 'xlsx', segments, view, notes, state: { bytes, sheets } };
}

// 다른 파일을 끌어오는 연결에는 그 파일의 값(이름 등)이 몰래 복사돼 있다.
// 복사본과 연결을 지우고, 그 연결을 쓰던 수식은 지금 보이는 값만 남긴다
const OUTSIDE_RE = /\[\d+\]/;
async function cutExternalLinks(zip, sheets, files, removed) {
  files.forEach(p => removed.add(p));
  let wb = await zip.file('xl/workbook.xml').async('string');
  const names = [];
  wb = wb.replace(/<externalReferences\b[\s\S]*?<\/externalReferences>/g, '')
    .replace(/<definedName\b([^>]*)>([\s\S]*?)<\/definedName>/g, (m, a, body) => { if (!OUTSIDE_RE.test(body)) return m; names.push(attr(a, 'name')); return ''; })
    .replace(/<definedNames>\s*<\/definedNames>/g, '');
  zip.file('xl/workbook.xml', wb);
  const uses = f => OUTSIDE_RE.test(f) || names.some(n => n && f.includes(n));
  for (const sh of sheets) {
    const xml = await zip.file(sh.path).async('string');
    const shared = new Set([...xml.matchAll(/<f\b([^>]*[^>/])?>([\s\S]*?)<\/f>/g)].filter(m => uses(m[2])).map(m => attr(m[1] || '', 'si')).filter(Boolean));
    zip.file(sh.path, xml.replace(/<f\b([^>]*?)(?:\/>|>([\s\S]*?)<\/f>)/g, (m, a, body) => (uses(body || '') || shared.has(attr(a, 'si')) ? '' : m)));
  }
}

export async function applyXlsx(doc, newText, rawPairs) {
  const zip = await JSZip.loadAsync(doc.state.bytes);
  const warnings = [];
  const bySheet = new Map();
  const nameEdits = new Map();
  for (const s of doc.segments) {
    if (!newText.has(s.id)) continue;
    if (s.ref.sheetName != null) { nameEdits.set(s.ref.sheetName, newText.get(s.id)); continue; }
    if (!bySheet.has(s.ref.sheet)) bySheet.set(s.ref.sheet, new Map());
    bySheet.get(s.ref.sheet).set(s.ref.hf ? 'hf:' + s.ref.hf : s.ref.cell, newText.get(s.id));
  }
  const fSheets = new Set(doc.segments.filter(s => s.ref.formula && newText.has(s.id)).map(s => s.ref.sheet));
  for (const sh of doc.state.sheets) if (fSheets.has(sh.index)) warnings.push(`「${sh.name}」에서 바꾼 칸 가운데 수식이 있던 칸은 수식이 빠지고 값만 남았어요.`);
  const removed = new Set();
  const external = Object.keys(zip.files).filter(p => p.startsWith('xl/externalLinks/'));
  if (external.length) await cutExternalLinks(zip, doc.state.sheets, external, removed);
  // 수식을 뺀 칸이 계산 순서 목록에 남으면 엑셀이 파일을 고치라고 하므로 목록을 지운다(엑셀이 다시 만든다)
  if ((external.length || fSheets.size) && zip.file('xl/calcChain.xml')) removed.add('xl/calcChain.xml');
  for (const sh of doc.state.sheets) {
    let xml = await zip.file(sh.path).async('string');
    const edits = bySheet.get(sh.index);
    if (edits) {
      xml = xml.replace(CELL_RE, (m, a) => {
        const ref = attr(a, 'r');
        if (!edits.has(ref)) return m;
        const keep = a.replace(/\s*\bt="[^"]*"/, '');
        return `<c${keep} t="inlineStr"><is><t xml:space="preserve">${escapeXml(edits.get(ref))}</t></is></c>`;
      });
      xml = xml.replace(HF_RE, (m, tag, a) => (edits.has('hf:' + tag) ? `<${tag}${a}>${escapeXml(edits.get('hf:' + tag))}</${tag}>` : m));
    }
    // 메모·메모 그림 연결 끊기
    const rels = await readRels(zip, sh.path);
    const drop = rels.filter(r => /\/(comments|vmlDrawing|threadedComment)$/.test(r.type));
    if (drop.length) {
      drop.forEach(r => removed.add(r.target));
      const rp = relsPath(sh.path);
      let rx = await zip.file(rp).async('string');
      for (const r of drop) rx = rx.replace(r.raw, '');
      zip.file(rp, rx);
      xml = xml.replace(/<legacyDrawing\b[^>]*\/>/g, '');
    }
    zip.file(sh.path, xml);
  }
  for (const p of Object.keys(zip.files)) if (/^xl\/(threadedComments|persons)\//.test(p)) removed.add(p);
  if (removed.size) {
    const wr = relsPath('xl/workbook.xml');
    if (zip.file(wr)) {
      let rx = await zip.file(wr).async('string');
      for (const r of await readRels(zip, 'xl/workbook.xml')) if (removed.has(r.target) || /\/person$/.test(r.type)) rx = rx.replace(r.raw, '');
      zip.file(wr, rx);
    }
    let ct = await zip.file('[Content_Types].xml').async('string');
    for (const p of removed) { zip.remove(p); ct = ct.replace(new RegExp(`<Override\\b[^>]*PartName="/${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*/>`, 'g'), ''); }
    zip.file('[Content_Types].xml', ct);
  }
  // 시트 이름, 공유 글 목록(남은 사본), 문서 정보
  let wb = await zip.file('xl/workbook.xml').async('string');
  let si = -1;
  wb = wb.replace(/<sheet\b([^>]*)\/?>/g, (m, a) => {
    si++;
    if (!nameEdits.has(si)) return m;
    return m.replace(/\bname="[^"]*"/, `name="${escapeXml(nameEdits.get(si)).replace(/"/g, '&quot;').slice(0, 31)}"`);
  });
  zip.file('xl/workbook.xml', wb);
  if (zip.file('xl/sharedStrings.xml')) zip.file('xl/sharedStrings.xml', replaceInXmlText(await zip.file('xl/sharedStrings.xml').async('string'), rawPairs).xml);
  if (zip.file('docProps/core.xml')) zip.file('docProps/core.xml', (await zip.file('docProps/core.xml').async('string')).replace(/(<(dc:creator|cp:lastModifiedBy|dc:subject|dc:description|cp:keywords)\b[^>]*>)[^<]*(<\/\2>)/g, '$1$3'));
  if (zip.file('docProps/app.xml')) zip.file('docProps/app.xml', (await zip.file('docProps/app.xml').async('string')).replace(/(<(Company|Manager)\b[^>]*>)[^<]*(<\/\2>)/g, '$1$3'));
  const out = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const gateTexts = [];
  const z = await JSZip.loadAsync(out);
  for (const [p, f] of Object.entries(z.files)) {
    if (f.dir || !/\.(xml|rels|vml)$/i.test(p)) continue;
    const s = await f.async('string');
    gateTexts.push({ where: p, text: xmlToText(s), attrs: xmlAttrValues(s) });
  }
  return { bytes: out, gateTexts, warnings };
}

export async function restoreXlsx(bytes, name, replaceTags, tagPairs) {
  const zip = await JSZip.loadAsync(bytes);
  let count = 0;
  const numTags = new Map(tagPairs.filter(([, v]) => /^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(String(v))).map(([t, v]) => [t, String(v)]));
  for (const [p, f] of Object.entries(zip.files)) {
    if (f.dir || !/^xl\/(sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(p)) continue;
    let x = await f.async('string');
    // 칸 전체가 이름표 하나이고 실제 값이 숫자(학번 등)면 숫자 칸으로 되돌린다
    if (p.startsWith('xl/worksheets/')) x = x.replace(CELL_RE, (m, a, body) => {
      if (!/\bt="inlineStr"/.test(a) || !body || /<f\b/.test(body)) return m;
      const t = unescapeXml([...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(y => y[1]).join('')).trim();
      const hit = numTags.get(t) ?? numTags.get(`[${t}]`);
      if (hit == null) return m;
      count++;
      return `<c${a.replace(/\s*\bt="[^"]*"/, '')}><v>${hit}</v></c>`;
    });
    const r = replaceInXmlText(x, tagPairs);
    count += r.count;
    zip.file(p, r.xml);
  }
  let wb = await zip.file('xl/workbook.xml').async('string');
  wb = wb.replace(/(<sheet\b[^>]*\bname=")([^"]*)(")/g, (m, a, v, b) => { const x = replaceTags(unescapeXml(v)); count += x.count; return a + escapeXml(x.text).replace(/"/g, '&quot;') + b; });
  zip.file('xl/workbook.xml', wb);
  return { bytes: await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }), count, outExt: 'xlsx' };
}
