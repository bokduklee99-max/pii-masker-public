#!/usr/bin/env node
// AI가 만든 결과를 실제 값으로 되돌린다. 사람이 직접 실행한다(작업판의 [되돌리기]와 같다). 화면에는 개수만 찍는다.
//   node src/hook/restore.mjs <작업 폴더>              → 3_AI결과 의 파일 모두
//   node src/hook/restore.mjs <작업 폴더> <파일> ...   → 고른 파일만(이름만)
import { basename } from 'node:path';
import { real, dirOf } from './paths.mjs';
import { restoreResult, resultNames } from './sync.mjs';

const fail = m => { console.error('멈춤: ' + m); process.exit(1); };
const [dir, ...picked] = process.argv.slice(2);
if (!dir) fail('작업 폴더 경로를 주세요.');
const W = real(dir);
const names = picked.length ? picked.map(p => basename(p)) : resultNames(W);
if (!names.length) fail('되돌릴 파일이 없어요.');
let total = 0, bad = 0;
for (const n of names) {
  try { total += (await restoreResult(W, n)).count; } catch { bad++; }
}
console.log(`파일 ${names.length - bad}개에서 ${total}곳을 되돌렸어요 → ${dirOf(W, 'final')}`);
if (bad) fail(`되돌리지 못한 파일 ${bad}개`);
