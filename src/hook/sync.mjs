// 작업 폴더(W)의 문서 상태를 맞춘다. 2_AI용의 마스킹본은 사람이 작업판에서 승인한 것만 생긴다.
import { readdirSync, readFileSync, writeFileSync, statSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join, relative, basename, sep } from 'node:path';
import { createHash } from 'node:crypto';
import * as E from '../engine/index.js';
import { DIRS, dirOf, loadKey, saveKey } from './paths.mjs';
import { extOf, aliasOf, isOutputName, finalNameOf, cleanDecisions, resultRows } from '../engine/board.js';
export { aliasOf, finalNameOf };

// 화면에 그대로 보여도 되는 오류(문서 내용 없음)
export class UserError extends Error {}
const fail = m => { throw new UserError(m); };

const ROSTER_RE = /\.(xlsx|csv|txt)$/i;
const slash = p => p.split(sep).join('/');

function walk(dir, root = dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    const name = d.name.normalize('NFC');
    if (name.startsWith('.') || name.startsWith('~$')) continue;
    const p = join(dir, d.name);
    if (d.isDirectory()) walk(p, root, out);
    else if (d.isFile()) out.push({ path: p, name, rel: slash(relative(root, p)) });
  }
  return out;
}
const listFiles = dir => existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter(d => d.isFile() && !d.name.startsWith('.')).map(d => d.name.normalize('NFC')).sort() : [];
const sigOf = p => { const s = statSync(p); return `${s.size}:${Math.round(s.mtimeMs)}`; };
const outDir = W => dirOf(W, 'ai');
const removeOutputs = (W, rec) => { for (const o of rec?.outputs || []) rmSync(join(outDir(W), o), { force: true }); };
export const makeDirs = W => { for (const k of Object.keys(DIRS)) mkdirSync(dirOf(W, k), { recursive: true }); };

// 명단 파일: 0_명단의 xlsx·csv·txt 모두(이름 상관없음). rosterSig는 이름·크기·수정시각으로 만든다.
const rosterCache = new Map();
export async function readRoster(W) {
  const files = walk(dirOf(W, 'roster')).filter(f => ROSTER_RE.test(f.name)).sort((a, b) => a.rel < b.rel ? -1 : 1);
  const rosterSig = createHash('sha256').update(files.map(f => `${f.rel}|${sigOf(f.path)}`).join('\n')).digest('hex').slice(0, 16);
  if (!rosterCache.has(rosterSig)) {
    const names = new Set(), students = new Map();
    let bad = 0;
    for (const f of files) {
      try {
        const r = await E.rosterFromFile(readFileSync(f.path), f.name);
        for (const n of r.names) names.add(n);
        for (const s of r.students) if (!students.has(s.id)) students.set(s.id, s); // 학번을 알아낸 학생: 같은 학생을 한 코드로 묶는 데 쓴다
      } catch { bad++; }
    }
    rosterCache.clear();
    rosterCache.set(rosterSig, { names: [...names], students: [...students.values()], bad });
  }
  return { ...rosterCache.get(rosterSig), files: files.map(f => f.rel), rosterSig };
}

