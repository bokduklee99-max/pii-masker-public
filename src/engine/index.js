// 마스킹 엔진: 읽기 → 찾기 → (사람 검수) → 바꾸기 → 마지막 검문 → 복원키 / 되돌리기
import { detect, betterHit, headerRule, givenNames, TIER, TIER_LABEL } from './rules.js';
import { numberNamePairs } from './pairs.js';
import { studentIndex, findParts, rowKey, rowLabel, skey, parseSkey, codeOfTag, CAT_OF, canonical, suggestFor } from './students.js';
import { randomCode, spliceSpans, escapeRe, toU8 } from './util.js';
import { makeAllow, termsFromSegments, urlSpans, inSpans } from './allow.js';
export { makeAllow };
import { openText, applyText, restoreText } from './formats/text.js';
import { openHwpx, applyHwpx, restoreHwpx } from './formats/hwpx.js';
import { openXlsx, applyXlsx, restoreXlsx } from './formats/xlsx.js';
import { openOdt, applyOdt, restoreOdt, odtToText } from './formats/odt.js';
import { textToFormat, SAME_FORMAT } from './formats/fromtext.js';
import { blocksToMarkdown } from './formats/blocks.js';
import { readDocx } from './formats/docx.js';
import { readPdf } from './formats/pdf.js';
export { lockKey, unlockKey } from './keyfile.js';
export { rosterFromFile } from './roster.js';

// 한글·엑셀·워드·PDF 를 글(md)로 (마스킹본을 AI가 읽을 글, 산출물 합치기)
export async function readMarkdown(bytes, name) {
  if (/\.docx$/i.test(name)) return blocksToMarkdown((await readDocx(toU8(bytes))).blocks);
  if (/\.pdf$/i.test(name)) return blocksToMarkdown((await readPdf(toU8(bytes))).blocks);
  const doc = /\.xlsx$/i.test(name) ? await openXlsx(toU8(bytes), name) : await openHwpx(toU8(bytes), name);
  const text = new Map(doc.segments.map(s => [s.id, s.text]));
  const cell = id => (text.get(id) ?? '').replace(/\n/g, ' ').replace(/\|/g, '\\|');
  const table = rows => {
    if (!rows.length) return '';
    const width = Math.max(...rows.map(r => r.length));
    const line = r => '| ' + Array.from({ length: width }, (_, i) => cell(r[i])).join(' | ') + ' |';
    return [line(rows[0]), '|' + ' --- |'.repeat(width), ...rows.slice(1).map(line)].join('\n');
  };
  return doc.view.map(v => {
    if (v.type === 'table') return table(v.rows);
    if (v.type === 'sheet') return ['## ' + cell(v.title), table(v.rows.map(r => r.cells)), ...v.hf.map(h => cell(h.seg))].join('\n\n');
    return text.get(v.seg) ?? '';
  }).join('\n\n');
}
export { odtToText };
export { TIER, TIER_LABEL };

export const ACCEPT = ['hwp', 'hwpx', 'xlsx', 'csv', 'docx', 'odt', 'pdf', 'md', 'txt'];
const extOf = n => n.toLowerCase().split('.').pop();
export const DEFAULT_ACTION = { id: 'tag', quasi: 'generic', sens: 'tag' };
const SENS_PREFIX = '민감';

export function parseRoster(text) {
  return [...new Set(String(text || '').split(/[\n,，、;\t]+/).map(s => s.trim()).filter(s => s.length >= 2 && s.length <= 10))];
}

