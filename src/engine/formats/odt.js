// 워드프로세서(odt): content.xml·styles.xml 의 글자만 바꾸고 나머지 XML 은 그대로 둔다.
// 서식 때문에 여러 조각으로 나뉜 글은 문단(표는 칸) 단위로 이어 붙여 찾고, 바꿀 때는 첫 글자의 서식을 따른다.
// 속을 확인할 수 없는 것(그림·개체)은 빈 그림으로, 모르는 것은 오류로 멈춘다.
import JSZip from 'jszip';
import { escapeXml, unescapeXml, replaceInXmlText, xmlAttrValues, blankPng, toU8 } from '../util.js';
import { cellHeaders } from './blocks.js';

const MIME = 'application/vnd.oasis.opendocument.text';
const BLANK = 'Pictures/blank.png';
const NS = {
  office: 'urn:oasis:names:tc:opendocument:xmlns:office:1.0',
  text: 'urn:oasis:names:tc:opendocument:xmlns:text:1.0',
  table: 'urn:oasis:names:tc:opendocument:xmlns:table:1.0',
  draw: 'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0',
  style: 'urn:oasis:names:tc:opendocument:xmlns:style:1.0',
  meta: 'urn:oasis:names:tc:opendocument:xmlns:meta:1.0',
  svg: 'urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0',
  xlink: 'http://www.w3.org/1999/xlink',
  dc: 'http://purl.org/dc/elements/1.1/',
};
const stop = why => { throw new Error(`이 ODT는 안전하게 마스킹할 수 없어 멈췄어요: ${why}`); };

