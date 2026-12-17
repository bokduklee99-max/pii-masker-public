#!/usr/bin/env node
// 학생 산출물(학생 1명당 파일 1개, 파일 이름은 '학번 이름 과제명')을 반별 csv 한 개로 합친다.
//   node scripts/merge-submissions.mjs <저장 폴더> <산출물 폴더...>
// 결과 파일 이름에는 학년·반만 남는다. 화면에는 개수만 찍는다(파일 이름에 학생 이름이 있으므로 찍지 않는다).
import { readFileSync, writeFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, resolve, relative, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readMarkdown } from '../src/engine/index.js';

const TASKS = [['인물조사', /인물/], ['논쟁적 글쓰기', /논쟁/]];
const DOC = /\.(docx|hwp|hwpx|pdf)$/i;

const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e =>
  e.name.startsWith('~$') || e.name.startsWith('.') ? [] : e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]);
const csvCell = v => (/[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
// 과제는 파일에서 가까운 이름부터 본다: 파일 이름 → 바로 위 폴더 → 그 위 폴더
const taskOf = path => {
  for (const part of path.normalize('NFC').split(/[\\/]/).reverse()) {
    const hit = TASKS.filter(([, re]) => re.test(part));
    if (hit.length === 1) return hit[0][0];
  }
  return null;
};
const freeName = (dir, stem, ext) => {
  let p = join(dir, stem + ext);
  for (let i = 2; existsSync(p); i++) p = join(dir, `${stem} (${i})${ext}`);
  return p;
};

export async function merge(folders, outDir) {
  const classes = new Map(), problems = [];
  for (const root of folders.map(f => resolve(f))) for (const file of walk(root)) {
    const name = basename(file).normalize('NFC');
    const note = why => problems.push(`${why}: ${relative(root, file)}`);
    if (!DOC.test(name)) { note('문서 형식이 아님'); continue; }
    const m = name.match(/^\s*(\d{5})[\s_-]*([가-힣]{2,5}?)(?=[\s_().-]|인물|논쟁)/);
    const task = taskOf(join(basename(root), relative(root, file)));
    if (!m) { note('파일 이름이 "학번 이름" 모양이 아님'); continue; }
    if (!task) { note('어느 과제인지 모름'); continue; }
    let text = '';
    try {
      text = (await readMarkdown(new Uint8Array(readFileSync(file)), name)).trim();
    } catch { /* 아래에서 '못 읽음'으로 남긴다 */ }
    if (!text) { note('내용을 읽지 못함'); continue; }
    const [, num, student] = m;
    const cls = `${num[0]}학년${Number(num.slice(1, 3))}반`;
    const rows = classes.get(cls) || classes.set(cls, new Map()).get(cls);
    const key = `${num} ${student}`;
    const row = rows.get(key) || rows.set(key, { num, student, tasks: {} }).get(key);
    const list = (row.tasks[task] ||= []);
    if (list.includes(text)) continue;
    if (list.length) note('같은 학생·과제의 내용이 다른 파일이 둘 이상(모두 넣음)');
    list.push(text);
  }
  const summary = [];
  for (const [cls, rows] of [...classes].sort(([a], [b]) => a.localeCompare(b, 'ko', { numeric: true }))) {
    const sorted = [...rows.values()].sort((a, b) => a.num.localeCompare(b.num));
    const nums = sorted.map(r => r.num);
    for (const n of new Set(nums.filter((n, i) => nums.indexOf(n) !== i))) problems.push(`같은 학번에 이름이 둘: ${n}`);
    const table = [['학번', '이름', ...TASKS.map(t => t[0])],
      ...sorted.map(r => [r.num, r.student, ...TASKS.map(([t]) => (r.tasks[t] || []).join('\n\n'))])];
    writeFileSync(freeName(outDir, cls, '.csv'), '\uFEFF' + table.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n');
    summary.push({ cls, students: sorted.length, counts: TASKS.map(([t]) => [t, sorted.filter(r => r.tasks[t]).length]) });
  }
  return { summary, problems };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [outDir, ...folders] = process.argv.slice(2);
  const fail = m => { console.error(m); process.exit(1); };
  if (!outDir || !folders.length) fail('산출물 폴더를 이 시작 파일 위에 끌어다 놓으세요.');
  if (!existsSync(outDir)) fail('저장 폴더가 없어요.');
  if (!folders.every(f => existsSync(f) && statSync(f).isDirectory())) fail('폴더만 끌어다 놓으세요. 압축 파일은 먼저 풀어 주세요.');
  const { summary, problems } = await merge(folders, outDir);
  for (const s of summary) console.log(`${s.cls}: 학생 ${s.students}명 (${s.counts.map(([t, n]) => `${t} ${n}`).join(' · ')})`);
  if (!summary.length) console.log('합칠 파일을 찾지 못했어요.');
  if (problems.length) {
    const log = freeName(dirname(resolve(folders[0])), '합치기_확인필요', '.txt');
    writeFileSync(log, '\uFEFF' + problems.join('\r\n') + '\r\n');
    console.log(`확인할 것 ${problems.length}건: ${log}\n(학생 이름이 들어 있으니 AI에게 보여 주지 마세요)`);
  }
}