// ── 1. 읽고 찾기
// tags: 여러 문서를 한 작업으로 묶을 때 같이 쓰는 이름표 장부(같은 값 → 모든 문서에서 같은 이름표)
// students: 학번을 아는 명렬 [{ id, name }]. 주면 같은 학생을 학번·이름·변형 모두 한 코드로 묶는다(동명이인은 같은 줄의 학번으로 가림)
// decisions: 작업 폴더 전체의 결정 장부 Map(항목 열쇠 → { action, suggest }), 열 건너뛰기는 colKey(머리글) → { action: 'skip' }
// allow: 더 가리지 않을 말(선생님이 더한 것)
export async function analyze(bytes, name, { roster = [], tags = null, students = [], decisions = null, allow = [] } = {}) {
  bytes = toU8(bytes);
  const ext = extOf(name);
  if (!ACCEPT.includes(ext)) throw new Error(`이 형식(.${ext})은 아직 못 읽어요. ${ACCEPT.join(', ')} 파일을 넣어 주세요.`);
  const doc = ext === 'hwp' || ext === 'hwpx' ? await openHwpx(bytes, name) : ext === 'xlsx' ? await openXlsx(bytes, name) : ext === 'odt' ? await openOdt(bytes) : await openText(bytes, name);
  // 이름 열(이름·성명 등)에 있는 사람도 명단처럼 써서, 글 속에 성 없이 부른 이름까지 찾는다
  const people = new Set(roster);
  for (const s of doc.segments) if (headerRule(s.header)?.cat === '학생' && s.text.trim()) people.add(s.text.trim());
  const pairs = numberNamePairs(doc.segments, roster);
  for (const p of pairs) people.add(p.name);
  const givenOf = givenNames(people), given = [...givenOf.keys()];
  // 가리지 않을 말: 기본 목록(역사 인물·용어) + 이 문서의 개념어 열 + 선생님이 더한 말
  const docTerms = termsFromSegments(doc.segments);
  const skipCols = new Set();
  for (const [k, v] of decisions || []) if (v?.action === 'skip' && k.startsWith(COL)) skipCols.add(k.slice(COL.length));
  const job = { name, ext, doc, roster, given, givenOf, items: new Map(), tags: tags || new Map(), seq: 0, allow: makeAllow([...docTerms, ...allow]), docTerms, skipCols, skipSeen: new Set() };
  job.clash = roster.filter(n => job.allow.has(n)); // 역사 인물과 이름이 같은 학생: 가리긴 하지만 알려 준다
  const paired = new Set(pairs.map(p => p.num.id));
  for (const s of doc.segments) {
    if (paired.has(s.id)) continue;
    const skip = isSkipped(job, s);
    for (const h of detect(s.text, { roster, given, header: s.header, allow: job.allow, rosterOnly: skip })) addOcc(job, s.id, h);
    // 건너뛴 열에서 안 찾은 것: 마지막 검문이 '검수 때 없던 식별자'로 막지 않게 적어 둔다
    if (skip) for (const h of detect(s.text, { roster, given, allow: job.allow, idOnly: true })) job.skipSeen.add(h.value);
  }
  for (const p of pairs) {
    const hit = (seg, extra) => { const value = seg.text.trim(), start = seg.text.indexOf(value); addOcc(job, seg.id, { start, end: start + value.length, value, tier: TIER.ID, source: '열 머리글', ...extra }); };
    hit(p.who, { category: '학생', spread: true });
    // 같은 번호라도 학생이 다르면 다른 항목: 열쇠를 '번호 + 이름'으로 둔다
    hit(p.num, { category: '번호', spread: false, key: `${p.num.text.trim()}\u0000${p.name}`, pair: p.name });
  }
  spreadAll(job);
  if (students?.length) bindStudents(job, studentIndex(students));
  autoConfirm(job);
  if (decisions) applyDecisions(job, decisions);
  return job;
}