// 새 파일·바뀐 파일은 '검수 대기'로, 없어진 파일의 마스킹본은 지운다. 바뀐 게 없으면 대응표 파일을 다시 쓰지 않는다.
export async function sync(W) {
  makeDirs(W);
  const roster = await readRoster(W); // await은 대응표를 읽기 전에 끝낸다(승인과 겹쳐도 덮어쓰지 않게)
  const key = loadKey(W);
  const docs = walk(dirOf(W, 'source'));
  let changed = false;
  for (const rel of Object.keys(key.files)) if (!docs.some(d => d.rel === rel)) { removeOutputs(W, key.files[rel]); delete key.files[rel]; changed = true; }
  for (const d of docs) {
    const sig = sigOf(d.path);
    const old = key.files[d.rel];
    // 전에는 못 읽던 형식(skipped)이 읽을 수 있게 됐으면 다시 등록한다
    const newlyReadable = old?.status === 'skipped' && E.ACCEPT.includes(extOf(d.name));
    if (old && !newlyReadable && old.sig === sig && old.outputs.every(o => existsSync(join(outDir(W), o)))) continue;
    removeOutputs(W, old);
    const n = old?.n || key.next++;
    key.files[d.rel] = { n, sig, status: E.ACCEPT.includes(extOf(d.name)) ? 'pending' : 'skipped', outputs: [] };
    changed = true;
  }
  if (changed) saveKey(W, key);
  const recs = Object.values(key.files);
  const count = s => recs.filter(r => r.status === s).length;
  return {
    ok: recs.flatMap(r => r.outputs.filter(o => existsSync(join(outDir(W), o))).map(o => join(outDir(W), o))),
    done: count('ok'), pending: count('pending'), skipped: count('skipped'),
    stale: recs.filter(r => r.status === 'ok' && r.rosterSig !== roster.rosterSig).length,
    roster: roster.names.length, rosterStudents: roster.students.length, rosterBad: roster.bad, rosterFiles: roster.files.length,
  };
}

// 작업판이 그리는 전부
export async function state(W) {
  await sync(W);
  const key = loadKey(W);
  const roster = await readRoster(W);
  const finals = listFiles(dirOf(W, 'final'));
  const mtime = (where, name) => { try { return Math.round(statSync(join(dirOf(W, where), name)).mtimeMs); } catch { return 0; } };
  return {
    roster: { files: roster.files, count: roster.names.length, bad: roster.bad, names: roster.names, students: roster.students },
    tags: Object.entries(key.entries).map(([t, e]) => [e.key ?? e.value, t]),
    decisions: Object.entries(key.decisions || {}), // 작업 폴더 전체의 결정 장부: 그대로 두기·가리기·열 건너뛰기
    docs: Object.entries(key.files).sort((a, b) => a[1].n - b[1].n).map(([rel, r]) => ({
      rel, name: basename(rel), ext: extOf(rel), status: r.status,
      stale: r.status === 'ok' && r.rosterSig !== roster.rosterSig,
      alias: aliasOf(r.n, extOf(rel)), sig: r.sig,
    })),
    results: resultRows(key, listFiles(dirOf(W, 'result')).map(name => ({ name, mtime: mtime('result', name) })), finals),
    finals,
    finalTimes: Object.fromEntries(finals.map(n => [n, mtime('final', n)])), // 작업판의 '최근 바뀐 순' 정렬용
  };
}

// /doc: 검수할 문서의 내용
export async function docBytes(W, rel) {
  await sync(W);
  const key = loadKey(W);
  const rec = Object.hasOwn(key.files, rel) ? key.files[rel] : null;
  if (!rec || rec.status === 'skipped') fail('그런 문서가 없어요.');
  return { rel, sig: rec.sig, alias: aliasOf(rec.n, extOf(rel)), bytes: readFileSync(join(dirOf(W, 'source'), rel)).toString('base64') };
}

