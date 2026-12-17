// 훅이 쓰는 경로 계산과 저장소(~/.pii-masker). 가볍게 유지한다(도구를 부를 때마다 읽힘).
import { readFileSync, writeFileSync, mkdirSync, realpathSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, dirname, basename, sep } from 'node:path';
import { createHash } from 'node:crypto';

export const HOME = process.env.PII_HOOK_HOME || join(homedir(), '.pii-masker');

// 링크·짧은 이름(8.3)을 풀어 진짜 경로로. 아직 없는 파일은 있는 윗폴더까지만 푼다.
export function real(p, cwd = process.cwd()) {
  let s = String(p);
  if (process.platform === 'win32') s = s.replace(/^\/([a-zA-Z])(?=\/|$)/, '$1:'); // /c/Users → c:/Users
  if (s === '~' || /^~[\\/]/.test(s)) s = homedir() + s.slice(1);
  let cur = resolve(cwd, s);
  const tail = [];
  while (!existsSync(cur) && dirname(cur) !== cur) { tail.unshift(basename(cur)); cur = dirname(cur); }
  try { cur = realpathSync.native(cur); } catch {}
  return tail.length ? join(cur, ...tail) : cur;
}
const fold = p => (process.platform === 'win32' || process.platform === 'darwin' ? p.toLowerCase() : p).normalize('NFC');
// child가 parent 자신이거나 그 안에 있는가
export function inside(child, parent) {
  const c = fold(child), p = fold(parent).replace(/[\\/]+$/, '');
  return c === p || c.startsWith(p + sep);
}

const readJson = (f, d) => {
  let s;
  try { s = readFileSync(f, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return d; throw e; }
  return JSON.parse(s); // 깨졌으면 오류 → 훅이 막는다(빈 목록으로 보고 통과시키지 않음)
};
const writeJson = (f, v) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, JSON.stringify(v, null, 1), { mode: 0o600 }); };

// 작업 폴더(W) 등록부. 다섯 폴더: 명단·원본·AI용·AI결과·완성본
export const DIRS = { roster: '0_명단', source: '1_원본', ai: '2_AI용', result: '3_AI결과', final: '4_완성본' };
export const dirOf = (W, k) => join(W, DIRS[k]);
const wsFile = () => join(HOME, 'workspaces.json');
export const workspaces = () => readJson(wsFile(), []);
export function addWorkspace(w) { const l = workspaces(); if (!l.some(x => fold(x) === fold(w))) writeJson(wsFile(), [...l, w]); }
export function removeWorkspace(w) { writeJson(wsFile(), workspaces().filter(x => fold(x) !== fold(w))); }
// cwd가 등록된 작업 폴더 안이면 그 작업 폴더
export const workspaceOf = cwd => { const c = real(cwd); return workspaces().map(w => real(w)).find(w => inside(c, w)) || null; };
// 어느 대화에서도 AI가 못 여는 곳: 모든 작업 폴더의 명단·원본·완성본, 저장소
export const secretDirs = () => [real(HOME), ...workspaces().flatMap(w => ['roster', 'source', 'final'].map(k => real(dirOf(w, k))))];

const sessionFile = id => join(HOME, 'sessions', String(id).replace(/[^\w-]/g, '_') + '.json');
export const readSession = id => readJson(sessionFile(id), {});
export const sessionFolder = id => readSession(id).folder || null;
export const patchSession = (id, patch) => writeJson(sessionFile(id), { ...readSession(id), ...patch });
export const setSessionFolder = (id, folder) => patchSession(id, { folder });

const idOf = folder => createHash('sha256').update(fold(folder)).digest('hex').slice(0, 16);
const keyFile = folder => join(HOME, 'keys', idOf(folder) + '.json');
export const reviewFile = folder => join(HOME, 'review', idOf(folder) + '.json'); // 떠 있는 검수 화면 주소
// entries: 이름표 → 실제 값(대응표). files: 원본 상대경로 → 문서 번호·상태
export const loadKey = folder => readJson(keyFile(folder), { folder, entries: {}, files: {}, next: 1 });
export const saveKey = (folder, key) => writeJson(keyFile(folder), key);
