#!/usr/bin/env node
// 작업 폴더(W)에 훅을 건다: <W>/.claude/settings.json (전역 설정은 건드리지 않음)
//   node src/hook/install.mjs <W> [--shortcut]   다섯 폴더 만들기 · 등록 · 훅 걸기 (--shortcut: 바탕화면에 시작 파일)
//   node src/hook/install.mjs <W> --remove        등록과 훅 빼기 (폴더와 파일은 지우지 않음)
//   node src/hook/install.mjs --global            전역 설정(~/.claude/settings.json)에 훅 걸기: 모든 새 대화가 모드를 고른다
//   node src/hook/install.mjs --global --remove   전역 훅 빼기
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { join, resolve, basename, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { real, addWorkspace, removeWorkspace, workspaces } from './paths.mjs';
import { makeDirs } from './sync.mjs';

const args = process.argv.slice(2);
const remove = args.includes('--remove');
const global = args.includes('--global');
const dir = args.find(a => !a.startsWith('--'));
if (!dir && !global) { console.error('작업 폴더 경로를 주세요. (전역으로 걸려면 --global)'); process.exit(1); }
const W = !global && real(resolve(dir));

if (!remove && !(process.env.PII_SKIP_BUILD && existsSync(fileURLToPath(new URL('../../dist/hook.html', import.meta.url))))) { // 작업판 화면 파일 만들기
  const b = spawnSync(process.execPath, [fileURLToPath(new URL('../../scripts/build.mjs', import.meta.url)), '--hook'], { stdio: 'inherit' });
  if (b.status !== 0) { console.error('작업판 화면을 만들지 못해 훅을 걸지 않았어요.'); process.exit(1); }
}

const HOOK = fileURLToPath(new URL('./hook.mjs', import.meta.url)).replace(/\\/g, '/');
const ours = g => g.hooks?.some(h => h.args?.some(a => a.endsWith('/src/hook/hook.mjs')));
const globalFile = join(homedir(), '.claude', 'settings.json');
const hasOurs = f => existsSync(f) && Object.values(JSON.parse(readFileSync(f, 'utf8')).hooks || {}).some(l => l.some(ours));

// file의 설정에서 우리 훅을 빼고, add면 다시 넣는다. 바뀐 게 없고 add가 아니면 아무것도 쓰지 않는다. 반환: 썼는가
function edit(file, add) {
  const had = existsSync(file);
  if (!had && !add) return false;
  const settings = had ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const before = JSON.stringify(settings);
  const hooks = (settings.hooks ||= {});
  for (const [event, extra, timeout] of [['SessionStart', {}, 30], ['UserPromptSubmit', {}, 300], ['PreToolUse', { matcher: '*' }, 60]]) {
    hooks[event] = (hooks[event] || []).filter(g => !ours(g));
    if (add) hooks[event].push({ ...extra, hooks: [{ type: 'command', command: 'node', args: [HOOK], timeout, onFailure: 'block' }] });
    if (!hooks[event].length) delete hooks[event];
  }
  if (!Object.keys(hooks).length) delete settings.hooks;
  if (!add && JSON.stringify(settings) === before) return false;
  if (had) copyFileSync(file, file + `.backup-${Date.now()}`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
  return true;
}

if (global) {
  edit(globalFile, !remove);
  if (remove) {
    console.log(`전역 훅을 뺐어요: ${globalFile}\n작업 폴더에서만 보호하려면 node src/hook/install.mjs <작업폴더> 를 다시 실행하세요.`);
    process.exit(0);
  }
  const cleaned = workspaces().filter(w => edit(join(w, '.claude', 'settings.json'), false));
  console.log(`전역 훅을 걸었어요: ${globalFile}\n이제 새 대화는 시작할 때 "개인정보 모드"인지 "일반"인지 묻습니다. 이미 열린 대화는 그대로예요.`
    + (cleaned.length ? `\n겹치지 않게 작업 폴더 ${cleaned.length}곳의 훅은 뺐어요.` : ''));
  process.exit(0);
}

const file = join(W, '.claude', 'settings.json');
if (remove) { edit(file, false); removeWorkspace(W); console.log(`훅을 뺐어요: ${file}\n폴더와 파일은 그대로 두었어요.`); process.exit(0); }
makeDirs(W);
addWorkspace(W);
if (hasOurs(globalFile)) {
  edit(file, false);
  console.log(`전역 훅이 이미 걸려 있어서 작업 폴더에는 훅을 따로 걸지 않았어요.\n폴더 다섯 개(0_명단·1_원본·2_AI용·3_AI결과·4_완성본)를 만들고 등록했어요. 이 폴더에서 claude를 새로 시작하면 보호와 작업판이 저절로 켜집니다.`);
} else {
  edit(file, true);
  console.log(`훅을 걸었어요: ${file}\n폴더 다섯 개(0_명단·1_원본·2_AI용·3_AI결과·4_완성본)를 만들고 등록했어요.\n이 폴더에서 claude를 새로 시작하면 보호와 작업판이 저절로 켜집니다.`);
}

if (args.includes('--shortcut')) {
  const desk = join(homedir(), 'Desktop');
  if (!existsSync(desk)) console.log('바탕화면 폴더를 찾지 못해 시작 파일은 만들지 않았어요.');
  else {
    const cmd = join(desk, `${basename(W)} 작업 시작.cmd`);
    writeFileSync(cmd, `@echo off\r\nchcp 65001>nul\r\ncd /d "${W}"\r\nclaude\r\n`, 'utf8');
    console.log(`바탕화면에 시작 파일을 만들었어요: ${cmd}`);
    const boardCmd = join(desk, `${basename(W)} 작업판.cmd`);
    const BOARD = fileURLToPath(new URL('./board.mjs', import.meta.url));
    writeFileSync(boardCmd, `@echo off\r\nchcp 65001>nul\r\nnode "${BOARD}" "${W}" || pause\r\n`, 'utf8');
    console.log(`바탕화면에 작업판 바로가기를 만들었어요: ${boardCmd}`);
  }
}