// ── 1-0. 열 건너뛰기 · 미리 확인 · 결정 장부
const COL = '\u0002열\u0000';
const colName = h => String(h ?? '').replace(/\s+/g, '');
export const colKey = header => COL + colName(header);
const isSkipped = (job, s) => !!s.header && job.skipCols.has(colName(s.header));
// 표 문서의 열: [{ header, cells, found(찾은 곳), skipped }]
export function columnsOf(job) {
  const cols = new Map();
  for (const s of job.doc.segments) {
    const h = colName(s.header);
    if (!h) continue;
    if (!cols.has(h)) cols.set(h, { header: String(s.header).trim(), cells: 0, found: 0, skipped: job.skipCols.has(h) });
    cols.get(h).cells++;
  }
  const segCol = new Map(job.doc.segments.map(s => [s.id, colName(s.header)]));
  for (const it of itemList(job)) for (const o of it.occ) { const c = cols.get(segCol.get(o.seg)); if (c) c.found++; }
  return [...cols.values()];
}
// 확실한 것은 사람이 하나하나 누르지 않아도 된다: 명렬로 누구인지 아는 학생, 번호 모양이 분명한 것, 학번·연락처 열
const SURE_CAT = new Set(['전화', '이메일', '주민번호', '학번', '반번호', '생년월일', '카드', '계좌', '여권', '면허', '사업자번호']);
function autoConfirm(job) {
  for (const it of job.items.values()) {
    if (it.reviewed || it.ambiguous || it.offRoster) continue;
    const why = it.sid ? '명렬 학생'
      : !job.students && it.source === '명단' ? '명단 이름'
      : SURE_CAT.has(it.category) && (it.source === '번호 모양' || it.source === '열 머리글') ? '번호·연락처' : '';
    if (why) { it.reviewed = true; it.auto = why; }
  }
}
// 이 문서에서 사람이 정한 것 → 장부에 남길 것 (명렬 학생·동명이인·민감 문장은 문서마다 다시 본다)
const rememberable = it => !it.sid && !it.ambiguous && !it.offRoster && it.tier !== TIER.SENS && it.reviewed && it.auto !== '명단 이름';
export function decisionOf(it) {
  if (!rememberable(it)) return null;
  return { action: it.action, ...(it.action === 'generic' && it.suggest ? { suggest: it.suggest } : {}) };
}
export function decisionsOf(job) {
  const out = {};
  for (const it of itemList(job)) { const d = decisionOf(it); if (d && !job.roster.includes(it.value)) out[it.key] = d; }
  for (const c of columnsOf(job)) out[colKey(c.header)] = { action: c.skipped ? 'skip' : 'find' };
  return out;
}
function applyDecisions(job, decisions) {
  // 다른 문서에서 그대로 두기로 한 말: 이 문서에서 못 찾은 곳에 있어도 검문이 막지 않게 (명단 학생 이름은 빼고)
  job.ledgerKeep = new Set();
  for (const [k, v] of decisions) if (v?.action === 'keep' && !k.startsWith(COL) && !k.includes('\u0000') && !job.roster.includes(k)) job.ledgerKeep.add(k);
  for (const it of job.items.values()) {
    if (it.sid || it.ambiguous || it.offRoster || it.tier === TIER.SENS || it.source === '명단' || job.roster.includes(it.value)) continue;
    const d = decisions.get(it.key);
    if (!d || !['tag', 'generic', 'keep'].includes(d.action)) continue;
    if (d.action === 'generic' && it.tier === TIER.ID) continue;
    it.action = d.action; it.reviewed = true; it.auto = '지난 결정';
    if (d.suggest) it.suggest = d.suggest;
  }
}

