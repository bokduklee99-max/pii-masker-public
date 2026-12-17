// 글 형식: md·txt·csv 는 그대로, docx·pdf 는 읽어 마크다운으로 내보낸다
import { blocksToSegments, blocksToMarkdown, setAt } from './blocks.js';
import { readDocx } from './docx.js';
import { readPdf } from './pdf.js';

const enc = new TextEncoder();

// ── CSV
export function parseCsv(s) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const csvCell = v => (/[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);

// 글자 읽기: UTF-8 이 아니면 엑셀·나이스가 흔히 쓰는 한글 완성형(CP949)으로 읽는다
export function decodeText(bytes) {
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, ''), encoding: 'utf-8' }; }
  catch { return { text: new TextDecoder('euc-kr').decode(bytes), encoding: 'cp949' }; }
}
// 엑셀에서 한글이 깨지지 않게 UTF-8 표시(BOM)를 붙여 내보낸다
export const BOM = '\uFEFF';

export async function openText(bytes, name) {
  const ext = name.toLowerCase().split('.').pop();
  if (ext === 'docx' || ext === 'pdf') {
    const r = await (ext === 'pdf' ? readPdf : readDocx)(bytes);
    const { segments, view } = blocksToSegments(r.blocks);
    const notes = ext === 'pdf' ? ['PDF 는 표가 줄글로 풀리고 띄어쓰기가 달라질 수 있어요. 결과를 꼭 눈으로 확인하세요.'] : [];
    return { kind: ext, outExt: 'md', segments, view, notes, state: { blocks: r.blocks } };
  }
  const { text, encoding } = decodeText(bytes);
  if (ext === 'csv') {
    const rows = parseCsv(text);
    const segments = [], view = [{ type: 'table', rows: [] }];
    rows.forEach((row, r) => {
      view[0].rows.push(row.map((v, c) => {
        const id = `s${segments.length}`;
        segments.push({ id, text: v, ref: { r, c }, header: r > 0 ? rows[0][c] : null });
        return id;
      }));
    });
    const notes = encoding === 'cp949' ? ['엑셀용 한글(CP949) csv라서 바꿔 읽었어요. 마스킹본은 엑셀에서 바로 열리는 UTF-8 csv로 내보내요.'] : [];
    const eol = /\r\n/.test(text) ? '\r\n' : '\n';
    return { kind: 'csv', outExt: 'csv', segments, view, notes, state: { rows, eol } };
  }
  const lines = text.split(/\r?\n/);
  const segments = lines.map((l, i) => ({ id: `s${i}`, text: l, ref: { line: i } }));
  const view = segments.map(s => ({ type: 'p', seg: s.id }));
  return { kind: ext === 'md' ? 'md' : 'txt', outExt: ext === 'md' ? 'md' : 'txt', segments, view, notes: [], state: {} };
}

export async function applyText(doc, newText /* Map segId→text */) {
  let out;
  if (doc.kind === 'docx' || doc.kind === 'pdf') {
    const blocks = structuredClone(doc.state.blocks);
    for (const s of doc.segments) if (newText.has(s.id)) setAt(blocks, s.ref.path, newText.get(s.id));
    out = blocksToMarkdown(blocks);
  } else if (doc.kind === 'csv') {
    const rows = doc.state.rows.map(r => [...r]);
    for (const s of doc.segments) if (newText.has(s.id)) rows[s.ref.r][s.ref.c] = newText.get(s.id);
    const eol = doc.state.eol || '\r\n';
    out = BOM + rows.map(r => r.map(csvCell).join(',')).join(eol) + eol;
  } else {
    out = doc.segments.map(s => (newText.has(s.id) ? newText.get(s.id) : s.text)).join('\n');
  }
  return { bytes: enc.encode(out), gateTexts: [{ where: '본문', text: out }], warnings: [] };
}

export async function restoreText(bytes, name, replaceTags) {
  const ext = name.toLowerCase().split('.').pop();
  let text;
  if (ext === 'docx' || ext === 'pdf') {
    text = blocksToMarkdown((await (ext === 'pdf' ? readPdf : readDocx)(bytes)).blocks);
  } else text = decodeText(bytes).text;
  const r = replaceTags(text);
  const out = ext === 'csv' ? BOM + r.text : r.text;
  return { bytes: enc.encode(out), count: r.count, outExt: ext === 'docx' || ext === 'pdf' ? 'md' : ext };
}
