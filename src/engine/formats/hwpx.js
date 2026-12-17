// 한글(hwp·hwpx): 이음 오피스의 한글 엔진(rhwp)으로 읽고 hwpx 로 바꾼다. 서식은 엔진이 지키고 글자만 바꾼다
import JSZip from 'jszip';
import { openDoc } from './rhwp.js';
import { blocksToSegments, blocksToMarkdown } from './blocks.js';
import { replaceInXmlText, xmlToText, xmlAttrValues, blankPng, toU8, unescapeXml } from '../util.js';

const TEXT_ENTRY = /\.(xml|hpf|rdf)$/i;
const norm = t => t.replace(/\s+/g, ' ').trim();
const json = t => JSON.parse(t);

// 본문·바탕쪽 XML 의 문단 글. 엔진의 평문에 없는 머리말·꼬리말·캡션까지 여기서 찾는다
async function xmlLines(hwpx) {
  const zip = await JSZip.loadAsync(hwpx), lines = [];
  for (const p of Object.keys(zip.files).filter(p => /^Contents\/(section|masterpage)\d*\.xml$/i.test(p)).sort()) {
    const xml = await zip.file(p).async('string');
    for (const para of xml.split(/<\/hp:p>/)) {
      const t = [...para.matchAll(/<hp:t(?:\s[^>]*)?>([\s\S]*?)<\/hp:t>/g)].map(m => unescapeXml(m[1].replace(/<[^>]+>/g, ' '))).join('');
      if (t.trim()) lines.push(t);
    }
  }
  return lines;
}

// 문서를 blocks(문단·표)로 읽는다. spots 는 조각 순서대로 "그 글이 문서 어디에 있는가"
function readDoc(doc, extra = []) {
  const blocks = [], spots = [], seen = new Set();
  const cover = t => { for (const l of t.split(/\r?\n|\t/)) seen.add(norm(l)); };
  for (let sec = 0; sec < doc.getSectionCount(); sec++) {
    for (let para = 0; para < doc.getParagraphCount(sec); para++) {
      const len = doc.getParagraphLength(sec, para);
      if (len > 0) {
        const text = doc.getTextRange(sec, para, 0, len);
        if (text) { blocks.push({ type: 'paragraph', text }); spots.push({ sec, para, text }); cover(text); }
      }
      const controls = json(doc.getControlTextPositions(sec, para)).length;
      for (let ctrl = 0; ctrl < controls; ctrl++) {
        let dims;
        try { dims = json(doc.getTableDimensions(sec, para, ctrl)); } catch { continue; } // 표가 아닌 개체
        const cells = Array.from({ length: dims.rowCount }, () => Array.from({ length: dims.colCount }, () => null));
        for (let cell = 0; cell < dims.cellCount; cell++) {
          const { row, col } = json(doc.getCellInfo(sec, para, ctrl, cell));
          const parts = [];
          for (let k = 0; k < doc.getCellParagraphCount(sec, para, ctrl, cell); k++) {
            const n = doc.getCellParagraphLength(sec, para, ctrl, cell, k);
            parts.push(n > 0 ? doc.getTextInCell(sec, para, ctrl, cell, k, 0, n) : '');
          }
          if (cells[row]) cells[row][col] = { text: parts.join('\n'), spot: { sec, para, ctrl, cell, parts } };
          parts.forEach(cover);
        }
        // 조각은 줄·칸 순서로 만들어지므로 spots 도 같은 순서로. 합쳐진 자리는 빈 칸
        for (const row of cells) for (let c = 0; c < row.length; c++) { row[c] ||= { text: '' }; spots.push(row[c].spot || null); }
        blocks.push({ type: 'table', table: { cells } });
      }
    }
  }
  // 글상자·머리말·각주·표 안의 표처럼 위에서 닿지 못한 글. 고치지는 못해도 화면과 검수에 보여야 한다
  const all = [...seen].join('').replace(/\s/g, '');
  // 엔진의 평문은 몇몇 글자를 &#NNNN; 로 적는다
  const flat = json(doc.getTextFileText()).replace(/&#(x?)([0-9a-f]+);/gi, (m, x, n) => String.fromCodePoint(parseInt(n, x ? 16 : 10)));
  for (const raw of [...flat.split(/\r?\n|\t/), ...extra]) {
    const line = norm(raw);
    if (!line || seen.has(line) || (extra.includes(raw) && all.includes(line.replace(/\s/g, '')))) continue;
    seen.add(line);
    blocks.push({ type: 'paragraph', text: raw.trim(), outside: true });
    spots.push(null);
  }
  return { blocks, spots };
}

export async function openHwpx(bytes, name) {
  const isHwp = /\.hwp$/i.test(name);
  const source = toU8(bytes);
  const doc = await openDoc(source);
  try {
    const { blocks, spots } = readDoc(doc, await xmlLines(doc.exportHwpx()));
    const { segments, view } = blocksToSegments(blocks);
    segments.forEach((s, i) => { if (!spots[i]) s.readOnly = true; });
    const notes = [];
    if (isHwp) notes.push('hwp 파일을 서식 그대로 hwpx 로 바꿔서 마스킹합니다. 결과는 hwpx 파일이에요.');
    const outside = blocks.filter(b => b.outside).length;
    if (outside) notes.push(`글상자·머리말·각주 등 ${outside}줄은 직접 고치지 못해, 같은 글자를 파일 전체에서 찾아 바꿉니다.`);
    notes.push('머리말·꼬리말·메모·숨은 글은 화면에 안 보여도 마지막 검문에서 함께 검사합니다.');
    return { kind: isHwp ? 'hwp' : 'hwpx', outExt: 'hwpx', segments, view, notes, state: { source, spots } };
  } finally {
    doc.free();
  }
}

// 엔진은 글자 위치를 글자(코드 포인트) 단위로 센다. 검수의 위치는 UTF-16 단위
const points = t => [...t].length;

// 한 조각 안의 바꿀 자리들을 뒤에서부터 바꾼다. 표 칸은 문단이 여럿일 수 있어 문단마다 나눠 처리한다
function editSpot(doc, spot, spans) {
  const parts = spot.parts || [spot.text];
  const starts = [];
  parts.reduce((at, p) => { starts.push(at); return at + p.length + 1; }, 0);
  for (const span of [...spans].sort((a, b) => b.start - a.start)) {
    for (let k = parts.length - 1; k >= 0; k--) {
      const from = Math.max(span.start - starts[k], 0), to = Math.min(span.end - starts[k], parts[k].length);
      if (to <= from) continue;
      const put = span.start >= starts[k] ? span.text : ''; // 새 값은 시작 문단에만
      const at = points(parts[k].slice(0, from)), n = points(parts[k].slice(from, to));
      if (spot.parts) {
        doc.deleteTextInCell(spot.sec, spot.para, spot.ctrl, spot.cell, k, at, n);
        if (put) doc.insertTextInCell(spot.sec, spot.para, spot.ctrl, spot.cell, k, at, put);
      } else doc.replaceText(spot.sec, spot.para, at, n, put);
    }
  }
}

// edits: Map segId→바꿀 자리[{start,end,text}], rawPairs: 파일 전체에서 바꿀 [원래, 새 값]
export async function applyHwpx(doc, edits, rawPairs) {
  const warnings = [];
  const d = await openDoc(doc.state.source);
  let bytes;
  try {
    doc.segments.forEach((s, i) => {
      if (edits.has(s.id) && !s.readOnly) editSpot(d, doc.state.spots[i], edits.get(s.id));
    });
    bytes = d.exportHwpx();
  } finally {
    d.free();
  }
  const zip = await JSZip.loadAsync(bytes);
  for (const [p, f] of Object.entries(zip.files)) {
    if (f.dir) continue;
    if (p === 'Preview/PrvImage.png') { zip.file(p, blankPng()); continue; }
    if (!TEXT_ENTRY.test(p)) continue;
    let xml = await f.async('string');
    xml = replaceInXmlText(xml, rawPairs).xml;
    if (/content\.hpf$/.test(p)) xml = xml.replace(/(<opf:meta\b[^>]*\bname="(?:creator|lastsaveby|subject|description|keyword)"[^>]*>)[^<]*(<\/opf:meta>)/g, '$1$2');
    zip.file(p, xml);
  }
  zip.file('Preview/PrvText.txt', ''); // 원래 글이 남는 자리. 바뀐 문서를 다시 읽어 채운다
  let out = await reorderMimetype(await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }));
  // 만든 파일을 다시 열어 본다. 못 열면 여기서 멈춘다
  const again = await openDoc(out);
  let markdown;
  try { markdown = blocksToMarkdown(readDoc(again).blocks); } finally { again.free(); }
  const z2 = await JSZip.loadAsync(out);
  z2.file('Preview/PrvText.txt', markdown.replace(/[#*|>`]/g, '').slice(0, 1024));
  out = await reorderMimetype(await z2.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }));
  const gateTexts = [];
  const z3 = await JSZip.loadAsync(out);
  for (const [p, f] of Object.entries(z3.files)) {
    if (f.dir || !(TEXT_ENTRY.test(p) || /\.txt$/.test(p))) continue;
    const s = await f.async('string');
    gateTexts.push({ where: p, text: /\.txt$/.test(p) ? s : xmlToText(s), attrs: /\.txt$/.test(p) ? '' : xmlAttrValues(s) });
  }
  return { bytes: out, gateTexts, warnings, markdown };
}