// ── 1-1. 명렬 학생 묶기
function studentItem(job, cat, sid) {
  const key = skey(cat, sid);
  let it = job.items.get(key);
  if (!it) {
    it = { id: `i${job.seq++}`, key, sid, pair: null, value: canonical(cat, job.students.byId.get(sid)), raws: [], tier: TIER.ID, category: cat, source: '명렬', spread: false, suggest: '', occ: [], action: DEFAULT_ACTION.id, reviewed: false };
    job.items.set(key, it);
  }
  return it;
}
function bindStudents(job, idx) {
  if (!idx.size) return;
  job.students = idx;
  job.chosen = new Map();
  const segs = job.doc.segments;
  const partsOf = new Map();
  for (const s of segs) { const p = findParts(s.text, idx, { allow: job.allow, rosterOnly: isSkipped(job, s) }); if (p.length) partsOf.set(s.id, p); }
  // 줄마다 그 줄의 학생: 줄에 명렬 학번이 하나뿐이면 그 학생
  const rowIds = new Map();
  for (const s of segs) {
    const rk = rowKey(s);
    if (rk) for (const p of partsOf.get(s.id) || []) if (p.kind === 'id') { if (!rowIds.has(rk)) rowIds.set(rk, new Set()); rowIds.get(rk).add(p.sids[0]); }
  }
  const rowSid = new Map([...rowIds].filter(([, v]) => v.size === 1).map(([k, v]) => [k, [...v][0]]));
  // 다른 규칙이 같은 자리를 잡은 것(이름 열 칸 전체, '3반 15번' 등)은 명렬 학생 항목으로 넘긴다
  for (const it of [...job.items.values()]) {
    if (it.manual) continue;
    it.occ = it.occ.filter(o => !(partsOf.get(o.seg) || []).some(p => o.start < p.end && p.start < o.end));
    if (!it.occ.length) job.items.delete(it.key);
  }
  for (const s of segs) {
    const rk = rowKey(s), rs = rk && rowSid.get(rk);
    for (const p of partsOf.get(s.id) || []) {
      const cat = CAT_OF[p.kind];
      const sid = p.sids.length === 1 ? p.sids[0] : rs && p.sids.includes(rs) ? rs : null;
      let it;
      if (sid) it = studentItem(job, cat, sid);
      else {
        // 동명이인인데 같은 줄에 학번이 없다: 줄마다 사람이 고른다
        const key = `\u0001?${cat}\u0000${p.raw.replace(/\s/g, '')}\u0000${rk || s.id}`;
        it = job.items.get(key);
        if (!it) job.items.set(key, it = { id: `i${job.seq++}`, key, sid: null, ambiguous: true, choices: p.sids, where: rowLabel(s), pair: null, value: p.raw.replace(/\s/g, ''), raws: [], tier: TIER.ID, category: cat, source: '명렬', spread: false, suggest: '', occ: [], action: DEFAULT_ACTION.id, reviewed: false });
      }
      if (!it.raws.includes(p.raw)) it.raws.push(p.raw);
      it.occ.push({ seg: s.id, start: p.start, end: p.end });
    }
  }
  for (const it of job.items.values()) {
    // 번호 칸: 같은 줄 학생과 같은 코드
    if (it.pair && it.category === '번호' && !it.sid) {
      const seg = segs.find(s => s.id === it.occ[0]?.seg);
      const ids = idx.byName.get(it.pair) || [];
      it.sid = rowSid.get(rowKey(seg)) || (ids.length === 1 ? ids[0] : null);
    }
    // 이름 열에 있는데 명렬에 없는 이름(오타·다른 학교 학생 등): 비슷한 학생을 알려 준다
    if (!it.sid && !it.ambiguous && it.category === '학생' && /^[가-힣]{2,5}$/.test(it.value.replace(/\s/g, ''))) {
      it.offRoster = true;
      it.choices = suggestFor(it.value, idx);
    }
  }
}
// 사람이 누구인지 골랐다: sid(학번) 또는 null(명렬에 없는 다른 사람 → 따로 이름표)
export function chooseStudent(job, it, sid) {
  if (!job.students) throw new Error('학번이 든 명렬이 없어요.');
  job.chosen.set(it.key, sid || null);
  if (!sid) { it.ambiguous = false; it.offRoster = false; it.choices = []; it.reviewed = true; return it; }
  if (!job.students.byId.has(sid)) throw new Error('명렬에 없는 학생이에요.');
  const to = studentItem(job, it.category === '학번' || it.category === '이름' ? it.category : '학생', sid);
  for (const o of it.occ) if (!to.occ.some(x => x.seg === o.seg && x.start === o.start)) to.occ.push(o);
  for (const r of [...(it.raws || []), it.value]) if (!to.raws.includes(r)) to.raws.push(r);
  to.reviewed = true;
  job.items.delete(it.key);
  return to;
}
// 화면에 보일 학생 이름 (작업판은 선생님 컴퓨터 안에서만 돈다)
export function studentLabel(job, sid) {
  const s = job.students?.byId.get(sid);
  return s ? `${s.name} · ${s.id}` : sid;
}
// 명렬 연결 요약: 몇 명과 이어졌는지, 고를 것이 몇 개인지
export function studentSummary(job) {
  if (!job.students) return null;
  const list = itemList(job);
  return {
    linked: new Set(list.filter(i => i.sid).map(i => i.sid)).size,
    ambiguous: list.filter(i => i.ambiguous).length,
    offRoster: list.filter(i => i.offRoster).length,
  };
}

