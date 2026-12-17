// AI가 글(채팅 답·md·txt)로 돌려준 결과를, 처음 넣은 파일과 같은 형식(엑셀·한글·csv)으로 바꾼다.
// 표(| 칸 | 칸 | 또는 탭으로 나눈 줄)는 칸으로 나누고, 나머지 글은 한 줄씩 넣는다.
import JSZip from 'jszip';
import { openDoc } from './rhwp.js';
import { escapeXml, toU8 } from '../util.js';

const isSep = cells => cells.length > 0 && cells.every(c => /^:?-{2,}:?$/.test(c.trim()));
const stripMd = s => s.replace(/\*\*(.+?)\*\*/g, '$1').replace(/^#{1,6}\s+/, '');

// 글 → [{ kind: 'table', rows: [[...]] } | { kind: 'line', text }]
export function textToParts(text) {
  const parts = [];
  let table = null;
  const closeTable = () => { if (table) { parts.push(table); table = null; } };
  for (const raw of String(text).replace(/^﻿/, '').split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '');
    let cells = null;
    if (/^\s*\|.*\|\s*$/.test(line)) cells = line.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
    else if (line.includes('\t')) cells = line.split('\t').map(c => c.trim());
    if (cells) {
      if (isSep(cells)) continue;
      if (!table) table = { kind: 'table', rows: [] };
      table.rows.push(cells.map(stripMd));
      continue;
    }
    closeTable();
    if (!line.trim()) { if (parts.length && parts[parts.length - 1].kind !== 'blank') parts.push({ kind: 'blank' }); continue; }
    parts.push({ kind: 'line', text: stripMd(line.trim()) });
  }
  closeTable();
  while (parts.length && parts[parts.length - 1].kind === 'blank') parts.pop();
  return parts;
}

// ── 엑셀
const colName = i => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
const isNum = v => /^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(v);
function cellXml(ref, v, style) {
  if (v === '' || v == null) return '';
  const s = style ? ` s="${style}"` : '';
  if (isNum(v)) return `<c r="${ref}"${s}><v>${v}</v></c>`;
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${escapeXml(v)}</t></is></c>`;
}
export async function partsToXlsx(parts, sheetName = 'AI답변') {
  const rows = [];
  let maxCols = 1;
  for (const p of parts) {
    if (p.kind === 'table') { p.rows.forEach((r, i) => { rows.push({ cells: r, head: i === 0 }); maxCols = Math.max(maxCols, r.length); }); }
    else if (p.kind === 'line') rows.push({ cells: [p.text] });
    else rows.push({ cells: [] });
  }
  const body = rows.map((r, i) => `<row r="${i + 1}">${r.cells.map((v, c) => cellXml(colName(c) + (i + 1), v, r.head ? 1 : 0)).join('')}</row>`).join('');
  const cols = Array.from({ length: maxCols }, (_, c) => `<col min="${c + 1}" max="${c + 1}" width="${c === 0 ? 16 : 14}" customWidth="1"/>`).join('');
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${escapeXml(sheetName).replace(/"/g, '&quot;')}" sheetId="1" r:id="rId1"/></sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
  zip.file('xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="맑은 고딕"/></font><font><b/><sz val="11"/><name val="맑은 고딕"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>');
  zip.file('xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>${cols}</cols><sheetData>${body}</sheetData></worksheet>`);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

// ── 한글: 이음 오피스 엔진으로 빈 문서를 만들고 글과 표를 차례로 넣는다
export async function partsToHwpx(parts) {
  const d = await openDoc(null);
  try {
    let para = 0;
    const newLine = () => { d.splitParagraph(0, para, d.getParagraphLength(0, para)); para++; };
    for (const p of parts) {
      if (p.kind === 'table') {
        const width = Math.max(...p.rows.map(r => r.length));
        const at = JSON.parse(d.createTable(0, para, d.getParagraphLength(0, para), p.rows.length, width));
        p.rows.forEach((row, r) => row.forEach((v, c) => {
          if (v !== '') d.insertTextInCell(0, at.paraIdx, at.controlIdx, r * width + c, 0, 0, String(v));
        }));
        para = d.getParagraphCount(0) - 1;
      } else {
        if (p.kind === 'line' && p.text) d.insertText(0, para, 0, p.text);
        newLine();
      }
    }
    return d.exportHwpx();
  } finally {
    d.free();
  }
}

// ── csv
const csvCell = v => (/[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
export function partsToCsv(parts) {
  const rows = [];
  for (const p of parts) {
    if (p.kind === 'table') rows.push(...p.rows);
    else if (p.kind === 'line') rows.push([p.text]);
    else rows.push([]);
  }
  return new TextEncoder().encode('﻿' + rows.map(r => r.map(csvCell).join(',')).join('\n') + '\n');
}

// 처음 넣은 파일 형식(ext) → 같은 형식 파일. 바꿀 수 없는 형식이면 null
export const SAME_FORMAT = { xlsx: 'xlsx', csv: 'csv', hwp: 'hwpx', hwpx: 'hwpx' };
export async function textToFormat(text, ext) {
  const parts = textToParts(text);
  if (ext === 'xlsx') return partsToXlsx(parts);
  if (ext === 'csv') return partsToCsv(parts);
  if (ext === 'hwp' || ext === 'hwpx') return partsToHwpx(parts);
  return null;
}
