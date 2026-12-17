// 명렬 기준 학생 묶기: 같은 학생은 어느 문서를 언제 마스킹해도 같은 이름표 글자를 쓴다.
//   [학생_K3Q] 김하늘 · [학번_K3Q] 10301 · [이름_K3Q] 하늘 · [번호_K3Q] 1
// 학생 코드는 이름표 장부(대응표)의 열쇠 '\u0001종류\u0000학번'에서 다시 읽으므로 따로 저장하지 않는다.
import { givenOfName, GIVEN_TAIL } from './rules.js';
import { urlSpans, inSpans } from './allow.js';

export const skey = (cat, sid) => `\u0001${cat}\u0000${sid}`;
export function parseSkey(k) {
  const m = /^\u0001([^?\u0000][^\u0000]*)\u0000(\d{5})$/.exec(String(k));
  return m ? { cat: m[1], sid: m[2] } : null;
}
export const codeOfTag = t => /_([A-Z0-9]{3})\]$/.exec(String(t || ''))?.[1] || null;

const push = (m, k, v) => { if (!m.has(k)) m.set(k, []); if (!m.get(k).includes(v)) m.get(k).push(v); };
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// students: [{ id: '10301', name: '김하늘' }]
export function studentIndex(students = []) {
  const byId = new Map(), byName = new Map(), byGiven = new Map();
  for (const s of students) {
    const id = String(s?.id ?? ''), name = String(s?.name ?? '').replace(/\s/g, '');
    if (!/^\d{5}$/.test(id) || !/^[가-힣]{2,5}$/.test(name) || byId.has(id)) continue;
    byId.set(id, { id, name });
    push(byName, name, id);
    const g = givenOfName(name);
    if (g) push(byGiven, g, id);
  }
  const grades = new Set([...byId.keys()].map(id => id[0]));
  const names = [...byName.keys()].sort((a, b) => b.length - a.length);
  const givens = [...byGiven.keys()];
  return {
    byId, byName, byGiven, size: byId.size,
    grade: grades.size === 1 ? [...grades][0] : null, // 한 학년 명렬이면 '3반 15번'도 학번으로 알아본다
    // 이름 글자 사이 띄어쓰기 하나는 같은 이름으로 본다: '최 서아' = 최서아
    nameRe: names.length ? new RegExp(names.map(n => [...n].map(esc).join('\\s?')).join('|'), 'g') : null,
    givenRe: givens.length ? new RegExp(`(?<![가-힣])(${givens.map(esc).join('|')})(?=${GIVEN_TAIL}(?![가-힣]))`, 'g') : null,
  };
}

const sidOf = (g, c, n) => String(+g * 10000 + +c * 100 + +n);
// 학번을 쓰는 여러 모양: 1학년 3반 15번 / 1-3-15 / 3반 15번(한 학년 명렬일 때) / 10315
const ID_RES = [
  [/(?<!\d)([1-3])\s*학년\s*(\d{1,2})\s*반\s*(\d{1,2})\s*번/g, (m) => sidOf(m[1], m[2], m[3])],
  [/(?<![\d-])([1-3])\s*-\s*(\d{1,2})\s*-\s*(\d{1,2})(?![\d-])/g, (m) => sidOf(m[1], m[2], m[3])],
  [/(?<!\d)(?<!학년\s*)(\d{1,2})\s*반\s*(\d{1,2})\s*번/g, (m, idx) => (idx.grade ? sidOf(idx.grade, m[1], m[2]) : null)],
  [/(?<!\d)(\d{5})(?!\d)/g, (m) => m[1]],
];

// 글 한 조각에서 명렬 학생을 가리키는 곳. 반환: [{ start, end, kind: 'id'|'name'|'given', sids, raw }]
// allow: 가리지 않을 말(더 긴 낱말 속 이름은 건너뜀). rosterOnly: 건너뛰기로 한 열 — 성까지 붙은 이름·학번만
export function findParts(text, idx, { allow = null, rosterOnly = false } = {}) {
  const parts = [], taken = [];
  if (!text || !idx?.size) return parts;
  const urls = urlSpans(text);
  const add = (start, end, kind, sids) => {
    if (!sids?.length || taken.some(([a, b]) => start < b && a < end)) return;
    if (urls.length && inSpans(urls, start, end)) return;
    if (kind !== 'id' && allow?.covers(text, start, end)) return;
    if (rosterOnly && kind === 'given') return;
    taken.push([start, end]);
    parts.push({ start, end, kind, sids: [...sids], raw: text.slice(start, end) });
  };
  for (const [re, toId] of ID_RES) for (const m of text.matchAll(re)) {
    const id = toId(m, idx);
    if (id && idx.byId.has(id)) add(m.index, m.index + m[0].length, 'id', [id]);
  }
  if (idx.nameRe) for (const m of text.matchAll(idx.nameRe)) add(m.index, m.index + m[0].length, 'name', idx.byName.get(m[0].replace(/\s/g, '')));
  if (idx.givenRe) for (const m of text.matchAll(idx.givenRe)) add(m.index, m.index + m[1].length, 'given', idx.byGiven.get(m[1]));
  return parts.sort((a, b) => a.start - b.start);
}

// 같은 줄(표의 한 행)인지 알아보는 열쇠. 표가 아니면 null
export function rowKey(seg) {
  const r = seg?.ref;
  if (!r) return null;
  if (r.r != null && r.c != null) return `c:${r.r}`;
  if (r.cell) return `x:${r.sheet}!${r.cell.replace(/^[A-Z]+/, '')}`;
  if (r.row != null && r.blockIndex != null) return `t:${r.blockIndex}:${r.row}`;
  return null;
}
export function rowLabel(seg) {
  const r = seg?.ref;
  if (r?.r != null) return `${r.r + 1}번째 줄`;
  if (r?.cell) return `${r.cell.replace(/^[A-Z]+/, '')}행`;
  if (r?.row != null) return `표 ${r.row + 1}번째 줄`;
  return '문장 속';
}

export const CAT_OF = { id: '학번', name: '학생', given: '이름' };
export function canonical(cat, st) {
  if (cat === '학번') return st.id;
  if (cat === '이름') return givenOfName(st.name) || st.name;
  return st.name;
}

// 명렬에 없는 이름의 후보: 한 글자만 다른 이름
export function suggestFor(value, idx) {
  const v = String(value || '').replace(/\s/g, '');
  if (!/^[가-힣]{2,5}$/.test(v)) return [];
  const out = [];
  for (const [name, ids] of idx.byName) {
    if (name.length !== v.length) continue;
    let diff = 0;
    for (let i = 0; i < v.length && diff < 2; i++) if (v[i] !== name[i]) diff++;
    if (diff === 1) out.push(...ids);
  }
  return out.slice(0, 6);
}