function itemFor(job, h) {
  const key = h.key ?? h.value;
  let it = job.items.get(key);
  if (!it) {
    it = { id: `i${job.seq++}`, key, pair: h.pair || null, value: h.value, tier: h.tier, category: h.category, source: h.source, spread: h.spread, suggest: h.suggest || '', occ: [], action: DEFAULT_ACTION[h.tier], reviewed: false };
    job.items.set(key, it);
  } else {
    const best = betterHit({ source: it.source }, h);
    if (best === h && h.tier === it.tier) { it.category = h.category; it.source = h.source; }
    if (h.tier === TIER.ID && it.tier !== TIER.ID) { it.tier = TIER.ID; it.category = h.category; it.action = DEFAULT_ACTION.id; }
    it.spread = it.spread || h.spread;
    if (!it.suggest && h.suggest) it.suggest = h.suggest;
  }
  return it;
}
function addOcc(job, segId, h) {
  const it = itemFor(job, h);
  if (!it.occ.some(o => o.seg === segId && o.start === h.start)) it.occ.push({ seg: segId, start: h.start, end: h.end });
  return it;
}
// 같은 값은 문서 어디에 있어도 같이 바꾼다 (짧은 숫자 칸처럼 위치만 바꾸는 항목은 제외)
function spreadItem(job, it) {
  if (!it.spread) return;
  const re = new RegExp(it.value.length <= 2 ? `(?<![가-힣A-Za-z0-9])${escapeRe(it.value)}` : escapeRe(it.value), 'g');
  // 건너뛴 열에도 퍼뜨린다: 다른 곳에서 가리기로 한 같은 말이 그 열에만 남으면 안 되므로
  for (const s of job.doc.segments) {
    let urls;
    for (const m of s.text.matchAll(re)) {
      const end = m.index + it.value.length;
      if (it.occ.some(o => o.seg === s.id && o.start === m.index)) continue;
      if (!it.manual) {
        if (job.allow?.covers(s.text, m.index, end)) continue; // '황국신민서사' 속 이름
        urls ??= urlSpans(s.text);
        if (urls.length && inSpans(urls, m.index, end)) continue;
      }
      it.occ.push({ seg: s.id, start: m.index, end });
    }
  }
}
function spreadAll(job) { for (const it of job.items.values()) spreadItem(job, it); }

// 사람이 빠진 곳을 더한다
export function addManual(job, value, { tier = TIER.ID, category = '기타' } = {}) {
  value = String(value || '').trim();
  if (!value) throw new Error('바꿀 글을 골라 주세요.');
  const it = itemFor(job, { value, tier, category, source: '직접', spread: true });
  it.spread = true; it.reviewed = true; it.manual = true; it.action = it.action === 'keep' ? DEFAULT_ACTION[it.tier] : it.action;
  spreadItem(job, it);
  return it;
}

// 화면에 안 보이는 곳(머리말·문서 정보 등)에서만 나온 값도 직접 더했으면 목록에 넣는다
export function itemList(job) { return [...job.items.values()].filter(it => it.occ.length || it.manual); }
export function reviewState(job) {
  const list = itemList(job);
  const ok = i => i.reviewed && !i.ambiguous; // 동명이인은 누구인지 골라야 확인한 것
  return { total: list.length, reviewed: list.filter(ok).length, done: list.every(ok) };
}

// 명단을 고쳐 다시 찾았을 때, 사람이 이미 정한 것(확인·처리 방법·바꿀 말·직접 더한 것)을 옮긴다
export function carryDecisions(from, to) {
  for (const old of itemList(from)) {
    let it = to.items.get(old.key);
    if (!it && old.manual) it = addManual(to, old.value, { tier: old.tier, category: old.category });
    if (!it) continue;
    it.reviewed = old.reviewed; it.action = old.action; it.suggest = old.suggest;
  }
  // 동명이인·명렬에 없는 이름에 대해 고른 것
  if (from.chosen && to.students) for (const [k, sid] of from.chosen) { const it = to.items.get(k); if (it && (!sid || to.students.byId.has(sid))) chooseStudent(to, it, sid); }
}

