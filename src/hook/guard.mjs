// 도구 호출을 허용할지 정한다. 반환: null(상관없음) 또는 막는 까닭(AI에게 보임).
import { join } from 'node:path';
import { HOME, DIRS, dirOf, real, inside, workspaces, workspaceOf, secretDirs, sessionFolder, readSession, loadKey } from './paths.mjs';

const FILE_TOOLS = { Read: 'file_path', Edit: 'file_path', Write: 'file_path', NotebookEdit: 'notebook_path' };
const SHELLS = ['Bash', 'PowerShell', 'Monitor'];
// 개인정보 대화에서 파일을 건드리지 않아 그대로 두는 도구. 여기 없는 도구는 모두 막는다.
const HARMLESS = ['AskUserQuestion', 'TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'TaskStop', 'ToolSearch', 'Skill', 'Agent', 'EnterPlanMode', 'ExitPlanMode', 'SendMessage'];
// 이음오피스 중 밖으로 내용을 보내는 것
const OUTBOUND = /^mcp__ieumoffice__(search|image|media|read_url|pdf_ai_read|pdf_translate|epub_translate|open)$/;
// 결과를 쓰는 칸은 3_AI결과 안이어야 한다
const OUT_KEY = /^(out|output|output_path|dest|destination)$/i;
const PATH_KEY = /path|file|^out$|input|source|dir|target|template/i;

const strings = (v, k = '', out = []) => {
  if (typeof v === 'string') out.push([k, v]);
  else if (v && typeof v === 'object') for (const [kk, vv] of Object.entries(v)) strings(vv, Array.isArray(v) ? k : kk, out);
  return out;
};

// 원본을 읽으려 했을 때, 대신 읽을 마스킹본을 알려 준다
function hint(W, p) {
  if (inside(p, dirOf(W, 'roster'))) return ' 명단은 AI가 볼 수 없습니다.';
  if (inside(p, dirOf(W, 'final'))) return ' 되돌린 완성본은 사용자만 볼 수 있습니다.';
  const key = loadKey(W);
  const rec = Object.entries(key.files).find(([rel]) => inside(p, join(dirOf(W, 'source'), rel)))?.[1];
  const out = rec?.outputs?.at(-1);
  if (out) return ` 대신 마스킹본을 읽으세요: ${join(dirOf(W, 'ai'), out)}`;
  if (rec) return ' 이 문서는 아직 사용자가 작업판에서 승인하지 않았습니다. 승인할 때까지 기다려 달라고 안내하세요.';
  return ` 마스킹본은 ${dirOf(W, 'ai')} 에 있습니다.`;
}

export const ASK_DENY = '아직 개인정보를 다룰지 정하지 않았습니다. 도구를 쓰지 말고, 사용자에게 "개인정보 모드" 또는 "일반"을 입력해 달라고 말하세요.';

export function check({ tool_name: tool, tool_input: input = {}, cwd, session_id }) {
  if (readSession(session_id).mode === 'ask') return ASK_DENY; // 사용자가 모드를 고를 때까지 모든 도구 막기
  const all = workspaces();
  const mine = sessionFolder(session_id) || workspaceOf(cwd || process.cwd()); // 작업 폴더 안에서 켠 대화는 묶이기 전이라도 같게 본다
  if (!all.length && !mine) return null;
  const secret = secretDirs();
  const touches = p => secret.find(s => inside(p, s));
  const contains = p => secret.find(s => inside(s, p)); // p 아래를 뒤지면 원본까지 닿는가
  const W = mine ? real(mine) : null;
  const aiDir = W && real(dirOf(W, 'ai')), resDir = W && real(dirOf(W, 'result'));
  const ruleDir = W && real(join(W, '지침')); // 작성 지침: 개인정보를 두지 않는 곳이라 읽고 쓸 수 있다
  const inRead = p => inside(p, aiDir) || inside(p, resDir) || inside(p, ruleDir);
  const denied = p => {
    if (inside(p, real(HOME))) return '대응표 저장소는 AI가 열 수 없습니다.';
    const w = all.map(x => real(x)).find(x => inside(p, x));
    return '개인정보 원본·명단 폴더는 AI가 열 수 없습니다.' + (w ? hint(w, p) : '');
  };
  const where = W ? ` 파일 작업은 ${dirOf(W, 'ai')}(읽기) 또는 ${dirOf(W, 'result')}(읽기·쓰기) 안에서 하세요.` : '';

  if (tool in FILE_TOOLS) {
    const p = real(input[FILE_TOOLS[tool]] || '', cwd);
    if (touches(p)) return denied(p);
    if (tool !== 'Read' && /[\\/]\.claude([\\/]|$)/i.test(p)) return '개인정보 보호 중에는 Claude 설정을 고칠 수 없습니다.';
    if (!W) return null;
    if (inside(p, W)) {
      if (inside(p, resDir) || inside(p, ruleDir)) return null;
      if (inside(p, aiDir)) return tool === 'Read' ? null : '2_AI용은 읽기만 할 수 있습니다. 결과는 3_AI결과에 저장하세요.';
      return '이 위치는 AI가 열 수 없습니다.' + where + hint(W, p);
    }
    return tool === 'Read' ? null : `작업 폴더 밖에는 쓸 수 없습니다.${where}`;
  }
  if (tool === 'Grep' || tool === 'Glob') {
    const root = real(input.path || cwd, cwd);
    if (touches(root) || contains(root)) return `검색 범위에 개인정보 원본이 들어 있습니다. path를 마스킹본 폴더로 좁히세요${W ? ': ' + dirOf(W, 'ai') : ''}.`;
    if (W && inside(root, W) && !inRead(root)) return `이 위치는 검색할 수 없습니다.${where}`;
    const pat = String((tool === 'Glob' ? input.pattern : input.glob) || '');
    if (/\.\.|^([a-zA-Z]:|[\\/~])/.test(pat)) return '검색 패턴에는 상위 폴더(..)나 절대 경로를 쓸 수 없습니다. path를 쓰세요.';
    return null;
  }
  if (!W) {
    // 개인정보를 쓰지 않는 대화: 원본 폴더를 가리키는 호출만 막는다
    const text = strings(input).map(([, v]) => v).join('\n').replace(/\\+/g, '/').toLowerCase();
    const names = [...secret.map(s => s.replace(/\\/g, '/').toLowerCase()), '.pii-masker',
      ...['roster', 'source', 'final'].map(k => DIRS[k].toLowerCase() + '/')];
    return names.some(n => text.includes(n)) ? '개인정보 원본·명단·대응표를 가리키는 호출은 할 수 없습니다.' : null;
  }
  if (SHELLS.includes(tool)) return `개인정보 대화에서는 터미널 명령을 쓸 수 없습니다. Read·Grep·Glob·Write로 작업하세요.${where}`;
  if (HARMLESS.includes(tool)) return null;
  if ((tool.startsWith('mcp__ieumoffice__') && !OUTBOUND.test(tool)) || tool === 'SendUserFile') {
    const paths = strings(input).filter(([k, v]) => PATH_KEY.test(k) && v.length < 500 && !v.includes('\n'));
    const bad = paths.find(([k, v]) => {
      if (!/^([a-zA-Z]:[\\/]|\/)/.test(v)) return true;
      const p = real(v, cwd);
      return OUT_KEY.test(k) ? !inside(p, resDir) : !inRead(p);
    });
    return bad ? `개인정보 대화에서 문서 도구는 절대 경로로 ${aiDir}(읽기) 또는 ${resDir}(결과 쓰기) 안의 파일만 쓸 수 있습니다.` : null;
  }
  return `개인정보 대화에서는 ${tool} 도구를 쓸 수 없습니다.`;
}
