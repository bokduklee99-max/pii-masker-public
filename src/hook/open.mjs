// 작업판 띄우기: 서버가 없으면 켜고 브라우저를 연다
import { spawn } from 'node:child_process';
import { readFileSync, existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { reviewFile } from './paths.mjs';

export const PAGE = fileURLToPath(new URL('../../dist/hook.html', import.meta.url));

export async function running(folder) {
  try {
    const { url } = JSON.parse(readFileSync(reviewFile(folder), 'utf8'));
    const r = await fetch(url + 'ping', { headers: { connection: 'close' }, signal: AbortSignal.timeout(2000) });
    return r.ok ? url : null;
  } catch { return null; }
}
function browser(url) {
  if (process.env.PII_NO_BROWSER) return; // 시험용
  const [cmd, args] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
  spawn(cmd, args, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
}

// always: 이미 떠 있어도 창을 다시 연다. open: false면 새로 켜도 브라우저를 열지 않는다. 반환: 주소
export async function openReview(folder, { always = false, open = true } = {}) {
  if (!existsSync(PAGE)) throw Object.assign(new Error('검수 화면 파일이 없어요'), { code: 'NO_PAGE' });
  let url = await running(folder);
  if (url) { if (always) browser(url); return url; }
  rmSync(reviewFile(folder), { force: true });
  spawn(process.execPath, [fileURLToPath(new URL('./review.mjs', import.meta.url)), folder], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  for (let i = 0; i < 100 && !url; i++) { await new Promise(r => setTimeout(r, 150)); url = await running(folder); }
  if (!url) throw Object.assign(new Error('검수 화면을 켜지 못했어요'), { code: 'NO_SERVER' });
  if (open) browser(url);
  return url;
}