// ── 2. 바꾸기
// 화면에 '→ 바뀔 말'을 미리 보여 줄 때 쓴다(이름표는 이때 정해져 결과에도 그대로 쓰인다)
export function replacementPreview(job, it) { return replacementOf(job, it); }
// 명렬 학생의 코드: 장부에 이미 있으면 그것, 없으면 아무도 안 쓴 글자
function codeFor(job, sid) {
  job.codes ||= new Map();
  if (job.codes.has(sid)) return job.codes.get(sid);
  for (const [k, t] of job.tags) if (parseSkey(k)?.sid === sid && codeOfTag(t)) { job.codes.set(sid, codeOfTag(t)); return codeOfTag(t); }
  const usedCodes = new Set([...job.tags.values()].map(codeOfTag).concat([...job.codes.values()]));
  let c; do c = randomCode(3); while (usedCodes.has(c));
  job.codes.set(sid, c);
  return c;
}
function tagFor(job, it) {
  if (job.tags.has(it.key)) return job.tags.get(it.key);
  const prefix = it.tier === TIER.SENS ? SENS_PREFIX : it.category || '기타';
  if (it.sid) { const t = `[${prefix}_${codeFor(job, it.sid)}]`; job.tags.set(it.key, t); return t; }
  const used = new Set(job.tags.values());
  // 성 없이 부른 이름은 그 사람의 이름표와 같은 글자를 쓴다: [학생_K3Q] ↔ [이름_K3Q]
  // 이름 옆 번호도 그 학생과 같은 글자: [번호_K3Q] ↔ [학생_K3Q]
  const full = it.pair || job.givenOf?.get(it.value);
  if (full) {
    const fi = job.items.get(full);
    const ft = job.tags.get(full) || (fi && fi.action === 'tag' ? tagFor(job, fi) : null);
    const code = ft && ft.match(/_([A-Z0-9]{3})\]$/)?.[1];
    const t = code && `[${prefix}_${code}]`;
    if (t && !used.has(t)) { job.tags.set(it.key, t); return t; }
  }
  // 같은 글자는 같은 사람이라는 뜻이므로, 다른 사람의 이름표와 글자가 겹치지 않게 한다
  const usedCodes = new Set([...used].map(codeOfTag).concat([...(job.codes?.values() || [])]));
  let c; do c = randomCode(3); while (usedCodes.has(c));
  const t = `[${prefix}_${c}]`;
  job.tags.set(it.key, t);
  return t;
}
function replacementOf(job, it) {
  if (it.action === 'keep') return null;
  if (it.ambiguous) throw new Error('누구인지 고르지 않은 동명이인이 있어요.');
  if (it.action === 'generic') return it.suggest || '[생략]';
  return tagFor(job, it);
}

