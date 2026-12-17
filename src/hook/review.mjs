#!/usr/bin/env node
// 작업판 서버: 이 컴퓨터 안(127.0.0.1)에서만 열린다. 주소의 긴 암호를 모르면 아무것도 못 받는다.
//   node src/hook/review.mjs <작업 폴더>
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { real, reviewFile, dirOf, DIRS } from './paths.mjs';
import { state, docBytes, approve, retract, restoreResult, UserError } from './sync.mjs';
import { PAGE } from './open.mjs';

console.log = console.info = console.warn = () => {};
const W = real(process.argv[2]);
const token = randomBytes(24).toString('hex');
const IDLE = 2 * 60 * 60 * 1000; // 두 시간 동안 아무 일 없으면 끝낸다
const stateFile = reviewFile(W);
const quit = () => { try { if (JSON.parse(readFileSync(stateFile, 'utf8')).pid === process.pid) rmSync(stateFile); } catch {} process.exit(0); };
let timer = setTimeout(quit, IDLE);

// 정해진 다섯 폴더만 탐색기로 연다
function openFolder(where) {
  if (!Object.hasOwn(DIRS, where)) throw new UserError('열 수 없는 폴더예요.');
  const dir = dirOf(W, where);
  mkdirSync(dir, { recursive: true });
  if (process.env.PII_NO_BROWSER) return; // 시험용
  const [cmd, args] = process.platform === 'win32' ? ['explorer.exe', [dir]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [dir]];
  spawn(cmd, args, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
}
async function readBody(req) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > 100e6) throw new UserError('파일이 너무 커요.'); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new UserError('요청이 올바르지 않아요.'); }
}

const server = createServer(async (req, res) => {
  const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type + '; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }); res.end(body); };
  const url = new URL(req.url, 'http://x');
  const [, t, route = ''] = url.pathname.split('/');
  if (t !== token || req.headers.host !== `127.0.0.1:${server.address().port}`) return send(404, '{}');
  clearTimeout(timer); timer = setTimeout(quit, IDLE);
  try {
    if (req.method === 'GET') {
      if (route === '') return send(200, readFileSync(PAGE), 'text/html');
      if (route === 'ping') return send(200, '{}');
      if (route === 'state') return send(200, JSON.stringify(await state(W)));
      if (route === 'doc') return send(200, JSON.stringify(await docBytes(W, url.searchParams.get('rel') || '')));
    }
    if (req.method === 'POST' && ['approve', 'retract', 'restore', 'open'].includes(route)) {
      const data = await readBody(req);
      if (route === 'approve') await approve(W, data);
      else if (route === 'retract') retract(W, data.rel);
      else if (route === 'open') openFolder(data.where);
      else return send(200, JSON.stringify({ final: (await restoreResult(W, data.name)).final }));
      return send(200, '{}');
    }
    send(404, '{}');
  } catch (e) { send(400, JSON.stringify({ error: e instanceof UserError ? e.message : '처리하지 못했어요.' })); } // 문서 내용이 섞일 수 있어 정해 둔 글만 보낸다
});
server.listen(0, '127.0.0.1', () => {
  mkdirSync(dirname(stateFile), { recursive: true });
  writeFileSync(stateFile, JSON.stringify({ url: `http://127.0.0.1:${server.address().port}/${token}/`, pid: process.pid }), { mode: 0o600 });
});
