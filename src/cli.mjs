#!/usr/bin/env node
// 명령줄 도구 (나중에 Claude Code 훅에서 쓴다). 화면에는 개수만 찍고 실제 값은 절대 찍지 않는다.
//   node src/cli.mjs mask <파일> [--roster 명단.txt] [--out 폴더]
//   node src/cli.mjs restore <AI결과파일> <복원키.json> [--out 폴더]
// 복원키 비밀번호는 환경변수 PII_KEY_PASSWORD 로 받는다.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { basename, join, dirname } from 'node:path';
import * as E from './engine/index.js';

const [cmd, ...rest] = process.argv.slice(2);
const opt = (k, d) => { const i = rest.indexOf(k); return i >= 0 ? rest.splice(i, 2)[1] : d; };
const fail = m => { console.error('멈춤: ' + m); process.exit(1); };
const pw = process.env.PII_KEY_PASSWORD;

if (cmd === 'mask') {
  const rosterPath = opt('--roster');
  const roster = rosterPath ? E.parseRoster(readFileSync(rosterPath, 'utf8')) : [];
  const out = opt('--out');
  const file = rest[0] || fail('파일을 주세요.');
  if (!pw) fail('PII_KEY_PASSWORD 환경변수에 복원키 비밀번호를 넣어 주세요.');
  const job = await E.analyze(readFileSync(file), basename(file), { roster });
  const list = E.itemList(job);
  for (const it of list) it.reviewed = true; // 명령줄은 기본 선택으로 처리 (사람 검수는 화면에서)
  const r = await E.apply(job);
  const count = t => list.filter(i => i.tier === t && i.action !== 'keep').length;
  console.log(`찾음: 식별자 ${count('id')} · 준식별자 ${count('quasi')} · 민감정보 ${count('sens')}`);
  if (!r.gate.ok) fail(`마지막 검문에서 남은 개인정보 ${r.gate.problems.length}곳을 찾았어요. 화면 프로그램으로 검수해 주세요.`);
  const dir = out || dirname(file);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, r.name), r.bytes);
  writeFileSync(join(dirname(file), r.name.replace(/\.[^.]+$/, '') + '.복원키.json'), await E.lockKey(r.entries, pw, { source: r.name }));
  console.log(`마스킹본: ${join(dir, r.name)}`);
  console.log('복원키는 원본 옆에 저장했어요. AI에 올리지 마세요.');
} else if (cmd === 'restore') {
  const out = opt('--out');
  const [file, keyFile] = rest;
  if (!file || !keyFile) fail('AI 결과 파일과 복원키를 주세요.');
  if (!pw) fail('PII_KEY_PASSWORD 환경변수에 복원키 비밀번호를 넣어 주세요.');
  const key = await E.unlockKey(readFileSync(keyFile, 'utf8'), pw);
  const r = await E.restore(readFileSync(file), basename(file), key.entries);
  const dir = out || dirname(keyFile);
  writeFileSync(join(dir, r.name), r.bytes);
  console.log(`되돌린 곳 ${r.count}개 → ${join(dir, r.name)}`);
} else {
  console.log('쓰는 법: mask <파일> [--roster 명단.txt] [--out 폴더] | restore <AI결과> <복원키.json>');
}