export async function apply(job) {
  const amb = itemList(job).filter(i => i.ambiguous).length;
  if (amb) throw new Error(`누구인지 고르지 않은 동명이인이 ${amb}곳 있어요.`);
  const st = reviewState(job);
  if (!st.done) throw new Error(`아직 확인하지 않은 항목이 ${st.total - st.reviewed}개 있어요.`);
  const bySeg = new Map();
  for (const it of itemList(job)) {
    const text = replacementOf(job, it);
    if (text == null) continue;
    for (const o of it.occ) {
      if (!bySeg.has(o.seg)) bySeg.set(o.seg, []);
      bySeg.get(o.seg).push({ start: o.start, end: o.end, text, itemId: it.id, tier: it.tier });
    }
  }
  const newText = new Map(), preview = new Map(), edits = new Map();
  for (const s of job.doc.segments) {
    const spans = bySeg.get(s.id);
    if (!spans) continue;
    // 겹치면 민감 문장 > 긴 것 우선
    spans.sort((a, b) => (b.tier === TIER.SENS) - (a.tier === TIER.SENS) || (b.end - b.start) - (a.end - a.start));
    const kept = [];
    for (const sp of spans) if (!kept.some(k => sp.start < k.end && k.start < sp.end)) kept.push(sp);
    const r = spliceSpans(s.text, kept);
    newText.set(s.id, r.text);
    preview.set(s.id, r);
    edits.set(s.id, kept);
  }
  const rawPairs = itemList(job).filter(it => it.spread && it.action !== 'keep').map(it => [it.value, replacementOf(job, it)]);
  // 명렬 학생: 실제로 쓰인 모양(띄어 쓴 이름·1-3-15 등)마다 숨은 곳에서도 바꾼다
  for (const it of itemList(job)) if (it.raws && it.action !== 'keep') for (const r of it.raws) if (!rawPairs.some(p => p[0] === r)) rawPairs.push([r, replacementOf(job, it)]);
  const d = job.doc;
  const res = d.kind === 'hwp' || d.kind === 'hwpx' ? await applyHwpx(d, edits, rawPairs) : d.kind === 'xlsx' ? await applyXlsx(d, newText, rawPairs) : d.kind === 'odt' ? await applyOdt(d, edits, rawPairs) : await applyText(d, newText);
  let outName = job.name.replace(/\.[^.]+$/, '');
  for (const [a, b] of rawPairs.sort((x, y) => y[0].length - x[0].length)) outName = outName.split(a).join(b.replace(/[[\]]/g, ''));
  // 워드·PDF는 글(md)로 나오므로, 같은 이름의 다른 문서와 헷갈리지 않게 원래 형식을 붙인다
  if (d.kind === 'docx' || d.kind === 'pdf') outName += d.kind === 'pdf' ? '(PDF)' : '(워드)';
  outName = `${outName}_마스킹.${d.outExt}`;
  res.gateTexts.push({ where: '파일 이름', text: outName });
  const gate = runGate(job, res.gateTexts);
  const entries = {};
  // key: 값과 다른 열쇠(번호 짝·명렬 학생)는 장부를 다시 만들 때 필요하다. sid: 명렬 학번(같은 학생 표시)
  for (const it of itemList(job)) if (it.action === 'tag' && job.tags.has(it.key)) entries[job.tags.get(it.key)] = { value: it.value, category: it.category, tier: it.tier, ...(it.key !== it.value && { key: it.key }), ...(it.sid && { sid: it.sid }) };
  return { name: outName, bytes: res.bytes, preview, warnings: [...(d.notes || []), ...(res.warnings || [])], gate, entries };
}

// ── 3. 마지막 검문: 남은 개인정보가 하나라도 있으면 내보내기를 막는다
const TAG_RE = /\[[가-힣A-Za-z]{1,6}_[A-Z0-9]{3}\]/g;
// 바꾸기로 한 값이 글에 남았는가: 가리지 않을 더 긴 낱말 속('황국신민서사')·인터넷 주소 속은 남은 것으로 보지 않는다
export function leftIn(job, body, v) {
  if (!v || !body.includes(v)) return false;
  if (!job.allow) return true;
  let urls;
  for (let i = body.indexOf(v); i >= 0; i = body.indexOf(v, i + 1)) {
    if (job.allow.covers(body, i, i + v.length)) continue;
    urls ??= urlSpans(body);
    if (urls.length && inSpans(urls, i, i + v.length)) continue;
    return true;
  }
  return false;
}
export function runGate(job, texts) {
  const problems = [];
  const keep = new Set([...itemList(job).filter(i => i.action === 'keep').map(i => i.value), ...(job.ledgerKeep || [])]);
  const mustGo = new Set([
    ...itemList(job).filter(i => i.action !== 'keep' && (i.spread || i.value.length >= 6)).map(i => i.value),
    ...job.roster.filter(n => !keep.has(n)),
    // 명렬 학생: 쓰인 모양 그대로와 명렬 학번
    ...itemList(job).filter(i => i.raws && i.action !== 'keep').flatMap(i => i.raws.filter(r => r.length >= 3)),
    ...(job.students ? [...job.students.byId.keys()].filter(id => !keep.has(id)) : []),
  ]);
  const seen = new Set();
  const push = (p) => { const k = p.where + '\u0000' + p.value; if (!seen.has(k)) { seen.add(k); problems.push(p); } };
  for (const t of texts) {
    const body = t.text || '';
    for (const v of mustGo) if (leftIn(job, body, v) || leftIn(job, t.attrs || '', v)) push({ where: t.where, value: v, reason: '바꾸기로 한 값이 남아 있어요' });
    const clean = body.replace(TAG_RE, ' ');
    for (const h of detect(clean, { roster: job.roster, given: job.given || [], idOnly: true, allow: job.allow })) {
      if (keep.has(h.value) || mustGo.has(h.value) || job.skipSeen?.has(h.value)) continue;
      push({ where: t.where, value: h.value, category: h.category, reason: '검수 때 없던 식별자가 보여요' });
    }
  }
  return { ok: problems.length === 0, problems };
}

