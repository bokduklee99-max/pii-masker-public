// 워드(docx) 읽기: 본문 문단·표, 글상자, 각주·미주·메모의 글을 blocks 로. 결과는 글(md)로만 내보낸다
import JSZip from 'jszip';
import { unescapeXml } from '../util.js';

// 태그 이름·자식·글만 있는 작은 XML 나무
function tree(xml) {
  const root = { name: '', kids: [] }, stack = [root];
  for (const m of xml.matchAll(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g)) {
    const [, close, name, attrs, self, text] = m;
    const top = stack[stack.length - 1];
    if (text !== undefined) top.kids.push(unescapeXml(text));
    else if (!name) continue;
    else if (close) { if (stack.length > 1) stack.pop(); }
    else { const node = { name, attrs, kids: [] }; top.kids.push(node); if (!self) stack.push(node); }
  }
  return root;
}
const elements = n => n.kids.filter(k => typeof k !== 'string');
const SKIP = new Set(['mc:Fallback', 'w:del', 'w:moveFrom', 'w:instrText', 'w:delText', 'w:pPr', 'w:rPr']);

function paraText(p, boxes) {
  let out = '';
  const walk = n => {
    for (const k of elements(n)) {
      if (SKIP.has(k.name)) continue;
      if (k.name === 'w:t') out += k.kids.filter(x => typeof x === 'string').join('');
      else if (k.name === 'w:tab') out += '\t';
      else if (k.name === 'w:br' || k.name === 'w:cr') out += '\n';
      else if (k.name === 'w:noBreakHyphen') out += '-';
      else if (k.name === 'w:txbxContent') boxes.push(k);
      else walk(k);
    }
  };
  walk(p);
  return out;
}

function blocksOf(node, out) {
  for (const k of elements(node)) {
    if (SKIP.has(k.name)) continue;
    if (k.name === 'w:p') {
      const boxes = [];
      const text = paraText(k, boxes);
      if (text.trim()) out.push({ type: 'paragraph', text });
      for (const b of boxes) blocksOf(b, out);
    } else if (k.name === 'w:tbl') out.push(tableOf(k));
    else blocksOf(k, out);
  }
  return out;
}

const all = (n, name, out = []) => { for (const k of elements(n)) { if (k.name === name) out.push(k); else if (k.name !== 'w:tbl') all(k, name, out); } return out; };
const flat = blocks => blocks.map(b => (b.type === 'table' ? b.table.cells.map(r => r.map(c => c.text).join(' ')).join('\n') : b.text)).join('\n');

function tableOf(tbl) {
  const cells = all(tbl, 'w:tr').map(tr => {
    const row = [];
    for (const tc of all(tr, 'w:tc')) {
      row.push({ text: flat(blocksOf(tc, [])) });
      const pr = elements(tc).find(e => e.name === 'w:tcPr');
      const span = pr && elements(pr).find(e => e.name === 'w:gridSpan');
      for (let i = 1; i < Number(span?.attrs.match(/w:val\s*=\s*["'](\d+)/)?.[1] || 1); i++) row.push({ text: '' });
    }
    return row;
  });
  const width = Math.max(1, ...cells.map(r => r.length));
  for (const r of cells) while (r.length < width) r.push({ text: '' });
  return { type: 'table', table: { cells } };
}

export async function readDocx(bytes) {
  let zip;
  try { zip = await JSZip.loadAsync(bytes); } catch { throw new Error('DOCX 를 읽지 못했어요.'); }
  const main = zip.file('word/document.xml');
  if (!main) throw new Error('DOCX 를 읽지 못했어요.');
  const blocks = blocksOf(tree(await main.async('string')), []);
  for (const p of ['word/footnotes.xml', 'word/endnotes.xml', 'word/comments.xml']) {
    if (zip.file(p)) blocksOf(tree(await zip.file(p).async('string')), blocks);
  }
  return { blocks };
}