// ── XML: 원문을 보존하는 작은 나무. 고치지 않은 곳은 글자 하나까지 그대로 다시 쓴다
const TOKEN_RE = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE|<(?:"[^"]*"|'[^']*'|[^'"<>])*>|[^<]+/g;
const ATTR_RE = /([^\s=<>\/"']+)\s*=\s*("[^"]*"|'[^']*')/g;

export function parseXml(src, where = 'XML') {
  const root = { name: '#root', children: [] };
  const stack = [root];
  let at = 0;
  for (const m of src.matchAll(TOKEN_RE)) {
    if (m.index !== at) stop(`${where}의 XML 구조가 깨져 있어요.`);
    at += m[0].length;
    const t = m[0], top = stack[stack.length - 1];
    if (t.startsWith('<!--')) continue; // 주석은 화면에 안 보이는 글이라 버린다
    if (t.startsWith('<!')) stop(`${where}에 처리할 수 없는 XML 선언(CDATA·DOCTYPE)이 있어요.`);
    if (t.startsWith('<?')) { if (/^<\?xml\s/.test(t)) top.children.push({ raw: t }); continue; }
    if (t[0] !== '<') {
      const text = unescapeXml(t);
      const node = { text, raw: t, parent: top };
      if (text !== text.normalize('NFC')) { node.text = text.normalize('NFC'); node.dirty = true; }
      top.children.push(node);
      continue;
    }
    if (t[1] === '/') {
      const name = t.slice(2, -1).trim();
      if (stack.length < 2 || top.name !== name) stop(`${where}의 XML 태그 짝이 맞지 않아요.`);
      top.close = t;
      stack.pop();
      continue;
    }
    const name = (t.match(/^<([^\s\/>]+)/) || [])[1];
    if (!name) stop(`${where}의 XML 구조가 깨져 있어요.`);
    const el = { name, open: t, children: [], close: '', parent: top };
    top.children.push(el);
    if (!t.endsWith('/>')) stack.push(el);
  }
  if (at !== src.length || stack.length !== 1) stop(`${where}의 XML 구조가 깨져 있어요.`);
  return root;
}
const serialize = n => n.name === undefined
  ? (n.text !== undefined && n.dirty ? escapeXml(n.text) : n.raw)
  : (n.name === '#root' ? '' : n.open) + n.children.map(serialize).join('') + (n.close || '');

const attrsOf = el => [...(el.open || '').matchAll(ATTR_RE)].map(m => [m[1], unescapeXml(m[2].slice(1, -1))]);
const getAttr = (el, k) => attrsOf(el).find(a => a[0] === k)?.[1];
function setAttr(el, key, value) {
  const attr = value == null ? '' : ` ${key}="${escapeXml(value).replace(/"/g, '&quot;')}"`;
  let found = false;
  el.open = el.open.replace(ATTR_RE, (m, k) => (k === key ? ((found = true), attr.slice(1)) : m));
  if (!found && value != null) el.open = el.open.replace(/\s*\/?>$/, end => attr + end.trim());
}
function each(el, fn) { for (const c of [...el.children]) if (c.name !== undefined) { fn(c, el); each(c, fn); } }
const remove = el => { el.parent.children = el.parent.children.filter(c => c !== el); };
const empty = el => { el.children = []; };
const local = name => name.slice(name.indexOf(':') + 1);

// 이 모듈은 표준 접두어(text:, table: …)로 요소를 알아본다. 다르면 잘못 읽을 수 있으니 멈춘다
function checkPrefixes(root, where) {
  each(root, el => {
    for (const [k, v] of attrsOf(el)) {
      if (k === 'xmlns') stop(`${where}의 XML 이름 규칙이 표준과 달라요.`);
      if (!k.startsWith('xmlns:')) continue;
      const p = k.slice(6);
      if ((NS[p] && NS[p] !== v) || Object.entries(NS).some(([q, u]) => u === v && q !== p)) stop(`${where}의 XML 이름 규칙이 표준과 달라요.`);
    }
  });
}

// ── 글 조각(unit): 문단·칸마다 글자를 이어 붙이고, 글자마다 어느 XML 조각의 몇 번째인지 기억한다
const PARA = new Set(['text:p', 'text:h']);
const ownFlow = n => PARA.has(n) || n.startsWith('draw:') && n !== 'draw:a'
  || ['text:note', 'text:note-citation', 'text:note-body', 'office:annotation', 'text:ruby-text', 'dc:creator', 'dc:date', 'svg:title', 'svg:desc'].includes(n);
const CELL_PASS = new Set(['text:list', 'text:list-item', 'text:list-header', 'text:section', 'text:numbered-paragraph']);
const VIRTUAL = { 'text:tab': '\t', 'text:line-break': '\n' };
const DATE_RE = /^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:\d\d)?$/;

// trees: [[파일 경로, 나무]] → { units, view(본문) }
function buildUnits(trees) {
  const units = [], view = [];
  const newUnit = (ctx, el) => ({ chars: [], text: '', note: ctx.note, el, shown: false });
  const show = (u, inCell) => {
    if (u.shown) return;
    u.shown = true; u.i = units.push(u) - 1;
    if (!inCell) view.push({ type: 'p', ...(u.note && { note: u.note }), unit: u });
  };
  const push = (u, ch, ref, inCell) => { show(u, inCell); u.chars.push(ref); u.text += ch; };
  const addText = (u, node, inCell) => {
    // XML 의 이어진 공백·줄바꿈은 화면에서 한 칸이므로 한 글자로 센다
    for (const m of node.text.matchAll(/[ \t\r\n]+|[^ \t\r\n]/g)) push(u, /^[ \t\r\n]/.test(m[0]) ? ' ' : m[0], { node, a: m.index, b: m.index + m[0].length }, inCell);
  };

  function walk(el, ctx) {
    for (const c of el.children) {
      if (c.name === undefined) {
        if (c.text === undefined) continue;
        if (!ctx.unit && !c.text.trim()) continue;
        if (el.name === 'dc:date' && DATE_RE.test(c.text)) continue;
        // 문단 밖의 글(번호 모양 글자 등)은 그 요소를 한 조각으로 본다
        const u = ctx.unit || (ctx.lazy ||= newUnit(ctx, el));
        addText(u, c, !!ctx.cellUnit && u === ctx.cellUnit);
        continue;
      }
      const n = c.name;
      if (n === 'text:s' || VIRTUAL[n]) {
        if (ctx.unit) for (let k = n === 'text:s' ? Math.min(+getAttr(c, 'text:c') || 1, 100) : 1; k > 0; k--) push(ctx.unit, VIRTUAL[n] || ' ', { el: c }, ctx.unit === ctx.cellUnit);
        continue;
      }
      if (n === 'table:table') { walkTable(c, ctx); continue; }
      let next = ctx;
      if (n === 'office:annotation') next = { ...ctx, note: '메모' };
      else if (n === 'text:note') next = { ...ctx, note: '각주' };
      else if (n === 'text:deletion') next = { ...ctx, note: '삭제한 내용(변경 추적)' };
      else if (n === 'draw:text-box' || n === 'draw:custom-shape') next = { ...ctx, note: ctx.note || '글상자' };
      else if (n === 'office:master-styles') next = { ...ctx, note: '머리말·꼬리말' };
      if (PARA.has(n)) {
        if (ctx.cell) {
          const u = (ctx.cell.unit ||= newUnit(ctx, c));
          if (u.chars.length) push(u, '\n', null, true);
          walk(c, { ...next, unit: u, cellUnit: u, cell: null, lazy: null });
        } else walk(c, { ...next, unit: newUnit(next, c), cellUnit: null, lazy: null });
      } else if (ownFlow(n)) walk(c, { ...next, unit: null, cell: null, lazy: null });
      else walk(c, { ...next, cell: CELL_PASS.has(n) ? ctx.cell : null, lazy: null });
    }
  }
  function walkTable(table, ctx) {
    const rows = [];
    const collect = el => {
      for (const c of el.children) {
        if (c.name === undefined) continue;
        if (c.name === 'table:table-row') rows.push(c);
        else if (/^table:table-(header-rows|rows|row-group)$/.test(c.name)) collect(c);
        else walk({ name: el.name, children: [c] }, { ...ctx, unit: null, cell: null, lazy: null });
      }
    };
    collect(table);
    const entry = { type: 'table', rows: [], note: ctx.note };
    view.push(entry);
    for (const row of rows) {
      const line = [];
      for (const c of row.children) {
        if (c.name !== 'table:table-cell' && c.name !== 'table:covered-table-cell') continue;
        const cell = { unit: null };
        walk(c, { ...ctx, unit: null, cellUnit: null, cell, lazy: null });
        line.push(cell.unit?.shown ? cell.unit : null);
      }
      entry.rows.push(line);
    }
    const heads = cellHeaders(entry.rows.map(r => r.map(u => (u ? { text: u.text } : null))));
    entry.rows.forEach((r, i) => r.forEach((u, j) => { if (u) u.header = heads[i][j]; }));
  }
  for (const [path, tree] of trees) walk(tree, { note: path === 'styles.xml' ? '머리말·꼬리말' : '', unit: null, cell: null, lazy: null });
  return { units, view };
}

// spans: [{ start, end, text }] (조각 글 기준, 겹치지 않음) → XML 글 조각을 고친다
function editUnit(u, spans, edits) {
  for (const s of spans) {
    let placed = false;
    for (let i = s.start; i < s.end; i++) {
      const ref = u.chars[i];
      if (!ref) continue; // 칸 안의 문단 나눔은 남긴다
      if (ref.el) { if (ref.el.parent.children.includes(ref.el)) remove(ref.el); continue; }
      if (!edits.has(ref.node)) edits.set(ref.node, []);
      edits.get(ref.node).push({ a: ref.a, b: ref.b, text: placed ? '' : s.text });
      placed = true;
    }
  }
}
function commit(edits) {
  for (const [node, list] of edits) {
    list.sort((x, y) => y.a - x.a);
    for (const e of list) node.text = node.text.slice(0, e.a) + e.text + node.text.slice(e.b);
    node.dirty = true;
  }
}

// ── 속성 속의 글 (책갈피·누름틀 이름, 링크, 칸에 저장된 값 등)
const TEXT_ATTRS = new Set(['table:name', 'draw:name', 'draw:chain-next-name', 'text:name', 'text:ref-name', 'office:name', 'office:title', 'office:string-value', 'text:string-value',
  'xlink:href', 'xlink:title', 'text:description', 'text:author', 'text:title', 'table:formula', 'text:formula', 'form:value', 'text:string-value-if-true', 'text:string-value-if-false']);
const decodeHref = v => { try { return decodeURIComponent(v); } catch { return v; } };
const readable = (k, v) => (k === 'xlink:href' ? decodeHref(v) : v);
function replaceAttrs(tree, pairs) {
  const sorted = [...pairs].filter(p => p[0]).sort((a, b) => b[0].length - a[0].length);
  let count = 0;
  each(tree, el => {
    for (const [k, v] of attrsOf(el)) {
      if (!TEXT_ATTRS.has(k)) continue;
      let s = readable(k, v), hit = 0;
      for (const [a, b] of sorted) { const p = s.split(a); hit += p.length - 1; s = p.join(b); }
      if (hit) { setAttr(el, k, s); count += hit; }
    }
  });
  return count;
}
// 글을 바꾼 칸·필드에 남은 저장 값(숫자·수식)은 지운다
const VALUE_ATTRS = ['office:value', 'office:date-value', 'office:time-value', 'office:boolean-value', 'office:string-value', 'office:currency', 'table:formula', 'text:formula'];
function dropStoredValues(nodes) {
  for (const node of nodes) {
    for (let el = node.parent; el && el.open; el = el.parent) {
      if (!VALUE_ATTRS.some(k => getAttr(el, k) != null)) continue;
      for (const k of VALUE_ATTRS) setAttr(el, k, null);
      if (getAttr(el, 'office:value-type') != null) setAttr(el, 'office:value-type', 'string');
    }
  }
}

// ── 열 때 한 번: 마스킹과 상관없이 남기면 안 되는 것을 걷어낸다
const EMPTY_TEXT = new Set(['dc:creator', 'meta:creator', 'meta:creator-initials', 'loext:sender-initials', 'svg:title', 'svg:desc',
  'text:author-name', 'text:author-initials', 'text:creator', 'text:initial-creator', 'text:printed-by', 'text:title', 'text:subject', 'text:keywords', 'text:description', 'text:user-defined', 'text:file-name', 'text:template-name']);
const DROP = new Set(['office:event-listeners', 'text:section-source', 'table:table-source', 'table:cell-range-source', 'office:dde-source', 'text:dde-connection-decls', 'table:dde-links', 'office:binary-data']);
const IMAGE = new Set(['image', 'fill-image', 'background-image', 'list-level-style-image']);
const LOCAL_LINK = /^(file:|[A-Za-z]:|\\\\|\.\.\/)/i;

function sanitize(tree, found) {
  const all = [];
  each(tree, el => all.push(el));
  for (const el of all) {
    const n = el.name;
    if (['draw:plugin', 'draw:applet', 'draw:floating-frame'].includes(n)) stop('끼워 넣은 외부 개체(플러그인·웹 틀)가 있어요. 지우고 다시 저장해 주세요.');
    if (n === 'office:forms' && el.children.some(c => c.name !== undefined)) stop('입력 양식 컨트롤이 있어요. 지우고 다시 저장해 주세요.');
    if (n === 'office:script') stop('매크로가 들어 있어요. 지우고 다시 저장해 주세요.');
    if (DROP.has(n)) { remove(el); continue; }
    if (EMPTY_TEXT.has(n) || n.startsWith('text:sender-')) empty(el);
    if (n === 'draw:object' || n === 'draw:object-ole') {
      found.objects++;
      const frame = el.parent;
      remove(el);
      if (!frame.children.some(c => c.name === 'draw:image' || c.name === 'draw:text-box')) frame.children.push({ name: 'draw:image', open: '<draw:image xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>', children: [], close: '', parent: frame });
    }
  }
  each(tree, el => {
    const href = getAttr(el, 'xlink:href');
    const image = IMAGE.has(local(el.name)) && (href != null || el.name === 'draw:image' || el.children.length);
    if (image) {
      found.pictures++;
      empty(el);
      if (el.close === '' && !el.open.endsWith('/>')) el.close = `</${el.name}>`;
      setAttr(el, 'xlink:href', BLANK);
      for (const k of ['draw:mime-type', 'loext:mime-type']) setAttr(el, k, null);
    } else if (href != null && LOCAL_LINK.test(decodeHref(href))) setAttr(el, 'xlink:href', '#');
    // 그림 틀 이름은 보통 그림 파일 이름이다
    if (el.name === 'draw:frame' && el.children.some(c => c.name === 'draw:image') && getAttr(el, 'draw:name') != null) setAttr(el, 'draw:name', `그림${++found.frames}`);
  });
}

// ── 압축 파일: 아는 것만 남긴다
const KEEP = ['content.xml', 'styles.xml', 'settings.xml', 'manifest.rdf'];
async function readPackage(bytes) {
  let zip;
  try { zip = await JSZip.loadAsync(bytes); } catch { stop('파일이 깨졌거나 암호가 걸려 있어요.'); }
  const mime = zip.file('mimetype') ? (await zip.file('mimetype').async('string')).trim() : '';
  if (mime !== MIME) stop('ODT 문서가 아니에요.');
  const manifest = zip.file('META-INF/manifest.xml') ? await zip.file('META-INF/manifest.xml').async('string') : '';
  if (manifest.includes('encryption-data')) stop('암호가 걸린 문서예요. 암호를 풀고 다시 저장해 주세요.');
  const files = {};
  const found = { pictures: 0, objects: 0, frames: 0 };
  for (const [p, f] of Object.entries(zip.files)) {
    if (f.dir || p === 'mimetype' || p === 'meta.xml' || p === 'META-INF/manifest.xml') continue;
    if (KEEP.includes(p)) { files[p] = await f.async('string'); continue; }
    // 미리보기 그림·화면 설정·서명·그림·삽입 개체는 옮기지 않는다
    if (/^(Thumbnails|Configurations2|Pictures|media|ObjectReplacements)\/|^Object[^/]*(\/|$)|^layout-cache$|^META-INF\/[^/]*signatures\.xml$|^Basic\/(script-lc|[^/]+\/script-lb)\.xml$/.test(p)) continue;
    if (/^Fonts\/[^/]+\.(ttf|otf|ttc)$/i.test(p)) { files[p] = await f.async('uint8array'); continue; }
    if (/^(Basic|Scripts)\//.test(p)) stop('매크로가 들어 있어요. 지우고 다시 저장해 주세요.');
    // 안쪽 이름에는 개인정보가 있을 수 있어, 영문 맨 윗이름만 알려 준다
    const top = p.split('/')[0];
    stop(`알 수 없는 내용물(${/^[A-Za-z0-9._-]+$/.test(top) ? top : '이름 생략'})이 들어 있어요. ODT 편집기에서 새 문서에 붙여 넣어 다시 저장해 주세요.`);
  }
  if (!files['content.xml']) stop('본문(content.xml)이 없어요.');
  return { files, found };
}
const bodyTrees = files => ['content.xml', 'styles.xml'].filter(p => files[p]).map(p => {
  const tree = parseXml(files[p], p);
  checkPrefixes(tree, p);
  return [p, tree];
});

async function writePackage(files) {
  const zip = new JSZip();
  const opt = { createFolders: false };
  zip.file('mimetype', MIME, { ...opt, compression: 'STORE' });
  const types = { xml: 'text/xml', rdf: 'application/rdf+xml', png: 'image/png' };
  const version = files['content.xml'].match(/office:version="([\d.]+)"/)?.[1] || '1.3';
  const entry = (path, type, extra = '') => `<manifest:file-entry manifest:full-path="${escapeXml(path).replace(/"/g, '&quot;')}"${extra} manifest:media-type="${type}"/>`;
  for (const [p, v] of Object.entries(files)) zip.file(p, v, opt);
  zip.file('META-INF/manifest.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="${version}">${entry('/', MIME, ` manifest:version="${version}"`)}${Object.keys(files).map(p => entry(p, types[p.split('.').pop().toLowerCase()] || 'application/octet-stream')).join('')}</manifest:manifest>`, opt);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', mimeType: MIME });
}

// 검수 화면용 조각과 화면 모델
function model(units, view) {
  const id = u => (u ? `s${u.i}` : null);
  return {
    segments: units.map((u, i) => ({ id: `s${i}`, text: u.text, ref: { unit: i }, header: u.header ?? null })),
    view: view.map(v => (v.type === 'table' ? { type: 'table', rows: v.rows.map(r => r.map(id)) } : { type: 'p', ...(v.note && { note: v.note }), seg: id(v.unit) })),
  };
}

export async function openOdt(bytes) {
  const { files, found } = await readPackage(toU8(bytes));
  for (const [p, tree] of bodyTrees(files)) { sanitize(tree, found); files[p] = serialize(tree); }
  if (files['settings.xml']) {
    const tree = parseXml(files['settings.xml'], 'settings.xml');
    each(tree, el => { if (el.name === 'config:config-item' && (/Printer|CurrentDatabase|RedlineProtectionKey/.test(getAttr(el, 'config:name') || '') || getAttr(el, 'config:type') === 'base64Binary')) empty(el); });
    files['settings.xml'] = serialize(tree);
  }
  const version = files['content.xml'].match(/office:version="([\d.]+)"/)?.[1] || '1.3';
  files['meta.xml'] = `<?xml version="1.0" encoding="UTF-8"?>\n<office:document-meta xmlns:office="${NS.office}" xmlns:meta="${NS.meta}" office:version="${version}"><office:meta/></office:document-meta>`;
  if (found.pictures) files[BLANK] = blankPng();
  const { units, view } = buildUnits(bodyTrees(files));
  const m = model(units, view);
  const notes = ['문서 정보(제목·작성자)·메모 작성자·미리보기 그림은 지웁니다.'];
  if (found.pictures) notes.push(`그림 ${found.pictures}곳은 속을 확인할 수 없어 빈 그림으로 바꿉니다.`);
  if (found.objects) notes.push(`끼워 넣은 개체(차트·수식·다른 문서) ${found.objects}개는 빼고 빈 그림을 둡니다.`);
  if (files['content.xml'].includes('<text:changed-region')) notes.push('변경 추적에 남은 삭제 내용도 함께 마스킹합니다.');
  return { kind: 'odt', outExt: 'odt', segments: m.segments, view: m.view, notes, state: { files } };
}

// 변경 추적으로 낱말 일부만 고친 곳: 고치기 전 글을 이어 붙여 검문에 넣는다
function beforeChanges(tree) {
  const deleted = new Map(), out = [];
  const plain = el => el.children.map(c => (c.name === undefined ? c.text ?? '' : c.name === 'office:change-info' ? '' : c.name === 'text:s' ? ' ' : plain(c))).join('');
  each(tree, el => { if (el.name === 'text:changed-region') for (const c of el.children) if (c.name === 'text:deletion') deleted.set(getAttr(el, 'text:id') || getAttr(el, 'xml:id'), plain(c)); });
  if (!deleted.size && !serialize(tree).includes('<text:change-start')) return out;
  let inserted = 0;
  const insertIds = new Set();
  each(tree, el => { if (el.name === 'text:changed-region' && el.children.some(c => c.name === 'text:insertion')) insertIds.add(getAttr(el, 'text:id') || getAttr(el, 'xml:id')); });
  const flow = el => el.children.map(c => {
    if (c.name === undefined) return inserted ? '' : c.text ?? '';
    if (c.name === 'text:change-start' && insertIds.has(getAttr(c, 'text:change-id'))) inserted++;
    if (c.name === 'text:change-end' && insertIds.has(getAttr(c, 'text:change-id'))) inserted--;
    if (c.name === 'text:change') return deleted.get(getAttr(c, 'text:change-id')) || '';
    if (c.name === 'text:s') return ' ';
    return c.name === 'text:tracked-changes' || ownFlow(c.name) && !PARA.has(c.name) ? '' : flow(c);
  }).join('');
  each(tree, el => { if (PARA.has(el.name)) out.push(flow(el)); });
  return out;
}

// edits: Map segId → [{ start, end, text }], rawPairs: 속성 속 글에서 바꿀 [원래, 새 값]
export async function applyOdt(doc, edits, rawPairs) {
  const files = { ...doc.state.files };
  const trees = bodyTrees(files);
  const { units } = buildUnits(trees);
  const changes = new Map();
  for (const [sid, spans] of edits) editUnit(units[+sid.slice(1)], spans, changes);
  commit(changes);
  dropStoredValues([...changes.keys()]);
  for (const [p, tree] of trees) { replaceAttrs(tree, rawPairs); files[p] = serialize(tree); }
  for (const p of ['settings.xml', 'manifest.rdf']) if (files[p]) files[p] = replaceInXmlText(files[p], rawPairs).xml;
  const bytes = await writePackage(files);

  // 검문: 만든 파일을 다시 읽어 모든 글과 속성을 본다
  const zip = await JSZip.loadAsync(bytes);
  const gateTexts = [];
  for (const [p, f] of Object.entries(zip.files)) {
    gateTexts.push({ where: '파일 안 항목 이름', text: p });
    if (!/\.(xml|rdf)$/i.test(p)) continue;
    const s = await f.async('string');
    if (p !== 'content.xml' && p !== 'styles.xml') {
      // 설정 값(숫자)이 서로 붙어 전화번호처럼 보이지 않게 줄을 나눈다
      gateTexts.push({ where: p, text: unescapeXml(s.replace(/<[^>]+>/g, '\n')), attrs: xmlAttrValues(s) });
      continue;
    }
    const tree = parseXml(s, p);
    const shown = buildUnits([[p, tree]]).units.map(u => u.text);
    const hidden = [], attrs = [];
    each(tree, el => { for (const [k, v] of attrsOf(el)) { attrs.push(readable(k, v)); // '__'로 시작하는 이름은 편집기가 붙인 번호다(남은 값 검사는 attrs 로 한다)
      if (TEXT_ATTRS.has(k) && !v.startsWith('__')) hidden.push(readable(k, v)); } });
    gateTexts.push({ where: p, text: [...shown, ...hidden].join('\n'), attrs: attrs.join('\n') });
    const before = beforeChanges(tree);
    if (before.length) gateTexts.push({ where: '변경 추적 전 원래 글 (편집기에서 변경 내용을 모두 적용·거부한 뒤 다시 넣어 주세요)', text: before.join('\n') });
  }
  return { bytes, gateTexts, warnings: [] };
}

// spansOf(글) → 이름표 자리 [{ start, end, text }]
export async function restoreOdt(bytes, spansOf, tagPairs) {
  const zip = await JSZip.loadAsync(bytes);
  if (!zip.file('content.xml')) throw new Error('ODT 파일을 읽지 못했어요.');
  const files = {};
  for (const p of ['content.xml', 'styles.xml']) if (zip.file(p)) files[p] = await zip.file(p).async('string');
  const trees = bodyTrees(files);
  const { units } = buildUnits(trees);
  const changes = new Map();
  let count = 0;
  for (const u of units) {
    const spans = spansOf(u.text);
    count += spans.length;
    editUnit(u, spans, changes);
  }
  commit(changes);
  for (const [p, tree] of trees) { count += replaceAttrs(tree, tagPairs); files[p] = serialize(tree); }
  // 고친 두 파일 말고는(목록 포함) 받은 그대로. mimetype 만 압축 없이 맨 앞에 둔다
  const out = new JSZip();
  const opt = { createFolders: false };
  out.file('mimetype', MIME, { ...opt, compression: 'STORE' });
  for (const [p, f] of Object.entries(zip.files)) if (!f.dir && p !== 'mimetype') out.file(p, files[p] ?? await f.async('uint8array'), opt);
  return { bytes: await out.generateAsync({ type: 'uint8array', compression: 'DEFLATE', mimeType: MIME }), count, outExt: 'odt' };
}

// AI 의 읽기 도구는 odt 를 못 읽으므로 글(md)로도 만든다
export async function odtToText(bytes) {
  const zip = await JSZip.loadAsync(bytes);
  const files = {};
  for (const p of ['content.xml', 'styles.xml']) if (zip.file(p)) files[p] = await zip.file(p).async('string');
  const { units, view } = buildUnits(bodyTrees(files));
  const cell = u => (u ? u.text.replace(/\n/g, ' ').replace(/\|/g, '\\|') : '');
  return view.map(v => {
    if (v.type !== 'table') return (v.note ? `${v.note}: ` : '') + v.unit.text;
    const width = Math.max(1, ...v.rows.map(r => r.length));
    const line = r => `| ${Array.from({ length: width }, (_, i) => cell(r[i])).join(' | ')} |`;
    return v.rows.length ? [line(v.rows[0]), `|${' --- |'.repeat(width)}`, ...v.rows.slice(1).map(line)].join('\n') : '';
  }).filter(Boolean).join('\n\n') + '\n';
}
