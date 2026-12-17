#!/usr/bin/env node
// Claude Code 훅 하나로 세 가지를 맡는다: SessionStart · UserPromptSubmit · PreToolUse
// 오류가 나면 exit 2 = 막는다. (통과시키면 개인정보가 새므로)
import { join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { real, inside, secretDirs, workspaces, workspaceOf, dirOf, sessionFolder, setSessionFolder, readSession, patchSession } from './paths.mjs';
import { check } from './guard.mjs';

// 부품이 찍는 글이 훅의 답(JSON)에 섞이지 않게
console.log = console.info = console.warn = (...a) => process.stderr.write(a.join(' ') + '\n');
const reply = o => process.stdout.write(JSON.stringify(o));
const context = (event, text, extra = {}) => reply({ hookSpecificOutput: { hookEventName: event, additionalContext: text }, ...extra });
const block = reason => reply({ decision: 'block', reason, hookSpecificOutput: { hookEventName: 'UserPromptSubmit', suppressOriginalPrompt: true } });

// 옛 방식 명령: 이제는 작업 폴더에서 claude를 켜면 저절로 된다
const OLD = /^\s*개인정보\s*(폴더|해제)\s*[:：]/m;
const INSTALL = fileURLToPath(new URL('./install.mjs', import.meta.url));
const ASK_Q = '개인정보를 다룰 건가요? 다루면 "개인정보 모드", 아니면 "일반"이라고 입력하세요.';
const ASK_NOTE = '이 대화는 아직 개인정보를 다룰지 정하지 않았습니다. 다른 일을 하기 전에, 답장에서 사용자에게 먼저 "' + ASK_Q + '"라고 묻고 기다리세요. 사용자가 직접 입력해 정하기 전까지 모든 도구가 막혀 있고, Claude가 모드를 바꿀 수는 없습니다.';

// 글 전체가 모드 명령인가. 반환: { priv: true, arg } | { normal: true } | null
function command(prompt) {
  const t = prompt.trim().replace(/[。.!！]+$/, '').trim();
  const m = t.match(/^개인정보\s*모드(?:\s*[:：]\s*(.*))?$/s);
  if (m) return { priv: true, arg: (m[1] || '').trim() };
  return /^(일반|일반\s*모드|아니요|아니오|아니)$/.test(t) ? { normal: true } : null;
}
const fold = s => s.normalize('NFC').toLowerCase();
const names = list => list.map(w => basename(w)).join(', ');

function guide(W) {
  return [
    '이 대화는 개인정보 대화입니다. 작업 폴더에서 시작해 저절로 보호가 켜졌습니다.',
    `- 원본·명단·완성본 폴더는 열 수 없습니다. 마스킹본만 읽으세요: ${dirOf(W, 'ai')}`,
    '- 마스킹본은 사용자가 브라우저의 작업판에서 [AI에게 넘기기]를 누른 문서만 생깁니다.',
    `- 결과 파일은 ${dirOf(W, 'result')} 에 저장하세요. 사용자가 작업판에서 실제 값으로 되돌립니다.`,
    '- [학생_K3Q] 같은 이름표는 글자 하나 바꾸지 말고 그대로 쓰세요. 뒤 글자가 같은 이름표([학생_X]·[이름_X]·[학번_X]·[번호_X])는 같은 사람입니다. 학생은 이 글자로 묶으세요. 실제 값을 추측하거나 묻지 마세요.',
    `- 작성 지침은 ${join(W, '지침')} 에서 읽고 고칠 수 있습니다. 지침에는 학생 내용을 적지 마세요.`,
    '- 터미널 명령과 외부 전송 도구는 막혀 있습니다.',
  ].join('\n');
}
const summary = r => [
  `승인한 문서 ${r.done}개`,
  r.pending && `검수 필요 ${r.pending}개`,
  r.stale && `명단이 바뀌어 다시 검수 권함 ${r.stale}개`,
  r.skipped && `지원하지 않는 형식 ${r.skipped}개`,
  r.roster ? `명단 ${r.roster}명 사용${r.rosterStudents ? ` (학번까지 ${r.rosterStudents}명: 같은 학생은 [학생_X]·[학번_X]·[이름_X]·[번호_X]처럼 뒤 글자가 같다)` : ''}` :'명단 없음: 0_명단 폴더에 명렬표를 넣으면 문장 속 이름을 더 잘 찾아요',
  r.rosterBad && `읽지 못한 명단 파일 ${r.rosterBad}개`,
].filter(Boolean).join(' · ');
const listing = r => `승인된 마스킹본 목록:\n${r.ok.join('\n') || '(아직 없음)'}\n상태: ${summary(r)}`
  + (r.pending ? '\n검수 대기 문서가 있으면, 브라우저 작업판에서 확인하고 [AI에게 넘기기]를 누른 뒤 알려 달라고 사용자에게 말하세요.' : '');

// 작업판을 띄운다. 반환: 사용자에게만 보일 주소 안내
async function board(W, opts) {
  const { openReview } = await import('./open.mjs');
  try { return `\n작업판: ${await openReview(W, opts)}`; }
  catch (e) { return `\n${e.code === 'NO_PAGE' ? '작업판 파일이 없어요. 저장소에서 npm run build:hook 을 실행하세요.' : '작업판을 켜지 못했어요.'}`; }
}

// 개인정보 모드로 들어간다. 어느 모드에서든 된다(켠 뒤에는 끌 수 없다)
async function enterPrivate(arg, { cwd, session_id, priv, folder }) {
  const list = workspaces();
  if (!list.length) return block(`등록된 작업 폴더가 없어요. 터미널에서 node ${INSTALL.replace(/\\/g, '/')} <작업폴더> 를 실행해 만든 뒤 새 대화를 여세요.`);
  let W = null;
  if (arg) {
    const a = fold(arg.replace(/^["']|["']$/g, ''));
    W = list.find(w => fold(basename(w)) === a) || list.find(w => { const p = real(arg, cwd), r = real(w); return inside(p, r) && inside(r, p); });
  } else if (list.length === 1) W = list[0];
  if (!W) return block(arg ? `그런 작업 폴더가 없어요. 등록된 폴더: ${names(list)}. "개인정보 모드: 이름"으로 입력하세요.` : `작업 폴더가 여러 개예요: ${names(list)}. "개인정보 모드: 이름"처럼 입력하세요.`);
  if (priv && folder && fold(real(folder)) !== fold(real(W))) return block('이 대화는 이미 다른 작업 폴더로 개인정보 모드예요. 새 대화를 여세요.');
  if (priv) return reply({ systemMessage: `이미 개인정보 모드예요.${await board(W, { open: false })}` });
  patchSession(session_id, { mode: 'private', folder: W });
  const { sync } = await import('./sync.mjs');
  const r = await sync(W);
  patchSession(session_id, { seen: `${r.pending}/${r.stale}/${r.done}` });
  const link = await board(W, { open: true, always: true });
  context('UserPromptSubmit', `${guide(W)}\n${listing(r)}`, { systemMessage: `개인정보 모드 켬(${basename(W)}): ${summary(r)}${link}` });
}

async function onPrompt({ prompt = '', cwd, session_id }) {
  if (OLD.test(prompt)) return block('이제 이 명령은 필요 없어요. 개인정보를 다루려면 "개인정보 모드"라고 입력하세요. 작업 폴더에서 claude를 시작해도 저절로 켜져요.');
  const sess = readSession(session_id), mode = sess.mode;
  const priv = mode === 'private' || (!mode && sess.folder);
  const cmd = command(prompt);
  if (cmd?.priv) return enterPrivate(cmd.arg, { cwd, session_id, priv, folder: sess.folder });
  if (cmd?.normal) {
    if (priv) return block('개인정보 모드는 이 대화에서 끌 수 없어요. 새 대화를 여세요.');
    if (mode === 'ask') {
      patchSession(session_id, { mode: 'normal' });
      return context('UserPromptSubmit', '사용자가 이 대화에서 개인정보를 다루지 않겠다고 했습니다. 평소처럼 일하세요.', { systemMessage: '일반 모드로 시작합니다.' });
    }
    return;
  }
    // @로 붙인 파일은 도구를 거치지 않고 바로 들어가므로 여기서 막는다
  if (workspaces().length) {
    const secret = secretDirs();
    for (const m of prompt.matchAll(/@(?:"([^"]+)"|(\S+))/g)) {
      const p = real(m[1] || m[2], cwd);
      if (secret.some(s => inside(p, s) || inside(s, p))) return block('개인정보 원본·명단은 @로 붙일 수 없어요. 보내지 않았습니다.');
    }
  }
  if (mode === 'ask') return context('UserPromptSubmit', ASK_NOTE);
  if (!mode && !sess.folder) { const w = workspaceOf(cwd); if (w) setSessionFolder(session_id, w); } // 재개·/clear 대비(옛 대화)
  const W = sessionFolder(session_id);
  if (!W || mode === 'normal') return;
  const { sync, readRoster } = await import('./sync.mjs');
  const names = (await readRoster(W)).names.filter(n => prompt.includes(n)).length;
  const numbers = (prompt.match(/01[016789][-. ]?\d{3,4}[-. ]?\d{4}|\d{6}\s?-\s?[1-8]\d{6}/g) || []).length;
  if (names || numbers) return block(`보내지 않았어요. 입력한 글에 ${[names && `명단 이름 ${names}개`, numbers && `전화·주민번호 ${numbers}개`].filter(Boolean).join(', ')}가 있습니다. 빼고 다시 보내 주세요.`);
  const r = await sync(W);
  // 사용자에게는 할 일이 새로 생겼을 때만 짧게 알린다(브라우저는 다시 띄우지 않는다)
  const seen = `${r.pending}/${r.stale}/${r.done}`;
  const news = (r.pending || r.stale) && readSession(session_id).seen !== seen;
  if (readSession(session_id).seen !== seen) patchSession(session_id, { seen });
  let extra = {};
  if (r.pending || r.stale) {
    const { running } = await import('./open.mjs');
    const was = await running(W);
    const link = await board(W, { open: false });
    if (news || !was) extra = { systemMessage: `${[r.pending && `검수 필요 ${r.pending}개`, r.stale && `다시 검수 권함 ${r.stale}개`].filter(Boolean).join(' · ')}${link}` };
  }
  context('UserPromptSubmit', listing(r), extra);
}

async function main() {
  let raw = '';
  for await (const c of process.stdin) raw += c;
  const ev = JSON.parse(raw);
  if (ev.hook_event_name === 'PreToolUse') {
    const why = check(ev);
    if (why) reply({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } });
  } else if (ev.hook_event_name === 'UserPromptSubmit') {
    await onPrompt(ev);
  } else if (ev.hook_event_name === 'SessionStart') {
    const old = readSession(ev.session_id);
    let W = workspaceOf(ev.cwd || process.cwd());
    if (!W && old.mode && old.mode !== 'ask' && /^(resume|compact)$/.test(ev.source || '')) { // 이어 하는 대화는 고른 모드를 지킨다
      if (old.mode !== 'private' || !old.folder) return;
      W = old.folder;
    }
    if (!W) {
      if (process.env.PII_ASK === '0') return patchSession(ev.session_id, { mode: 'normal' });
      patchSession(ev.session_id, { mode: 'ask' });
      return context('SessionStart', ASK_NOTE, { systemMessage: ASK_Q });
    }
    patchSession(ev.session_id, { mode: 'private', folder: W }); // 막기를 먼저 켠 뒤 맞춘다
    const { sync } = await import('./sync.mjs');
    const r = await sync(W);
    patchSession(ev.session_id, { seen: `${r.pending}/${r.stale}/${r.done}` });
    const link = await board(W, { open: true, always: /^(startup|resume)$/.test(ev.source || '') }); // 새로 시작·이어 하기는 떠 있어도 창을 다시 연다(clear·compact는 그대로)
    context('SessionStart', `${guide(W)}\n${listing(r)}`, { systemMessage: `개인정보 보호 켬: ${summary(r)}${link}` });
  }
}
main().catch(e => {
  // 오류 글에 문서 내용이 섞일 수 있어 종류만 알린다
  process.stderr.write(`개인정보 훅 오류(${e.code || e.name}): 안전을 위해 막았습니다.`);
  process.exit(2);
});