// ── 4. 되돌리기
// 글에서 이름표가 있는 자리만 알려 준다(서식 조각으로 나뉜 odt 를 되돌릴 때)
function tagSpans(entries) {
  const res = Object.keys(entries).flatMap(t => [[new RegExp(escapeRe(t), 'g'), t], [new RegExp(`(?<![A-Za-z0-9_가-힣])${escapeRe(t.slice(1, -1))}(?![A-Za-z0-9])`, 'g'), t]]);
  return text => {
    let end = 0;
    return res.flatMap(([re, t]) => [...text.matchAll(re)].map(m => ({ start: m.index, end: m.index + m[0].length, text: entries[t].value })))
      .sort((a, b) => a.start - b.start || b.end - a.end)
      .filter(s => s.start >= end && (end = s.end)); // 대괄호 이름표 안쪽이 또 잡힌 것은 뺀다
  };
}
export function makeTagReplacer(entries) {
  const tags = Object.keys(entries);
  const bare = tags.map(t => [t, t.slice(1, -1)]);
  return text => {
    let count = 0;
    let out = text.replace(TAG_RE, m => { if (entries[m]) { count++; return entries[m].value; } return m; });
    for (const [t, b] of bare) {
      const re = new RegExp(`(?<![A-Za-z0-9_가-힣])${escapeRe(b)}(?![A-Za-z0-9])`, 'g');
      out = out.replace(re, () => { count++; return entries[t].value; });
    }
    return { text: out, count };
  };
}
// sourceName: 마스킹할 때 만든 파일 이름(복원키에 들어 있음). AI가 글로 답했으면 그 형식으로 맞춰 준다.
export async function restore(bytes, name, entries, { sourceName } = {}) {
  bytes = toU8(bytes);
  const ext = extOf(name);
  const rep = makeTagReplacer(entries);
  const pairs = Object.entries(entries).map(([t, e]) => [t, e.value]);
  const r = ext === 'hwp' || ext === 'hwpx' ? await restoreHwpx(bytes, name, rep, pairs) : ext === 'xlsx' ? await restoreXlsx(bytes, name, rep, pairs) : ext === 'odt' ? await restoreOdt(bytes, tagSpans(entries), pairs) : await restoreText(bytes, name, rep);
  const base = name.replace(/\.[^.]+$/, '').replace(/_마스킹$/, '');
  const out = { name: `${base}_복원.${r.outExt}`, bytes: r.bytes, count: r.count };
  const want = sourceName ? SAME_FORMAT[extOf(sourceName)] : null;
  if (want && want !== r.outExt && (r.outExt === 'txt' || r.outExt === 'md')) {
    const text = new TextDecoder().decode(r.bytes);
    out.alt = { name: out.name, bytes: out.bytes };            // 글 그대로도 받을 수 있게
    out.bytes = await textToFormat(text, want);
    out.name = `${base}_복원.${want}`;
    out.converted = want;
  }
  return out;
}