async function reorderMimetype(u8) {
  const z = await JSZip.loadAsync(u8);
  const nz = new JSZip();
  const mt = z.file('mimetype');
  if (mt) nz.file('mimetype', await mt.async('uint8array'), { compression: 'STORE' });
  for (const [p, f] of Object.entries(z.files)) {
    if (p === 'mimetype') continue;
    if (f.dir) { nz.folder(p); continue; }
    nz.file(p, await f.async('uint8array'), { compression: 'DEFLATE' });
  }
  return nz.generateAsync({ type: 'uint8array' });
}

export async function restoreHwpx(bytes, name, replaceTags, tagPairs) {
  const d = await openDoc(toU8(bytes));
  let count = 0, hwpx;
  try {
    // 엔진의 모두 바꾸기: 서식 경계에서 나뉜 이름표도 찾는다
    for (const [tag, value] of tagPairs) count += json(d.replaceAll(tag, value, true)).count || 0;
    hwpx = d.exportHwpx();
  } finally {
    d.free();
  }
  const zip = await JSZip.loadAsync(hwpx);
  for (const [p, f] of Object.entries(zip.files)) {
    if (f.dir || !(TEXT_ENTRY.test(p) || /\.txt$/.test(p))) continue;
    const s = await f.async('string');
    if (/\.txt$/.test(p)) { zip.file(p, replaceTags(s).text); continue; }
    const r = replaceInXmlText(s, tagPairs);
    count += r.count;
    zip.file(p, r.xml);
  }
  const out = await reorderMimetype(await zip.generateAsync({ type: 'uint8array' }));
  return { bytes: out, count, outExt: 'hwpx' };
}