// 사람이 [AI에게 넘기기]를 누른 문서를 2_AI용에 쓴다
export async function approve(W, { rel, sig, name, bytes, entries, decisions, allow }) {
  const src = k => join(dirOf(W, 'source'), k);
  let key = loadKey(W);
  let rec = Object.hasOwn(key.files, rel) ? key.files[rel] : null;
  if (!rec || rec.sig !== sig || !existsSync(src(rel)) || sigOf(src(rel)) !== sig) fail('그사이 원본이 바뀌었어요. 화면을 새로 고쳐 다시 검수해 주세요.');
  // 파일 이름에도 개인정보가 들어갈 수 있어, AI에게는 번호 이름만 보인다
  if (!isOutputName(name, rec.n)) fail('마스킹본 이름이 맞지 않아요.');
  if (typeof bytes !== 'string' || !entries || typeof entries !== 'object') fail('요청이 올바르지 않아요.');
  const body = Buffer.from(bytes, 'base64');
  const outputs = [[name, body]];
  if (/\.(hwpx|xlsx|odt)$/.test(name)) { // AI의 읽기 도구는 한글·엑셀·ODT를 못 읽으므로 글(md)도 만든다
    let p;
    try { p = { markdown: name.endsWith('.odt') ? await E.odtToText(body) : await E.readMarkdown(body, name) }; }
    catch { fail('AI가 읽을 글을 만들지 못했어요.'); }
    // 이름표 속 글자와 겹치는 것, 칸 위치로만 바꾸는 짧은 번호('3'번 등)는 빼고 본다
    const text = p.markdown.replace(/\[[가-힣A-Za-z]{1,6}_[A-Z0-9]{3}\]/g, ' ');
    // 가리지 않을 더 긴 낱말 속('황국신민서사')·인터넷 주소 속은 남은 것으로 보지 않는다
    const job = { allow: E.makeAllow(Array.isArray(allow) ? allow.filter(w => typeof w === 'string').slice(0, 5000) : []) };
    if (Object.values(entries).some(e => !/^\d{1,3}$/.test(e.value) && E.leftIn(job, text, e.value))) fail('읽기용 글에 바꾸기로 한 값이 남아 있어 넘기지 않았어요.');
    outputs.push([name.replace(/\.[^.]+$/, '.md'), p.markdown]);
  }
  const { rosterSig } = await readRoster(W);
  key = loadKey(W); // 오래 걸린 사이 다른 쪽이 고쳤을 수 있어 다시 읽는다
  rec = Object.hasOwn(key.files, rel) ? key.files[rel] : null;
  if (!rec || rec.sig !== sig) fail('그사이 원본이 바뀌었어요. 화면을 새로 고쳐 다시 검수해 주세요.');
  removeOutputs(W, rec);
  Object.assign(key.entries, entries);
  key.decisions = { ...(key.decisions || {}), ...cleanDecisions(decisions) };
  saveKey(W, key); // 대응표를 먼저 저장해야 마스킹본을 되돌릴 수 있다
  mkdirSync(outDir(W), { recursive: true });
  for (const [n, b] of outputs) writeFileSync(join(outDir(W), n), b);
  rec.status = 'ok';
  rec.outputs = outputs.map(o => o[0]);
  rec.rosterSig = rosterSig;
  saveKey(W, key);
}

// 다시 검수: 넘긴 마스킹본을 거둔다
export function retract(W, rel) {
  const key = loadKey(W);
  const rec = Object.hasOwn(key.files, rel) ? key.files[rel] : null;
  if (!rec) return;
  removeOutputs(W, rec);
  rec.outputs = []; rec.status = 'pending'; delete rec.rosterSig;
  saveKey(W, key);
}

// 3_AI결과의 파일 하나를 되돌려 4_완성본에 쓴다. 반환: { final: 완성본 이름, count: 되돌린 곳 수 }
export async function restoreResult(W, name) {
  if (typeof name !== 'string' || !name || name !== basename(name) || /[\\/:]/.test(name) || name.startsWith('.') || name === '..') fail('파일 이름만 쓸 수 있어요.');
  const file = join(dirOf(W, 'result'), name);
  if (!existsSync(file) || !statSync(file).isFile()) fail('그런 결과 파일이 없어요.');
  const key = loadKey(W);
  if (!Object.keys(key.entries).length) fail('이 작업 폴더의 대응표가 없어요.');
  let r;
  try { r = await E.restore(readFileSync(file), name, key.entries); } catch { fail('이 파일은 되돌리지 못했어요.'); }
  const final = finalNameOf(key, name, extOf(r.name));
  mkdirSync(dirOf(W, 'final'), { recursive: true });
  writeFileSync(join(dirOf(W, 'final'), final), r.bytes);
  return { final, count: r.count };
}
export const resultNames = W => listFiles(dirOf(W, 'result'));
