// 선생님용 화면 — 모든 처리는 이 브라우저 안에서만 한다 (네트워크 연결은 CSP로 막혀 있음)
// 화면은 객체 중심: 작업대(이번 작업의 문서 · 학생 명단 · 지난 작업) → 문서 화면 / 되돌리기 화면
import { openFolderServer, inspectFolder } from './folder.js';
import * as E from '../engine/index.js';
import * as H from './history.js';
import * as Tour from './tour.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const extOf = n => String(n).toLowerCase().split('.').pop();
const enc = s => new TextEncoder().encode(s);
// 웹 게시판(build --web)은 csv만 받는다. 파일 하나로 쓰는 판은 모든 형식
const ONLY = typeof __PII_ONLY__ !== 'undefined' ? __PII_ONLY__ : '';
// 명단을 미리 넣은 판(build --roster): 처음부터 그 명단으로 찾는다
const PRESET = typeof __PII_ROSTER__ !== 'undefined' ? __PII_ROSTER__ : null;
const PRESET_LABEL = typeof __PII_ROSTER_LABEL__ !== 'undefined' ? __PII_ROSTER_LABEL__ : '';
// Claude Code 훅의 검수 화면(build --hook): 문서를 검수 서버에서 받고, 내려받기 대신 [AI에게 넘기기]
const HOOK = typeof __PII_HOOK__ !== 'undefined' && __PII_HOOK__;
let BOARD = HOOK;           // 작업판 화면인가: 훅 빌드, 또는 웹판에서 작업 폴더를 연 뒤
let SEND = HOOK ? 'AI에게 넘기기' : '마스킹본 내려받기';
let folderServer = null;    // 웹판 폴더 모드에서 서버 대신 일하는 것
const FMT = { hwp: '한글', hwpx: '한글', xlsx: '엑셀', csv: 'csv', docx: '워드', odt: 'ODT', pdf: 'PDF', md: '글', txt: '글', json: '키' };
const TIERS = [
  ['id', '식별자', '이름·학번·연락처처럼 그 자체로 누구인지 알 수 있는 정보. 기본은 이름표로 바꿔요.'],
  ['quasi', '준식별자', '동네·학교 이름, 가족 이야기처럼 다른 정보와 합치면 누구인지 알 수 있는 정보. 기본은 일반적인 말로 바꿔요.'],
  ['sens', '민감정보', '건강·치료·가정사가 담긴 문장. 기본은 문장째 이름표로 가려요.'],
];
const ACTION_LABEL = { tag: '이름표로', generic: '일반 말로', keep: '그대로 두기' };

const S = {
  roster: PRESET ? [...PRESET] : [], rosterEditing: false,
  students: [],               // 학번을 아는 명렬 [{ id, name }]: 같은 학생을 모든 문서에서 한 코드로
  tags: new Map(),            // 이번 작업의 이름표 장부 (모든 문서가 같이 씀)
  decisions: new Map(),       // 결정 장부: 한 번 정한 '그대로 두기·가리기'와 열 건너뛰기를 다른 문서에도 (작업판은 작업 폴더에 저장)
  open: new Set(),            // 펼쳐 둔 묶음(미리 확인됨·열 목록)
  docs: [], seq: 0, cur: null,
  board: null, gen: 0, rk: '', offline: false, // 작업판(훅): 서버 상태, 바뀐 횟수, 명단 열쇠
  keySaved: null,             // 이번 작업의 복원키를 만들었으면 { id, name, locked, n }
  newWorkArmed: false, forgetArmed: null,
  restore: null,
};

// ── 공통
function busy(on, text = '처리 중…') { $('busy').hidden = !on; $('busy-text').textContent = text; }
const tick = () => new Promise(r => setTimeout(r, 30));
function download(bytes, name, type = 'application/octet-stream') {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = document.createElement('a'); a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
let toastTimer;
function toast(text, action, fn) {
  const t = $('toast');
  t.innerHTML = `<span>${esc(text)}</span>${action ? `<button class="link" id="toast-act">${esc(action)}</button>` : ''}`;
  t.hidden = false;
  if (action) $('toast-act').onclick = () => { t.hidden = true; fn(); };
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), action ? 7000 : 3500);
}
function show(view) {
  for (const v of ['home', 'doc', 'restore']) $('view-' + v).hidden = v !== view;
  $('bar').hidden = view !== 'doc';
  window.scrollTo(0, 0);
  if (view !== 'doc' || cur()) renderSteps();
  if (view === 'doc' && !BOARD) setTimeout(() => Tour.auto('doc'), 500);
}
const pad = n => String(n).padStart(2, '0');
const dateLabel = d => `${d.getMonth() + 1}월 ${d.getDate()}일 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
const stamp = d => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
const fmtName = ext => FMT[ext] || ext;
function counts(job) { const c = { id: 0, quasi: 0, sens: 0 }; for (const it of E.itemList(job)) c[it.tier]++; return c; }
function whereLabel(w) {
  if (/section\d*\.xml/.test(w)) return '본문·머리말·메모 등';
  if (/PrvText/.test(w)) return '한글 미리보기 글';
  if (/content\.hpf|docProps/.test(w)) return '문서 정보';
  if (/sharedStrings|worksheets/.test(w)) return '엑셀 칸·인쇄 머리말';
  return w;
}

// ── 문서 객체의 상태
function status(d) {
  if (d.error) return ['읽지 못함', 'bad'];
  if (BOARD && d.sent) return ['AI에 넘김', 'ok'];
  const st = E.reviewState(d.job);
  if (!st.done) return ['검수 중', 'doing'];
  if (!d.result) return ['검문 전', 'doing'];
  if (!d.result.gate.ok) return ['검문 막힘', 'bad'];
  if (d.downloaded) return [BOARD ? 'AI에 넘김' : '내려받음', 'ok'];
  return ['검문 통과', 'ok'];
}
const ready = d => !!d.result?.gate.ok;
const cur = () => S.docs.find(d => d.id === S.cur);
// 항목을 바꾸면 이전 결과는 버린다 (다시 바꾸고 검문해야 함)
function invalidate(d) {
  if (!d.result) return false;
  d.result = null; d.confirmed = false; d.downloaded = false; d.read.masked = 0; d.mode = 'orig';
  S.keySaved = null;
  return true;
}

// ── 진행 단계 5개: 작업대에서는 작업 전체(문서 몇 개가 어디까지), 문서 화면에서는 그 문서 기준
const BOARD_STEPS = ['넣기', '검수', 'AI 작업', '완성'];
const stepNames = () => BOARD ? ['문서 읽기', '검수', '검문·확인', 'AI에게 넘기기'] : ['문서 넣기', '검수', '검문·확인', '내려받기', '복원키'];
function renderSteps() {
  const onRestore = !$('view-restore').hidden;
  $('steps').hidden = onRestore;
  if (onRestore) return;
  const d = !$('view-doc').hidden ? cur() : null;
  let st;
  if (d) {
    const r = E.reviewState(d.job);
    st = [
      { done: true },
      { done: r.done, sub: `${r.reviewed}/${r.total}` },
      { done: ready(d) && d.confirmed, sub: d.result ? (d.result.gate.ok ? '통과' : '막힘') : '' },
      { done: d.downloaded },
      { done: !!S.keySaved },
    ];
  } else {
    const live = S.docs.filter(x => !x.error), n = live.length;
    const c = f => live.filter(f).length;
    const reviewed = c(x => E.reviewState(x.job).done), passed = c(ready), got = c(x => x.downloaded);
    st = [
      { done: n > 0, sub: n ? `${n}개` : '' },
      { done: n > 0 && reviewed === n, sub: n ? `${reviewed}/${n}` : '' },
      { done: n > 0 && passed === n, sub: n ? `${passed}/${n}` : '' },
      { done: n > 0 && got === n, sub: n ? `${got}/${n}` : '' },
      { done: !!S.keySaved },
    ];
  }
  let names = stepNames();
  if (BOARD && !d) { // 작업판: 넣기 → 검수 → AI 작업 → 완성
    const b = S.board || { docs: [], results: [], finals: [] }, ds = b.docs.filter(x => x.status !== 'skipped'), sent = ds.filter(x => x.status === 'ok').length;
    names = BOARD_STEPS;
    st = [{ done: ds.length > 0, sub: `${ds.length}개` }, { done: ds.length > 0 && sent === ds.length, sub: `${sent}/${ds.length}` }, { done: b.results.length > 0, sub: `결과 ${b.results.length}개` }, { done: b.finals.length > 0, sub: `${b.finals.length}개` }];
  }
  st = st.slice(0, names.length);
  const now = st.findIndex(x => !x.done);
  $('steps-in').innerHTML = st.map((x, i) => `${i ? '<span class="step-sep">›</span>' : ''}<span class="step${x.done ? ' done' : i === now ? ' now' : ''}"${i === now ? ' aria-current="step"' : ''}><i>${x.done ? '✓' : i + 1}</i>${names[i]}${x.sub ? ` <span class="num">${x.sub}</span>` : ''}</span>`).join('');
}

// ════════════ 작업대
function renderHome() {
  if (BOARD) { renderBoard(); refresh(); return; }
  const docs = S.docs;
  $('doc-list').innerHTML = docs.map(docCard).join('');
  $('drop').classList.toggle('compact', docs.length > 0);
  $('drop-title').textContent = docs.length ? '+ 문서 더하기 (끌어다 놓거나 눌러서 고르기)' : '마스킹할 문서를 끌어다 놓거나 눌러서 고르세요';
  const nReady = docs.filter(ready).length, live = docs.filter(d => !d.error).length;
  $('work-sum').innerHTML = docs.length ? `문서 ${docs.length}개 · 검문 통과 ${nReady}개${live && nReady === live && !S.keySaved ? ' · <button class="link" id="go-key">복원키 만들기 ↓</button>' : ''}` : '문서를 여러 개 한꺼번에 넣으면 같은 학생은 모든 문서에서 같은 이름표가 돼요';
  if ($('go-key')) $('go-key').onclick = () => { $('work-key').scrollIntoView({ block: 'center' }); $('pw1')?.focus(); };
  $('btn-new-work').hidden = !docs.length;
  $('btn-new-work').textContent = S.newWorkArmed ? '복원키 없이 비울까요? 한 번 더 누르세요' : '새 작업';
  renderWorkKey(); renderHistory();
  renderRoster(); renderSteps(); renderFolderEntry();
}
function docCard(d) {
  const [label, cls] = status(d);
  let meta = d.error;
  if (!d.error) {
    const st = E.reviewState(d.job), c = counts(d.job);
    meta = `${fmtName(d.ext)} · 항목 ${st.total}개 (식별자 ${c.id} · 준식별자 ${c.quasi} · 민감 ${c.sens}) · 확인 ${st.reviewed}/${st.total}`;
    if (ready(d)) meta += ` · 마스킹본 ${d.result.name}`;
  }
  const acts = (d.error ? '' : `<button class="ghost small" data-open="${d.id}">열기</button>`)
    + (d.confirmed && ready(d) ? `<button class="primary small" data-dl="${d.id}">${SEND}</button>` : '')
    + `<button class="link danger" data-remove="${d.id}">빼기</button>`;
  return `<div class="card obj doc-card" data-doc="${d.id}"><div class="obj-main"><b class="obj-title">${esc(d.label || d.name)}</b><span class="obj-meta">${esc(meta)}</span></div><span class="status ${cls}">${label}</span><div class="obj-act">${acts}</div></div>`;
}
async function addFiles(files) {
  const list = [...files].filter(Boolean);
  if (!list.length) return;
  S.newWorkArmed = false;
  for (const [i, f] of list.entries()) {
    busy(true, `문서를 읽고 개인정보를 찾는 중… (${i + 1}/${list.length}) ${f.name}`); await tick();
    const d = { id: 'd' + (++S.seq), name: f.name, ext: extOf(f.name), bytes: null, job: null, result: null, mode: 'orig', read: { orig: 0, masked: 0 }, confirmed: false, downloaded: false, error: '' };
    try {
      if (ONLY && d.ext !== ONLY) throw new Error(`이 페이지는 ${ONLY} 파일만 받아요. 엑셀(xlsx)은 엑셀에서 [다른 이름으로 저장 → CSV UTF-8]로 바꿔 넣어 주세요.`);
      d.bytes = new Uint8Array(await f.arrayBuffer());
      d.job = await E.analyze(d.bytes, f.name, { roster: S.roster, students: S.students, tags: S.tags, decisions: S.decisions });
    } catch (e) { d.error = e.message; console.warn(e); }
    S.docs.push(d);
  }
  S.keySaved = null;
  busy(false); renderHome();
}
$('file').onchange = e => { addFiles(e.target.files); e.target.value = ''; };
const drop = $('drop');
drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
drop.ondragleave = () => drop.classList.remove('over');
drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); addFiles(e.dataTransfer.files); };
$('doc-list').addEventListener('click', e => {
  const t = e.target;
  if (t.dataset.open) openDoc(t.dataset.open);
  if (t.dataset.dl) {
    const d = S.docs.find(x => x.id === t.dataset.dl);
    download(d.result.bytes, d.result.name); d.downloaded = true; renderHome();
  }
  if (t.dataset.remove) { S.docs = S.docs.filter(x => x.id !== t.dataset.remove); renderHome(); }
});
$('btn-new-work').onclick = () => {
  const unsaved = S.docs.some(d => !d.error) && !S.keySaved;
  if (unsaved && !S.newWorkArmed) { S.newWorkArmed = true; renderHome(); return; }
  S.docs = []; S.tags = new Map(); S.keySaved = null; S.newWorkArmed = false;
  renderHome();
};

// 이번 작업의 복원키
function workEntries() { const e = {}; for (const d of S.docs) if (ready(d)) Object.assign(e, d.result.entries); return e; }
const ASK = {
  xlsx: '첨부한 엑셀 파일에서 [학생_K3Q]처럼 대괄호로 된 이름표는 개인정보를 가린 표시예요. 뒤 글자가 같은 이름표([학생_K3Q]·[이름_K3Q]·[학번_K3Q]·[번호_K3Q])는 같은 사람이에요(학생은 성까지 붙은 이름, 이름은 성 없이 부른 이름). 이름표는 바꾸거나 풀이하지 말고 글자 그대로 써 주세요. 결과는 이 파일의 시트·열 순서를 그대로 두고 채워서, 같은 엑셀(.xlsx) 파일로 돌려주세요. 파일로 만들 수 없으면 표는 | 칸 | 모양의 표로 답해 주세요.',
  hwpx: '첨부한 한글 파일에서 [학생_K3Q]처럼 대괄호로 된 이름표는 개인정보를 가린 표시예요. 뒤 글자가 같은 이름표([학생_K3Q]·[이름_K3Q]·[학번_K3Q]·[번호_K3Q])는 같은 사람이에요(학생은 성까지 붙은 이름, 이름은 성 없이 부른 이름). 이름표는 바꾸거나 풀이하지 말고 글자 그대로 써 주세요. 결과는 이 파일의 서식에 채워서 같은 한글(.hwpx) 파일로 돌려주세요. 파일로 만들 수 없으면 글로 답하고, 표는 | 칸 | 모양의 표로 써 주세요.',
  odt: '첨부한 ODT 문서에서 [학생_K3Q]처럼 대괄호로 된 이름표는 개인정보를 가린 표시예요. 뒤 글자가 같은 이름표([학생_K3Q]·[이름_K3Q]·[학번_K3Q]·[번호_K3Q])는 같은 사람이에요(학생은 성까지 붙은 이름, 이름은 성 없이 부른 이름). 이름표는 바꾸거나 풀이하지 말고 글자 그대로 써 주세요. 결과는 이 파일의 서식에 채워서 같은 ODT(.odt) 파일로 돌려주세요. 파일로 만들 수 없으면 글로 답하고, 표는 | 칸 | 모양의 표로 써 주세요.',
  csv: '첨부한 csv 파일에서 [학생_K3Q]처럼 대괄호로 된 이름표는 개인정보를 가린 표시예요. 뒤 글자가 같은 이름표([학생_K3Q]·[이름_K3Q]·[학번_K3Q]·[번호_K3Q])는 같은 사람이에요(학생은 성까지 붙은 이름, 이름은 성 없이 부른 이름). 이름표는 바꾸거나 풀이하지 말고 글자 그대로 써 주세요. 결과는 같은 열 순서의 csv 파일로 돌려주세요. 파일로 만들 수 없으면 표는 | 칸 | 모양의 표로 답해 주세요.',
  text: '첨부한 글에서 [학생_K3Q]처럼 대괄호로 된 이름표는 개인정보를 가린 표시예요. 뒤 글자가 같은 이름표([학생_K3Q]·[이름_K3Q]·[학번_K3Q]·[번호_K3Q])는 같은 사람이에요(학생은 성까지 붙은 이름, 이름은 성 없이 부른 이름). 이름표는 바꾸거나 풀이하지 말고 글자 그대로 써 주세요. 표가 필요하면 | 칸 | 모양의 표로 써 주세요.',
  mixed: '첨부한 파일들에서 [학생_K3Q]처럼 대괄호로 된 이름표는 개인정보를 가린 표시예요. 뒤 글자가 같은 이름표([학생_K3Q]·[이름_K3Q]·[학번_K3Q]·[번호_K3Q])는 같은 사람이에요(학생은 성까지 붙은 이름, 이름은 성 없이 부른 이름). 이름표는 바꾸거나 풀이하지 말고 글자 그대로 써 주세요. 결과는 받은 파일과 같은 형식의 파일로 돌려주세요. 파일로 만들 수 없으면 표는 | 칸 | 모양의 표로 답해 주세요.',
};
function askText() {
  const exts = new Set(S.docs.filter(ready).map(d => extOf(d.result.name)).map(x => (x === 'md' || x === 'txt' ? 'text' : x)));
  return exts.size === 1 ? ASK[[...exts][0]] || ASK.text : ASK.mixed;
}
function renderWorkKey() {
  const el = $('work-key');
  const docs = S.docs.filter(d => !d.error);
  if (!docs.length) { el.innerHTML = ''; return; }
  const nReady = docs.filter(ready).length, all = nReady === docs.length;
  const n = Object.keys(workEntries()).length;
  if (S.keySaved) {
    el.innerHTML = `<div class="card obj key-card" style="margin-top:12px"><div class="obj-main"><b class="obj-title">${esc(S.keySaved.name)}</b><span class="obj-meta">이름표 ${S.keySaved.n}개 · 내려받았고 지난 작업에도 잠긴 채로 남겼어요</span></div><span class="status ok">잠김</span><div class="obj-act"><button class="ghost small" id="btn-key-again">다시 내려받기</button></div></div>
      <div class="ask"><p><b>AI에 보낼 때</b> — 마스킹본을 올리고 아래 부탁 문장을 함께 붙여 넣으세요. AI 서비스의 '대화 내용으로 학습' 설정은 꺼 두면 더 안전해요.</p><p id="ask-text">${esc(askText())}</p><button class="ghost small" id="btn-copy">부탁 문장 복사</button></div>`;
    $('btn-key-again').onclick = () => download(enc(S.keySaved.locked), S.keySaved.name, 'application/json');
    $('btn-copy').onclick = copyAsk;
    return;
  }
  el.innerHTML = `<div class="card obj key-card" style="margin-top:12px"><div class="obj-main"><b class="obj-title">이번 작업의 복원키</b><span class="obj-meta">${all ? `문서 ${docs.length}개 · 이름표 ${n}개 — 비밀번호로 잠가 이 컴퓨터에만 둬요` : `문서 ${docs.length}개 중 ${nReady}개가 검문을 통과했어요. 모두 통과하면 만들 수 있어요`}</span></div><span class="status ${all ? 'ok' : ''}">${all ? '만들 수 있음' : '기다리는 중'}</span><div class="obj-act"><button class="primary small" id="btn-key" disabled>잠그고 내려받기</button></div>
    ${all ? `<div class="obj-body"><div class="pwrow"><input type="password" id="pw1" placeholder="비밀번호 (4글자 이상)" autocomplete="new-password"><input type="password" id="pw2" placeholder="한 번 더" autocomplete="new-password"></div><p class="hint">AI에 올리지 마세요. 비밀번호를 잊으면 되돌릴 수 없어요.</p><p class="msg" id="msg-key"></p></div>` : ''}</div>`;
  if (!all) return;
  const chk = () => { const a = $('pw1').value, b = $('pw2').value; $('btn-key').disabled = !(a.length >= 4 && a === b); $('msg-key').textContent = a && b && a !== b ? '두 비밀번호가 달라요.' : ''; };
  $('pw1').oninput = chk; $('pw2').oninput = chk;
  $('btn-key').onclick = saveKey;
}
async function saveKey() {
  busy(true, '복원키를 잠그는 중…'); await tick();
  try {
    const docs = S.docs.filter(ready), entries = workEntries();
    const meta = { docs: docs.map(d => ({ name: d.result.name, ext: extOf(d.result.name) })) };
    const locked = await E.lockKey(entries, $('pw1').value, meta);
    const now = new Date();
    const id = 'w' + now.getTime().toString(36) + Math.random().toString(36).slice(2, 6);
    const name = `작업_${stamp(now)}.복원키.json`;
    download(enc(locked), name, 'application/json');
    if (H.available()) H.add({ id, created: now.toISOString(), docs: meta.docs.map((x, i) => ({ ...x, counts: counts(docs[i].job) })), tagCount: Object.keys(entries).length, key: locked, keyName: name });
    S.keySaved = { id, name, locked, n: Object.keys(entries).length };
    renderHome();
  } catch (e) { $('msg-key').textContent = e.message; }
  busy(false);
}
async function copyAsk() {
  const t = $('ask-text').textContent;
  try { await navigator.clipboard.writeText(t); }
  catch { const r = document.createRange(); r.selectNodeContents($('ask-text')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); document.execCommand('copy'); s.removeAllRanges(); }
  toast('부탁 문장을 복사했어요.');
}

// 학생 명단
function renderRoster() {
  const el = $('roster-card');
  if (S.rosterEditing) {
    el.innerHTML = `<div class="card obj"><div class="obj-main"><b class="obj-title">학생 명단 고치기</b><span class="obj-meta">한 줄에 한 명 · 저장하지 않고 이 화면 안에서만 써요</span></div><span></span><div class="obj-act"><button class="link" id="roster-cancel">취소</button><button class="primary small" id="roster-save">적용</button></div>
      <div class="obj-body roster-edit">${ROSTER_FILE}<textarea id="roster-text" rows="7" placeholder="홍길동&#10;김철수">${esc((S.rosterDraft ?? S.roster).join('\n'))}</textarea><p class="hint" id="roster-msg">${esc(S.rosterMsg || '')}</p></div></div>`;
    $('roster-cancel').onclick = () => { S.rosterEditing = false; S.rosterDraft = null; S.rosterMsg = ''; renderRoster(); };
    bindRosterFile();
    $('roster-save').onclick = applyRoster;
    $('roster-text').focus();
    return;
  }
  const n = S.roster.length;
  el.innerHTML = `<div class="card obj"><div class="obj-main"><b class="obj-title">${n ? `학생 명단 ${n}명` : '학생 명단 없음'}</b><span class="obj-meta">${n ? (PRESET && n === PRESET.length ? `${esc(PRESET_LABEL)} · 고치거나 더할 수 있어요` : '이 화면 안에서만 써요') : '넣지 않아도 돼요'}</span></div><span></span><div class="obj-act"><button class="ghost small" id="roster-edit">${n ? '고치기' : '넣기'}</button></div>
    <div class="obj-body">${ROSTER_FILE}</div></div>`;
  $('roster-edit').onclick = () => { S.rosterEditing = true; renderRoster(); };
  bindRosterFile();
}
// 명렬표 파일: 이름 열을 찾아 고치기 칸에 넣는다(바로 쓰지 않고, 선생님이 보고 [적용])
const ROSTER_FILE = '<label class="link roster-file">명렬표 파일로 넣기 (xlsx·csv)<input type="file" id="roster-file" accept=".xlsx,.csv,.txt,.xls" hidden></label>';
function bindRosterFile() {
  $('roster-file').onchange = async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    const before = S.rosterEditing ? E.parseRoster($('roster-text').value) : S.roster;
    try {
      const r = await E.rosterFromFile(new Uint8Array(await f.arrayBuffer()), f.name);
      if (!r.names.length) throw new Error('이름 열(이름·성명)을 찾지 못했어요. 이름을 복사해서 붙여 넣어 주세요.');
      const merged = [...new Set([...before, ...r.names])];
      S.rosterDraft = merged;
      const ids = new Map([...S.students, ...r.students].map(s => [s.id, s]));
      S.studentsDraft = [...ids.values()];
      S.rosterMsg = `${f.name}에서 ${r.names.length}명을 찾았어요(${r.how}${r.students.length ? `, 학번까지 ${r.students.length}명` : ''}). 이름을 확인하고 [적용]을 눌러 주세요.${merged.length > r.names.length ? ` 원래 있던 명단과 합쳐 ${merged.length}명이에요.` : ''}`;
    } catch (err) { S.rosterDraft = before; S.rosterMsg = err.message; }
    S.rosterEditing = true; renderRoster();
  };
}
async function applyRoster() {
  S.roster = E.parseRoster($('roster-text').value);
  if (S.studentsDraft) S.students = S.studentsDraft.filter(s => S.roster.includes(s.name)); // 이름을 지운 학생은 뺀다
  S.rosterEditing = false; S.rosterDraft = null; S.studentsDraft = null; S.rosterMsg = '';
  const docs = S.docs.filter(d => !d.error);
  if (docs.length) {
    busy(true, '바뀐 명단으로 문서를 다시 찾는 중…'); await tick();
    for (const d of docs) {
      const job = await E.analyze(d.bytes, d.name, { roster: S.roster, students: S.students, tags: S.tags, decisions: S.decisions });
      E.carryDecisions(d.job, job);
      d.job = job; invalidate(d);
    }
    busy(false);
    toast(`명단 ${S.roster.length}명으로 문서 ${docs.length}개를 다시 찾았어요. 이미 정한 것은 그대로예요.`);
  }
  renderHome();
}

// 지난 작업 (이 컴퓨터에만)
function renderHistory() {
  if (!H.available()) {
    $('history-list').innerHTML = '';
    $('history-note').textContent = '이 브라우저에서는 작업 기록을 남길 수 없어요. 복원키 파일을 꼭 보관하세요.';
    return;
  }
  const recs = H.list();
  $('history-list').innerHTML = recs.map(historyCard).join('');
  $('history-note').textContent = recs.length ? '작업 기록은 이 컴퓨터에만 있어요(원본·명단·실제 이름은 남기지 않아요). 컴퓨터를 바꾸거나 브라우저 기록을 지우기 전에 백업 파일로 저장하세요.' : '복원키를 만들면 여기에 잠긴 채로 남아요.';
}
function historyCard(r) {
  const more = r.docs.length > 3 ? `<li>외 ${r.docs.length - 3}개</li>` : '';
  return `<div class="card obj key-card"><div class="obj-main"><b class="obj-title">${dateLabel(new Date(r.created))} 작업</b><span class="obj-meta">문서 ${r.docs.length}개 · 이름표 ${r.tagCount}개</span><ul class="docnames">${r.docs.slice(0, 3).map(x => `<li>${esc(x.name)}</li>`).join('')}${more}</ul></div><span></span><div class="obj-act"><button class="ghost small" data-restore="${r.id}">되돌리기</button><button class="link danger" data-forget="${r.id}">${S.forgetArmed === r.id ? '정말 지우기' : '지우기'}</button></div></div>`;
}
$('history-list').addEventListener('click', e => {
  const t = e.target;
  if (t.dataset.restore) openRestore({ rec: H.get(t.dataset.restore) });
  if (t.dataset.forget) {
    if (S.forgetArmed !== t.dataset.forget) { S.forgetArmed = t.dataset.forget; renderHistory(); return; }
    H.remove(t.dataset.forget); S.forgetArmed = null; renderHistory(); toast('작업 기록을 지웠어요.');
  }
});
async function openKeyFile(f) { if (f) openRestore({ keyText: await f.text(), keyName: f.name }); }
$('key-file').onchange = e => { openKeyFile(e.target.files[0]); e.target.value = ''; };
const kd = $('key-drop');
kd.ondragover = e => { e.preventDefault(); kd.classList.add('over'); };
kd.ondragleave = () => kd.classList.remove('over');
kd.ondrop = e => { e.preventDefault(); kd.classList.remove('over'); openKeyFile(e.dataTransfer.files[0]); };
$('btn-backup').onclick = () => {
  if (!H.list().length) return toast('아직 남은 작업 기록이 없어요.');
  download(enc(H.exportText()), `개인정보마스킹_작업기록_${stamp(new Date())}.json`, 'application/json');
  toast('백업 파일을 저장했어요. 잠긴 복원키가 들어 있으니 AI에 올리지 마세요.');
};
$('backup-file').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try { const n = H.importText(await f.text()); renderHistory(); toast(`작업 기록 ${n}개를 불러왔어요.`); }
  catch (err) { toast(err.message); }
};

// ════════════ 문서 화면
function openDoc(id) {
  S.cur = id;
  const d = cur();
  d.mode = d.result ? 'masked' : 'orig';
  show('doc');
  renderDocView();
}
function renderTitle() {
  const d = cur(), [label, cls] = status(d);
  $('doc-title').innerHTML = `<b>${esc(d.label || d.name)}</b><span class="status ${cls}">${label}</span>`;
  renderSteps();
  $('mode-orig').setAttribute('aria-pressed', d.mode === 'orig');
  $('mode-masked').setAttribute('aria-pressed', d.mode === 'masked');
  $('mode-masked').disabled = !d.result;
  $('mode-masked').title = d.result ? '' : '모두 확인하고 바꾸면 볼 수 있어요';
}
function renderDocView() {
  const d = cur();
  renderTitle();
  const docNotes = d.job.doc.notes || [];
  const notes = d.mode === 'orig' ? docNotes : (d.result?.warnings || []).filter(w => !docNotes.includes(w));
  $('doc-notes').innerHTML = notes.map(n => `<p>${esc(n)}</p>`).join('');
  $('legend').innerHTML = d.mode === 'orig'
    ? '<span class="m id">식별자</span><span class="m quasi">준식별자</span><span class="m sens">민감정보</span><span class="lg-hint">빠진 곳은 글을 마우스로 끌어 골라 더하세요</span>'
    : '<span class="m id">바뀐 곳(식별자)</span><span class="m quasi">바뀐 곳(준식별자)</span><span class="m sens">바뀐 곳(민감정보)</span><span class="lg-hint">AI에 넘어갈 내용이에요 · 남은 개인정보는 글을 마우스로 끌어 골라 더하세요</span>';
  renderDocBody(true);
  renderItems();
  renderBar();
  requestAnimationFrame(fit);
}
$('mode-orig').onclick = () => { const d = cur(); if (d.mode !== 'orig') { d.mode = 'orig'; renderDocView(); } };
$('mode-masked').onclick = () => { const d = cur(); if (d.result && d.mode !== 'masked') { d.mode = 'masked'; renderDocView(); } };
$('back-doc').onclick = () => { S.cur = null; show('home'); renderHome(); };
$('home-link').onclick = () => { S.cur = null; S.restore = null; show('home'); renderHome(); };

// 문서 본문 그리기 (원래: 찾은 곳 / 바뀐 뒤: 바뀐 곳)
function segHtml(text, spans) {
  if (!spans?.length) return esc(text);
  const sorted = [...spans].sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  let out = '', at = 0;
  for (const s of sorted) {
    if (s.start < at) continue;
    out += esc(text.slice(at, s.start));
    out += `<span class="m ${s.tier}" data-item="${s.itemId}">${esc(text.slice(s.start, s.end))}</span>`;
    at = s.end;
  }
  return out + esc(text.slice(at));
}
function drawDoc(el, view, textOf, spansOf) {
  const seg = id => `<span data-seg="${id}">${segHtml(textOf(id), spansOf(id))}</span>`;
  const html = [];
  for (const b of view) {
    if (b.type === 'h') html.push(`<p class="h">${seg(b.seg)}</p>`);
    else if (b.type === 'p') html.push(`<p${b.note ? ' class="note"' : ''}>${b.note ? esc(b.note) + ': ' : ''}${seg(b.seg)}</p>`);
    // 칸이 많은 표(csv)도 한 글자씩 꺾이지 않게: 긴 글 칸은 넓게, 표는 옆으로 넘겨 본다
    else if (b.type === 'table') html.push(`<table>${b.rows.map(r => `<tr>${r.map(c => (c ? `<td${textOf(c).length > 24 ? ' class="long"' : ''}>${seg(c)}</td>` : '<td></td>')).join('')}</tr>`).join('')}</table>`);
    else if (b.type === 'sheet') {
      html.push(`<p class="sheet-title">시트: ${seg(b.title)}${b.hidden ? '<span class="tag-hidden">숨긴 시트</span>' : ''}</p>`);
      html.push(`<table><tr><th></th>${b.cols.map(c => `<th>${c}</th>`).join('')}</tr>${b.rows.map(r => `<tr${r.hidden ? ' class="hidden-row"' : ''}><th>${r.label}${r.hidden ? ' 숨김' : ''}</th>${r.cells.map(c => (c ? `<td>${seg(c)}</td>` : '<td></td>')).join('')}</tr>`).join('')}</table>`);
      // 엑셀 머리말 서식 기호(&C, &"글꼴", &12 등)는 화면에서만 감춘다
      for (const h of b.hf || []) html.push(`<p class="comments">${esc(h.label)}: ${seg(h.seg).replace(/&amp;[LCR]/g, ' ').replace(/&amp;(?:&quot;.*?&quot;|\d+|[A-Za-z])/g, '')}</p>`);
      if (b.comments?.length) html.push(`<p class="comments">메모(내보낼 때 지움): ${b.comments.map(esc).join(' / ')}</p>`);
    }
  }
  el.innerHTML = html.join('') || '<p class="note">읽을 수 있는 글이 없어요.</p>';
}
function renderDocBody(resetScroll) {
  const d = cur(), el = $('doc'), keep = el.scrollTop;
  const segs = d.job.doc.segments;
  if (d.mode === 'orig') {
    const sp = new Map();
    for (const it of E.itemList(d.job)) for (const o of it.occ) {
      if (!sp.has(o.seg)) sp.set(o.seg, []);
      sp.get(o.seg).push({ start: o.start, end: o.end, tier: it.tier, itemId: it.id });
    }
    const texts = new Map(segs.map(s => [s.id, s.text]));
    drawDoc(el, d.job.doc.view, id => texts.get(id), id => sp.get(id));
  } else {
    const r = d.result;
    const tierOf = new Map(E.itemList(d.job).map(i => [i.id, i.tier]));
    const texts = new Map(segs.map(s => [s.id, r.preview.get(s.id)?.text ?? s.text]));
    drawDoc(el, d.job.doc.view, id => texts.get(id), id => (r.preview.get(id)?.placed || []).map(p => ({ ...p, tier: tierOf.get(p.itemId) })));
  }
  el.scrollTop = resetScroll ? 0 : keep;
  $('addbar').hidden = true;
  updateRead();
}

// 항목 카드 목록
function itemCard(d, it) {
  const opts = ['tag', ...(it.tier !== 'id' ? ['generic'] : []), 'keep'];
  // 동명이인은 누구인지 고르기 전에 이름표를 정하지 않는다(정하면 그 글자가 장부에 남는다)
  const to = it.action === 'keep' ? '그대로 둠' : it.ambiguous ? '누구인지 고르면 이름표가 정해져요' : `바뀔 말 <b>${esc(E.replacementPreview(d.job, it))}</b>`;
  const shown = it.value.length > 80 ? it.value.slice(0, 80) + '…' : it.value;
  // 명렬 학생: 누구인지 보여 주고, 동명이인·명렬에 없는 이름이면 고르게 한다
  const who = it.sid ? ` · ${esc(E.studentLabel(d.job, it.sid))}`
    : it.ambiguous ? ` · <b class="gate-bad">동명이인(${esc(it.where)}) — 누구인지 골라 주세요</b>`
    : it.offRoster ? ' · 명렬에 없는 이름' : '';
  const pick = it.ambiguous || (it.offRoster && it.choices?.length)
    ? `<label class="sug">누구인가요 <select data-who="${it.id}">${it.ambiguous ? '<option value="" selected disabled>고르기…</option>' : '<option value="" selected>명렬에 없는 사람(따로 이름표)</option>'}${it.choices.map(s => `<option value="${esc(s)}">${esc(E.studentLabel(d.job, s))}</option>`).join('')}${it.ambiguous ? '<option value="-">명렬에 없는 다른 사람(따로 이름표)</option>' : ''}</select></label>` : '';
  return `<div class="card obj item-card${it.reviewed && !it.ambiguous ? ' done' : ''}" data-id="${it.id}">
    <input type="checkbox" data-review="${it.id}" ${it.reviewed && !it.ambiguous ? 'checked' : ''}${it.ambiguous ? ' disabled' : ''} aria-label="확인">
    <div class="obj-main"><span class="obj-title"><span class="m ${it.tier} val" data-jump="${it.id}" title="${esc(it.value)}">${esc(shown)}</span></span><span class="obj-meta">${esc(it.category)}${it.pair ? ` (${esc(it.pair)})` : ''}${who} · ${it.occ.length ? it.occ.length + '곳' : '화면에 안 보이는 곳'} · <span class="to" data-to="${it.id}">${to}</span>${it.auto && it.reviewed ? ` · <span class="auto">✓ ${esc(it.auto)}</span>` : ''}</span></div>
    <div class="obj-act"><select data-action="${it.id}" aria-label="처리 방법" title="찾은 방법: ${esc(it.source)}">${opts.map(v => `<option value="${v}"${it.action === v ? ' selected' : ''}>${ACTION_LABEL[v]}</option>`).join('')}</select></div>
    ${pick}
    ${it.action === 'generic' ? `<label class="sug">바꿀 말 <input type="text" data-suggest="${it.id}" value="${esc(it.suggest)}"></label>` : ''}
  </div>`;
}
function problemCard(p, i) {
  return `<div class="card obj item-card problem" data-problem="${i}">
    <div class="obj-main"><span class="obj-title">${esc(p.value)}</span><span class="obj-meta">${esc(whereLabel(p.where))} · ${esc(p.reason)}</span><button class="link" data-keepfix="${i}">개인정보가 아니면 그대로 두기</button></div>
    <div class="obj-act"><button class="primary small" data-fix="${i}">이것도 바꾸기</button></div></div>`;
}
function renderItems() {
  const d = cur(), list = E.itemList(d.job), c = counts(d.job);
  const gate = d.result ? (d.result.gate.ok ? ' · <span class="gate-ok">마지막 검문 통과</span>' : ` · <span class="gate-bad">검문 문제 ${d.result.gate.problems.length}곳</span>`) : '';
  const ss = E.studentSummary(d.job);
  const studs = ss ? `<div class="sumrow num">명렬 학생 ${ss.linked}명과 연결${ss.ambiguous ? ` · <span class="gate-bad">동명이인 고르기 ${ss.ambiguous}곳</span>` : ''}${ss.offRoster ? ` · 명렬에 없는 이름 ${ss.offRoster}개` : ''}</div>` : '';
  const clash = d.job.clash?.length ? `<p class="hint gate-bad">명렬 학생 ${d.job.clash.length}명이 역사 인물과 이름이 같아 그 이름은 모두 가려요. 인물을 말한 곳이면 AI 결과를 되돌린 뒤 확인해 주세요.</p>` : '';
  $('items-sum').innerHTML = `<div class="sumrow num">항목 ${list.length}개 — 식별자 ${c.id} · 준식별자 ${c.quasi} · 민감 ${c.sens}${gate}</div>${studs}${clash}${colsPanel(d)}
    <p class="hint">${d.mode === 'orig' ? '항목을 누르면 문서의 그 자리로 가요.' : '색이 없는 곳에 이름·연락처·가정사가 남지 않았는지 끝까지 읽어 주세요.'}</p>`;
  let html = '';
  if (d.result && !d.result.gate.ok) html += '<div class="problems"><p class="problems-head">마지막 검문에서 막혔어요</p><p class="t-meta">파일 안(머리말·메모·숨은 곳 포함)에 남아 있어요</p>' + d.result.gate.problems.map(problemCard).join('') + '</div>';
  html += TIERS.map(([t, label, desc]) => {
    const its = list.filter(i => i.tier === t);
    if (!its.length) return `<div class="group"><div class="group-head"><b>${label} 0개</b></div></div>`;
    const allDone = its.every(i => i.reviewed);
    // 확실한 것(명렬 학생·번호·지난 결정)은 접어 두고, 사람이 볼 것만 펼쳐 둔다
    const sure = its.filter(i => i.auto && i.reviewed), look = its.filter(i => !(i.auto && i.reviewed));
    const why = [...new Set(sure.map(i => i.auto))].map(w => `${w} ${sure.filter(i => i.auto === w).length}`).join(' · ');
    const fold = sure.length ? `<details class="auto-group" data-open-key="auto-${t}"${S.open.has('auto-' + t) ? ' open' : ''}><summary><b>✓ 미리 확인됨 ${sure.length}개</b> (${esc(why)}) — 눌러서 보기</summary>${sure.map(it => itemCard(d, it)).join('')}</details>` : '';
    return `<div class="group"><div class="group-head" title="${esc(desc)}"><b>${label} ${its.length}개${its.some(i => !i.reviewed) ? ` · 남은 것 ${its.filter(i => !i.reviewed).length}` : ''}</b><button class="ghost small" data-all="${t}"${allDone ? ' disabled' : ''}>모두 확인</button></div>${look.map(it => itemCard(d, it)).join('')}${fold}</div>`;
  }).join('');
  const keep = $('items').scrollTop;
  $('items').innerHTML = html;
  $('items').scrollTop = keep;
}
// 표 문서의 열마다 찾기 켜고 끄기: 끈 열은 명렬·명단 학생 이름(과 학번)만 가린다
function colsPanel(d) {
  const cols = E.columnsOf(d.job);
  if (cols.length < 2) return '';
  const off = cols.filter(c => c.skipped).length;
  return `<details class="cols" data-open-key="cols"${S.open.has('cols') ? ' open' : ''}><summary>열마다 찾기 켜고 끄기${off ? ` · 건너뛴 열 ${off}개` : ''}</summary>
    <p class="hint">개인정보가 들어갈 리 없는 열은 끄세요. 끈 열에서도 명단 학생 이름·학번은 가리고, 다른 문서의 같은 열에도 그대로 적용돼요.</p>
    <ul>${cols.map(c => `<li><label><input type="checkbox" data-col="${esc(c.header)}"${c.skipped ? '' : ' checked'}><span class="${c.skipped ? 'off' : ''}">${esc(c.header)}</span><span class="num">찾은 곳 ${c.found}</span></label></li>`).join('')}</ul></details>`;
}
async function toggleCol(header, on) {
  const d = cur();
  S.decisions.set(E.colKey(header), { action: on ? 'find' : 'skip' });
  S.open.add('cols');
  busy(true, on ? '이 열도 찾는 중…' : '이 열을 건너뛰고 다시 찾는 중…'); await tick();
  try {
    const job = await E.analyze(d.bytes, d.name, { roster: S.roster, students: S.students, tags: S.tags, decisions: S.decisions });
    E.carryDecisions(d.job, job);
    d.job = job; invalidate(d);
  } catch (e) { toast(e.message); console.warn(e); }
  busy(false); renderDocView();
}
// 사람이 정한 것을 장부에: 다음에 여는 문서에도 그대로 (작업판은 [AI에게 넘기기] 때 작업 폴더에 저장)
function remember(it) {
  const dec = E.decisionOf(it);
  if (dec && !S.roster.includes(it.value)) S.decisions.set(it.key, dec);
  else if (!it.reviewed) S.decisions.delete(it.key);
}
const byId = id => E.itemList(cur().job).find(i => i.id === id);
// 항목을 바꾼 뒤: 결과가 있었다면 버리고 원래 보기로
function changed({ items = false } = {}) {
  const d = cur();
  if (invalidate(d)) { renderDocView(); return; }
  if (items) renderItems();
  renderTitle(); renderBar();
}
$('items-sum').addEventListener('change', e => { if (e.target.dataset.col != null) toggleCol(e.target.dataset.col, e.target.checked); });
$('items').addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.review) {
    const it = byId(t.dataset.review);
    it.reviewed = t.checked;
    if (!t.checked) it.auto = '';
    remember(it);
    t.closest('.item-card').classList.toggle('done', t.checked);
    changed();
  }
  if (t.dataset.action) { const it = byId(t.dataset.action); it.action = t.value; it.reviewed = true; it.auto = ''; remember(it); changed({ items: true }); }
  if (t.dataset.who) {
    const it = byId(t.dataset.who);
    try { E.chooseStudent(cur().job, it, t.value && t.value !== '-' ? t.value : null); } catch (err) { return toast(err.message); }
    changed({ items: true });
  }
});
$('items').addEventListener('input', e => {
  const t = e.target;
  if (!t.dataset.suggest) return;
  const sit = byId(t.dataset.suggest);
  sit.suggest = t.value; remember(sit);
  const to = $('items').querySelector(`[data-to="${t.dataset.suggest}"]`);
  if (to) to.innerHTML = `바뀔 말 <b>${esc(t.value || '[생략]')}</b>`;
  const d = cur();
  if (d.result) { d.result = null; d.confirmed = false; d.downloaded = false; d.read.masked = 0; S.keySaved = null; renderTitle(); renderBar(); }
});
const jumpAt = new Map();
$('items').addEventListener('click', async e => {
  const t = e.target, d = cur();
  if (t.dataset.all) {
    const prev = E.itemList(d.job).filter(i => i.tier === t.dataset.all).map(i => [i, i.reviewed]);
    for (const [i] of prev) { i.reviewed = true; remember(i); }
    changed({ items: true });
    const label = TIERS.find(x => x[0] === t.dataset.all)[1];
    toast(`${label} ${prev.length}개를 확인했어요.`, '되돌리기', () => { for (const [i, r] of prev) { i.reviewed = r; remember(i); } changed({ items: true }); });
  }
  if (t.dataset.jump) {
    const all = [...$('doc').querySelectorAll(`.m[data-item="${t.dataset.jump}"]`)];
    if (!all.length) return toast('화면에 보이지 않는 곳(머리말·문서 정보 등)에만 있어요.');
    const k = ((jumpAt.get(t.dataset.jump) ?? -1) + 1) % all.length;
    jumpAt.set(t.dataset.jump, k);
    all[k].scrollIntoView({ block: 'center' }); all[k].classList.add('flash'); setTimeout(() => all[k].classList.remove('flash'), 1200);
  }
  if (t.dataset.fix != null || t.dataset.keepfix != null) {
    const p = d.result.gate.problems[+(t.dataset.fix ?? t.dataset.keepfix)];
    const it = E.addManual(d.job, p.value, { category: p.category || '기타' });
    it.action = t.dataset.keepfix != null ? 'keep' : (it.action === 'keep' ? 'tag' : it.action);
    remember(it);
    await runApply(d);
  }
});
$('doc').addEventListener('click', e => {
  const m = e.target.closest('.m'); if (!m) return;
  const card = $('items').querySelector(`.item-card[data-id="${m.dataset.item}"]`);
  const fold = card?.closest('details');
  if (fold && !fold.open) fold.open = true; // 접어 둔 '미리 확인됨' 안에 있으면 편다
  if (card) { card.scrollIntoView({ block: 'nearest' }); card.classList.add('flash'); setTimeout(() => card.classList.remove('flash'), 1400); }
});
// 펼친 묶음은 다시 그려도 펼친 채로
for (const id of ['items', 'items-sum']) $(id).addEventListener('toggle', e => {
  const k = e.target.dataset?.openKey;
  if (k) e.target.open ? S.open.add(k) : S.open.delete(k);
}, true);
let hoverId = null;
$('items').addEventListener('mouseover', e => {
  const id = e.target.closest('.item-card')?.dataset.id;
  if (id === hoverId) return;
  hoverId = id;
  $('doc').querySelectorAll('.m.hl').forEach(x => x.classList.remove('hl'));
  if (id) $('doc').querySelectorAll(`.m[data-item="${id}"]`).forEach(x => x.classList.add('hl'));
});
$('items').addEventListener('mouseleave', () => { hoverId = null; $('doc').querySelectorAll('.m.hl').forEach(x => x.classList.remove('hl')); });

// 글을 골라 직접 더하기 (원래 보기·바뀐 뒤 보기 모두)
let selValue = '';
document.addEventListener('selectionchange', () => {
  if ($('view-doc').hidden || !cur()) return;
  const sel = document.getSelection();
  if (!sel.rangeCount || !$('doc').contains(sel.anchorNode)) return;
  const v = sel.toString().trim();
  if (!v || v.length > 200) return;
  // 바뀐 뒤 보기에서는 이미 바뀐 곳(이름표)이 섞인 글은 받지 않는다: 원래 문서에 없는 글이라서
  if (cur().mode === 'masked') {
    const r = sel.getRangeAt(0);
    if ([...$('doc').querySelectorAll('.m')].some(m => r.intersectsNode(m))) { $('addbar').hidden = true; selValue = ''; return; }
  }
  selValue = v; $('sel-text').textContent = v; $('addbar').hidden = false;
});
$('btn-add').onclick = async () => {
  if (!selValue) return;
  const d = cur();
  const [category, tier = 'id'] = $('sel-cat').value.split('|');
  E.addManual(d.job, selValue, { category, tier });
  selValue = ''; document.getSelection().removeAllRanges();
  // 바뀐 뒤 보기에서 더했으면 바로 다시 바꾸고 검문해서 바뀐 뒤 보기에 머문다
  if (d.mode === 'masked') { await runApply(d); toast('더한 항목까지 바꾸고 다시 검문했어요.'); return; }
  invalidate(d);
  renderDocBody(false); renderItems(); renderTitle(); renderBar();
};

// 바꾸고 마지막 검문
async function runApply(d) {
  busy(true, '바꾸고 마지막 검문을 하는 중…'); await tick();
  try {
    d.result = await E.apply(d.job);
    d.confirmed = false; d.downloaded = false; d.read.masked = 0;
    d.mode = d.result.gate.ok ? 'masked' : 'orig';
    S.keySaved = null;
    renderDocView();
  } catch (e) { toast(e.message); console.warn(e); }
  busy(false);
}

// 아래 띠: 진행 · 읽음 · 다음 단추
function updateRead() {
  const d = cur(); if (!d) return;
  const el = $('doc');
  const r = el.scrollHeight <= el.clientHeight + 4 ? 1 : (el.scrollTop + el.clientHeight) / el.scrollHeight;
  d.read[d.mode] = Math.max(d.read[d.mode] || 0, r);
  const pct = Math.round(d.read[d.mode] * 100);
  $('read-fill').style.width = pct + '%';
  $('read-text').textContent = `${d.mode === 'orig' ? '원래' : '바뀐 뒤'} 문서 읽음 ${pct}%`;
  $('go-unread').hidden = pct >= 99;
}
$('doc').addEventListener('scroll', updateRead, { passive: true });
$('go-unread').onclick = () => { const d = cur(), el = $('doc'); el.scrollTop = Math.max(0, d.read[d.mode] * el.scrollHeight - el.clientHeight * 0.3); };
function renderBar() {
  const d = cur(), st = E.reviewState(d.job);
  $('bar-text').textContent = `확인 ${st.reviewed}/${st.total}`;
  updateRead();
  let html;
  const amb = E.studentSummary(d.job)?.ambiguous;
  if (amb) html = `<button class="primary" disabled>누구인지 고를 동명이인 ${amb}곳 남음</button>`;
  else if (!st.done) html = `<button class="primary" disabled>확인 안 한 항목 ${st.total - st.reviewed}개 남음</button>`;
  else if (!d.result) html = '<button class="primary" id="cta-apply">바꾸고 마지막 검문하기</button>';
  else if (!d.result.gate.ok) html = `<button class="primary" disabled>검문 문제 ${d.result.gate.problems.length}곳을 먼저 정리하세요</button>`;
  else if (d.mode === 'orig') html = '<button class="primary" id="cta-see">바뀐 뒤 보기</button>';
  else html = `<label class="check"><input type="checkbox" id="cta-confirm"${d.confirmed ? ' checked' : ''}> 바뀐 뒤 문서를 끝까지 확인했어요</label><button class="primary" id="cta-dl"${d.confirmed ? '' : ' disabled'}>${SEND}</button>${d.downloaded ? '<button class="ghost" id="cta-home">작업대로</button>' : ''}`;
  $('bar-cta').innerHTML = html;
  if ($('cta-apply')) $('cta-apply').onclick = () => runApply(d);
  if ($('cta-see')) $('cta-see').onclick = () => { d.mode = 'masked'; renderDocView(); };
  if ($('cta-confirm')) $('cta-confirm').onchange = e => { d.confirmed = e.target.checked; renderBar(); };
  if ($('cta-dl')) $('cta-dl').onclick = async () => {
    if (BOARD) {
      if (!await deliver(d)) return;
      $('back-doc').click(); toast(HOOK ? 'AI에게 넘겼어요. Claude Code에서 AI에게 일을 시키세요.' : '2_AI용 폴더에 저장했어요. AI에게는 그 폴더의 파일만 올리세요.');
      return;
    }
    download(d.result.bytes, d.result.name); d.downloaded = true; renderTitle(); renderBar();
    const left = S.docs.filter(x => !x.error && !ready(x)).length;
    toast(left ? `내려받았어요. 남은 문서 ${left}개도 마치면 작업대에서 복원키를 만드세요.` : '내려받았어요. 작업대에서 이번 작업의 복원키를 만드세요.');
  };
  if ($('cta-home')) $('cta-home').onclick = () => $('back-doc').click();
  renderSteps();
}
// 문서·목록이 첫 화면 안에 들어오게 높이를 맞춘다 (아래 띠 위까지)
function fit() {
  if ($('view-doc').hidden) return;
  const wide = innerWidth > 960;
  for (const id of ['docbox', 'panel']) {
    const el = $(id);
    if (!wide) { el.style.height = ''; continue; }
    const top = Math.max(12, el.getBoundingClientRect().top);
    el.style.height = Math.max(360, innerHeight - top - $('bar').offsetHeight - 16) + 'px';
  }
  updateRead();
}
addEventListener('resize', fit);
addEventListener('scroll', () => requestAnimationFrame(fit), { passive: true });

// ════════════ Claude Code 훅의 검수 화면
const toB64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const fromB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function server(route, data) {
  if (folderServer) return folderServer(route, data);
  let r;
  try { r = await fetch(route, data ? { method: 'POST', body: JSON.stringify(data) } : undefined); }
  catch { throw new Error('작업판이 꺼졌어요. Claude Code를 다시 시작하면 새 화면이 열려요.'); }
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || '검수 서버가 받지 않았어요.');
  return body;
}
// 검수를 마친 문서만 AI가 읽을 수 있는 곳에 쓴다
async function deliver(d) {
  S.gen++;
  busy(true, 'AI에게 넘기는 중…'); await tick();
  let ok = false;
  try {
    await server('approve', { rel: d.rel, sig: d.sig, name: d.result.name, bytes: toB64(d.result.bytes), entries: d.result.entries, decisions: E.decisionsOf(d.job), allow: d.job.docTerms });
    d.sent = d.downloaded = ok = true;
  } catch (e) { toast(e.message); }
  busy(false);
  return ok;
}
// ── 작업판: 서버의 /state를 2초마다 받아 폴더 안의 모든 것(명단·문서·AI 결과·완성본)을 보여 준다
const mkDoc = x => ({ id: 'd' + (++S.seq), name: x.alias, label: x.name, rel: x.rel, sig: x.sig, ext: x.ext, bytes: null, job: null, result: null, mode: 'orig', read: { orig: 0, masked: 0 }, confirmed: false, downloaded: false, sent: x.status === 'ok', error: '', rk: '' });
// 문서 내용은 검수하려고 열 때만 받는다. 명단이 바뀌었으면 이미 정한 것을 이어서 다시 찾는다
async function ensureFresh(d) {
  if (!d.job) {
    const r = await server('doc?rel=' + encodeURIComponent(d.rel));
    d.sig = r.sig; d.bytes = fromB64(r.bytes); d.error = '';
    try { d.job = await E.analyze(d.bytes, d.name, { roster: S.roster, students: S.students, tags: S.tags, decisions: S.decisions }); d.rk = S.rk; }
    catch (e) { d.error = e.message; console.warn(e); }
  } else if (d.rk !== S.rk) {
    const job = await E.analyze(d.bytes, d.name, { roster: S.roster, students: S.students, tags: S.tags, decisions: S.decisions });
    E.carryDecisions(d.job, job);
    d.job = job; d.rk = S.rk; invalidate(d);
  }
}
async function openRel(rel, again = false) {
  const x = S.board?.docs.find(y => y.rel === rel);
  if (!x) return;
  let d = S.docs.find(y => y.rel === rel);
  if (d && d.sig !== x.sig) { S.docs = S.docs.filter(y => y !== d); d = null; }
  if (!d) S.docs.push(d = mkDoc(x));
  if (again) {
    S.gen++;
    try { await server('retract', { rel }); } catch (e) { return toast(e.message); }
    d.sent = d.downloaded = d.confirmed = false;
  }
  busy(true, '문서를 읽고 개인정보를 찾는 중…'); await tick();
  try { await ensureFresh(d); } catch (e) { d.error = e.message; console.warn(e); }
  busy(false);
  if (d.error || !d.job) { toast(`이 문서는 읽지 못했어요. ${d.error || ''}`); renderHome(); return; }
  openDoc(d.id);
}

let syncing = false;
async function refresh() {
  if (syncing) return;
  syncing = true;
  const gen = S.gen;
  try {
    const st = await server('state');
    if (gen !== S.gen) return; // 그사이 넘기기·다시 검수가 있었다: 옛 상태는 버린다
    S.offline = false; S.board = st; S.roster = st.roster.names; S.students = st.roster.students || [];
    S.rk = st.roster.count + ':' + st.roster.names.join('|') + ':' + S.students.map(s => s.id + s.name).join('|');
    for (const [k, t] of st.tags) if (!S.tags.has(k)) S.tags.set(k, t);
    for (const [k, v] of st.decisions || []) if (!S.decisions.has(k)) S.decisions.set(k, v); // 이 화면에서 막 정한 것이 먼저
    const by = new Map(st.docs.map(x => [x.rel, x]));
    const viewing = !$('view-doc').hidden ? cur() : null;
    for (const d of [...S.docs]) {
      const x = by.get(d.rel);
      if (d === viewing) {
        if ((!x || x.sig !== d.sig) && !d.changed) { d.changed = true; toast('검수 중인 원본 파일이 바뀌었어요. 작업판으로 돌아가면 새로 읽어요.'); }
      } else if (!x || x.sig !== d.sig || x.status === 'skipped') S.docs = S.docs.filter(y => y !== d);
      else d.sent = d.downloaded = x.status === 'ok';
    }
  } catch { S.offline = true; }
  finally { syncing = false; }
  if (!$('view-home').hidden) renderBoard();
}

const chip = (t, c = '') => `<span class="status ${c}">${t}</span>`;
const btn = (label, attrs, cls = 'ghost small') => (!HOOK && attrs.startsWith('data-folder') ? '' : `<button class="${cls}" ${attrs}>${label}</button>`); // 웹 페이지는 탐색기를 못 연다
let lastBoard = '';
function renderBoard() {
  renderSteps();
  const b = S.board, el = $('board');
  if (!b) return;
  const nDocs = b.docs.length, pend = b.docs.filter(x => x.status === 'pending').length, sent = b.docs.filter(x => x.status === 'ok').length;
  const docCards = b.docs.map(x => {
    const loc = S.docs.find(d => d.rel === x.rel), nRes = b.results.filter(r => r.doc === x.rel).length;
    const ok = x.status === 'ok';
    let st, acts = '';
    if (x.status === 'skipped') st = chip('못 읽는 형식');
    else if (loc?.error) st = chip('읽지 못함', 'bad');
    else if (ok && x.stale) { st = chip('명단 바뀜 · 다시 검수 권함', 'doing'); acts = btn('다시 검수', `data-again="${esc(x.rel)}"`, 'primary small'); }
    else if (ok) { st = chip('AI에게 넘김', 'ok'); acts = btn('다시 검수', `data-again="${esc(x.rel)}"`); }
    else { st = chip('검수 필요', 'doing'); acts = btn('검수하기', `data-open="${esc(x.rel)}"`, 'primary small'); }
    const meta = [fmtName(x.ext), x.status === 'skipped' ? 'AI에 넘길 수 없어요' : `AI에는 ${x.alias.replace(/\.[^.]+$/, '')}(으)로 보여요`, nRes ? `AI 결과 ${nRes}개` : ''].filter(Boolean).join(' · ');
    return `<div class="card obj doc-card" data-rel="${esc(x.rel)}"><div class="obj-main"><b class="obj-title">${esc(x.rel)}</b><span class="obj-meta">${esc(meta)}</span></div>${st}<div class="obj-act">${acts}</div></div>`;
  }).join('');
  const r = b.roster, bad = r.bad ? ` · 읽지 못한 파일 ${r.bad}개` : '';
  const rosterCard = r.files.length
    ? `<div class="card obj roster-card"><div class="obj-main"><b class="obj-title">학생 ${Math.max(r.count, r.students?.length || 0)}명</b><span class="obj-meta">명단 파일 ${r.files.length}개${bad} · ${r.students?.length ? `학번까지 아는 학생 ${r.students.length}명: 같은 학생은 모든 문서에서 같은 이름표` : '학번을 못 찾았어요. 명렬표에 학번 열(또는 학년·반·번호)이 있어야 동명이인과 이름 변형을 묶어요'}</span><ul class="docnames">${r.files.map(f => `<li>${esc(f)}</li>`).join('')}</ul></div><span></span><div class="obj-act">${btn('명단 폴더 열기', 'data-folder="roster"')}</div></div>`
    : `<div class="card obj roster-card"><div class="obj-main"><b class="obj-title">명단 없음</b><span class="obj-meta">0_명단에 명렬표를 넣으면 더 잘 찾아요</span></div><span></span><div class="obj-act">${btn('명단 폴더 열기', 'data-folder="roster"')}</div></div>`;
  const head = (title, meta, act) => `<div class="block-head"><h2 class="t-section">${title}</h2>${act ? `<div class="head-act">${act}</div>` : ''}<p class="t-meta num">${meta}</p></div>`;
  const empty = (text, act) => `<div class="card empty"><p>${text}</p>${act || ''}</div>`;
  const html = `${S.offline ? `<p class="notice">${HOOK ? '작업판이 꺼졌어요. Claude Code를 다시 시작하면 새 화면이 열려요.' : '폴더를 읽지 못했어요. 화면을 새로 고쳐 폴더를 다시 열어 주세요.'}</p>` : ''}${HOOK ? '' : `<p class="notice">작업 폴더 <b>${esc(folderName)}</b> · AI에는 <b>2_AI용</b> 파일만 올리고, 받은 답은 <b>3_AI결과</b>에 저장하세요. 이 폴더를 통째로 AI에게 열어 주지 마세요. <button class="link" id="folder-leave">업로드 방식으로 돌아가기</button></p>`}<div class="home">
    <div class="col-main">
      <section class="block" id="sec-docs">${head('문서', nDocs ? `${nDocs}개 · 검수 필요 ${pend}개 · AI에게 넘김 ${sent}개 · AI는 [AI에게 넘기기]를 누른 것만 볼 수 있어요` : '검수할 문서가 없어요', nDocs ? btn('원본 폴더 열기', 'data-folder="source"') : '')}
        ${nDocs ? `<div class="list">${docCards}</div>` : empty('1_원본 폴더에 파일을 넣으면 여기에 바로 나타나요', btn('원본 폴더 열기', 'data-folder="source"', 'primary small'))}</section>
      <section class="block" id="sec-res">${head('AI 결과', b.results.length ? `${b.results.length}개 · 되돌리면 실제 값이 든 파일이 4_완성본에 생겨요` : 'AI가 3_AI결과에 쓴 파일이 여기에 나타나요', btn('AI결과 폴더 열기', 'data-folder="result"'))}
        ${b.results.length ? findBox('res') : ''}</section>
      <section class="block" id="sec-fin">${head('완성본', b.finals.length ? `${b.finals.length}개 · 실제 값이 들어 있으니 AI에 올리지 마세요` : '되돌린 파일이 여기에 나타나요', btn('완성본 폴더 열기', 'data-folder="final"'))}
        ${b.finals.length ? findBox('fin') : ''}</section>
    </div>
    <aside class="col-side"><section class="block" id="sec-roster">${head('찾기용 명단', '이름을 더 정확히 찾는 데만 써요 · AI에는 보이지 않아요')}${rosterCard}</section></aside></div>`;
  if (html === lastBoard || composing) return; // 한글을 조합하는 중에는 다시 그리지 않는다(글자가 깨짐)
  const a = document.activeElement, keep = a?.id && el.contains(a) ? [a.id, a.selectionStart] : null;
  el.innerHTML = html; lastBoard = html;
  if (keep) { const e = $(keep[0]); if (e) { e.focus(); if (keep[1] != null && e.setSelectionRange) e.setSelectionRange(keep[1], keep[1]); } }
}

// ── AI 결과·완성본 목록: 묶기·거르기·정렬 (2026-12-17, 파일이 많아져 되돌릴 것을 찾기 어려워서)
// 이름은 생기부 파일 규칙(영역_대상_vNN단계[-모양].확장자, 완성본은 끝에 _완성)으로 읽는다. 맞지 않으면 '기타'.
const STAGES = ['초안', '윤문', '확정', '정정'];
const TOOLS_MIN = 4; // 파일이 이보다 적으면 도구줄 없이 그대로 보인다(거르기도 적용하지 않음)
const VIEW0 = { q: '', st: 'all', stages: [], exts: [], group: 'area', sort: 'recent', latest: false, closed: [] };
const V = (() => {
  let v = {}; try { v = JSON.parse(localStorage.getItem('pii-board-view')) || {}; } catch { /* 처음 */ }
  return { res: { ...VIEW0, ...v.res }, fin: { ...VIEW0, ...v.fin } };
})();
const saveView = () => { try { localStorage.setItem('pii-board-view', JSON.stringify(V)); } catch { /* 저장 못 해도 화면은 그대로 */ } };
let composing = false;
const pad2 = n => String(n).padStart(2, '0');
const when = ms => { if (!ms) return ''; const d = new Date(ms); return `${d.getMonth() + 1}/${d.getDate()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
function parseName(name, fin) {
  const ext = extOf(name);
  let base = name.slice(0, name.length - ext.length - 1);
  if (fin) base = base.replace(/_완성$/, '');
  const m = base.match(/^(\d{2}[^_]*)_(.+)_v(\d{2,})([가-힣]+)(?:-[^_]+)?$/);
  return m ? { area: m[1], target: m[2], v: +m[3], stage: m[4], ext } : { area: '', target: '', v: -1, stage: '', ext };
}
function boardItems(kind) {
  const b = S.board, dname = rel => rel.replace(/\.[^.]+$/, '');
  if (kind === 'res') return b.results.map(r => ({ ...parseName(r.name), ...r, target0: r.doc ? dname(r.doc) : '' }))
    .map(it => ({ ...it, target: it.target || it.target0 }));
  return b.finals.map(n => ({ ...parseName(n, true), name: n, mtime: b.finalTimes?.[n] || 0 }));
}
function resCard(r) {
  const dname = rel => rel.replace(/\.[^.]+$/, '');
  const meta = [fmtName(r.ext), r.doc ? `${dname(r.doc)}의 결과` : '어느 문서의 결과인지 몰라요', when(r.mtime)].filter(Boolean).join(' · ');
  return `<div class="card obj res-card" data-res="${esc(r.name)}"><div class="obj-main"><b class="obj-title">${esc(r.name)}</b><span class="obj-meta">${esc(meta)}</span></div>${r.restored ? chip('✔ 되돌림', 'ok') : '<span></span>'}<div class="obj-act">${r.restored ? '' : btn('되돌리기', `data-restore="${esc(r.name)}"`, 'primary small')}</div></div>`;
}
function finCard(f) {
  const meta = [fmtName(f.ext), '실제 값이 들어 있어요 · AI에 올리지 마세요', when(f.mtime)].filter(Boolean).join(' · ');
  return `<div class="card obj fin-card" data-fin="${esc(f.name)}"><div class="obj-main"><b class="obj-title">${esc(f.name)}</b><span class="obj-meta">${esc(meta)}</span></div><span></span><div class="obj-act">${btn('완성본 폴더 열기', 'data-folder="final"')}</div></div>`;
}
const lineKey = it => it.area ? it.area + '|' + it.target : it.name;
function shownItems(kind) {
  const all = boardItems(kind), v = V[kind];
  if (all.length < TOOLS_MIN) return { all, shown: all.sort((a, b) => b.mtime - a.mtime || a.name.localeCompare(b.name, 'ko')) };
  const q = v.q.trim().toLowerCase();
  let shown = all.filter(it => (!q || `${it.name} ${it.doc || ''}`.toLowerCase().includes(q))
    && (kind !== 'res' || v.st === 'all' || (v.st === 'done') === !!it.restored)
    && (!v.stages.length || v.stages.includes(it.stage || '기타'))
    && (!v.exts.length || v.exts.includes(it.ext)));
  if (v.latest) { // 같은 영역·대상에서 판 번호가 가장 큰 것만
    const top = new Map();
    for (const it of shown) { const k = lineKey(it); if (!top.has(k) || it.v > top.get(k).v) top.set(k, it); }
    shown = shown.filter(it => top.get(lineKey(it)) === it);
  }
  const ko = (a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true });
  const cmp = { recent: (a, b) => b.mtime - a.mtime || ko(a, b), name: ko, ver: (a, b) => b.v - a.v || b.mtime - a.mtime }[v.sort] || ko;
  return { all, shown: shown.sort(cmp) };
}
const groupOf = (kind, it) => ({ stage: it.stage, target: it.target, none: '-' }[V[kind].group] ?? it.area) || '기타';
function listHtml(kind) {
  const { all, shown } = shownItems(kind), v = V[kind], card = kind === 'res' ? resCard : finCard;
  if (!shown.length) return `<div class="card empty"><p>조건에 맞는 파일이 없어요</p>${btn('거르기 풀기', `data-vreset="${kind}"`)}</div>`;
  if (all.length < TOOLS_MIN || v.group === 'none') return `<div class="list">${shown.map(card).join('')}</div>`;
  const gs = new Map();
  for (const it of shown) { const g = groupOf(kind, it); if (!gs.has(g)) gs.set(g, []); gs.get(g).push(it); }
  const order = v.group === 'stage' ? (a, b) => (STAGES.indexOf(a) + 1 || 99) - (STAGES.indexOf(b) + 1 || 99)
    : (a, b) => (a === '기타') - (b === '기타') || a.localeCompare(b, 'ko', { numeric: true });
  return [...gs.keys()].sort(order).map(g => {
    const its = gs.get(g), todo = kind === 'res' ? its.filter(i => !i.restored) : [];
    const meta = `${its.length}개${kind === 'res' ? ` · 안 되돌림 ${todo.length}개` : ''}`;
    const all2 = todo.length > 1 ? btn(`안 되돌린 ${todo.length}개 되돌리기`, `data-restore-all="${esc(JSON.stringify(todo.map(i => i.name)))}"`) : '';
    return `<details class="fgroup" data-vk="${kind}" data-g="${esc(g)}"${v.closed.includes(g) ? '' : ' open'}><summary><b>${esc(g)}</b><span class="t-meta">${meta}</span>${all2}</summary><div class="list">${its.map(card).join('')}</div></details>`;
  }).join('');
}
function sumText(kind) {
  const { all, shown } = shownItems(kind);
  return shown.length === all.length ? `${all.length}개 모두 보임` : `${all.length}개 중 ${shown.length}개 보임`;
}
function findBox(kind) {
  const items = boardItems(kind), v = V[kind];
  if (items.length < TOOLS_MIN) return `<div id="flist-${kind}">${listHtml(kind)}</div>`;
  const fchip = (k, val, label, on) => `<button type="button" class="fchip${on ? ' on' : ''}" data-vk="${kind}" data-k="${k}" data-val="${esc(val)}" aria-pressed="${on}">${esc(label)}</button>`;
  const stages = [...new Set(items.map(it => it.stage || '기타'))].sort((a, b) => (STAGES.indexOf(a) + 1 || 99) - (STAGES.indexOf(b) + 1 || 99));
  const exts = [...new Set(items.map(it => it.ext))].sort();
  const sel = (k, label, opts) => `<label class="fsel">${label} <select data-vk="${kind}" data-k="${k}">${opts.map(([val, l]) => `<option value="${val}"${v[k] === val ? ' selected' : ''}>${l}</option>`).join('')}</select></label>`;
  const row = [
    `<input type="search" class="fq" id="fq-${kind}" data-vk="${kind}" data-k="q" value="${esc(v.q)}" placeholder="이름으로 찾기 (예: 한국사2, 문서09)" aria-label="이름으로 찾기">`,
    kind === 'res' ? `<span class="fgrp">${[['all', '전체'], ['todo', '안 되돌림'], ['done', '되돌림']].map(([k, l]) => fchip('st', k, l, v.st === k)).join('')}</span>` : '',
    stages.length > 1 ? `<span class="fgrp">${stages.map(x => fchip('stages', x, x, v.stages.includes(x))).join('')}</span>` : '',
    exts.length > 1 ? `<span class="fgrp">${exts.map(x => fchip('exts', x, fmtName(x), v.exts.includes(x))).join('')}</span>` : '',
    fchip('latest', '1', '최신 판만', v.latest),
    sel('group', '묶기', [['area', '영역'], ['target', '대상'], ['stage', '단계'], ['none', '안 묶음']]),
    sel('sort', '정렬', [['recent', '최근 바뀐 순'], ['name', '이름순'], ['ver', '판 번호순']]),
  ].join('');
  return `<div class="ftools">${row}<span class="fsum t-meta" id="fsum-${kind}">${sumText(kind)}</span></div><div id="flist-${kind}">${listHtml(kind)}</div>`;
}
function setView(kind, k, val) {
  const v = V[kind];
  if (k === 'stages' || k === 'exts') v[k] = v[k].includes(val) ? v[k].filter(x => x !== val) : [...v[k], val];
  else if (k === 'latest') v.latest = !v.latest;
  else v[k] = val;
  saveView();
}
// 찾기 칸: 목록만 바꿔 그린다(입력 칸을 다시 만들지 않아 한글 조합·커서가 그대로)
$('board').addEventListener('compositionstart', () => { composing = true; });
$('board').addEventListener('compositionend', e => { composing = false; e.target.dispatchEvent(new Event('input', { bubbles: true })); });
$('board').addEventListener('input', e => {
  const t = e.target;
  if (!t.matches('.fq')) return;
  const kind = t.dataset.vk;
  V[kind].q = t.value; saveView();
  $('flist-' + kind).innerHTML = listHtml(kind); $('fsum-' + kind).textContent = sumText(kind);
  if (!composing) lastBoard = ''; // 다음 2초 새로 고침 때 전체를 맞춘다
});
$('board').addEventListener('change', e => {
  const t = e.target;
  if (t.matches('select[data-vk]')) { setView(t.dataset.vk, t.dataset.k, t.value); renderBoard(); }
});
$('board').addEventListener('toggle', e => { // 묶음 접기·펴기를 기억한다
  const t = e.target;
  if (!t.matches?.('details.fgroup')) return;
  const v = V[t.dataset.vk], g = t.dataset.g;
  v.closed = t.open ? v.closed.filter(x => x !== g) : [...new Set([...v.closed, g])];
  saveView(); lastBoard = '';
}, true);
async function boardAction(t) {
  const f = t.closest('button[data-vk][data-k], [data-vreset]');
  if (f) {
    if (f.dataset.vreset) { const k = f.dataset.vreset; V[k] = { ...VIEW0, group: V[k].group, sort: V[k].sort, closed: V[k].closed }; saveView(); }
    else setView(f.dataset.vk, f.dataset.k, f.dataset.val);
    return renderBoard();
  }
  const q = t.closest('[data-open],[data-again],[data-restore],[data-restore-all],[data-folder]');
  if (!q) return;
  const d = q.dataset;
  if (d.restoreAll != null) { // 묶음 안의 안 되돌린 결과를 차례로 되돌린다
    const names = JSON.parse(d.restoreAll);
    S.gen++;
    let n = 0;
    busy(true, `실제 값으로 되돌리는 중… 0/${names.length}`); await tick();
    try {
      for (const name of names) { await server('restore', { name }); n++; $('busy-text').textContent = `실제 값으로 되돌리는 중… ${n}/${names.length}`; }
      toast(`${n}개를 4_완성본에 되돌렸어요.`);
    } catch (e) { toast(`${n}개를 되돌린 뒤 멈췄어요. ${e.message}`); }
    finally { busy(false); }
    return refresh();
  }
  if (d.open != null) return openRel(d.open);
  if (d.again != null) return openRel(d.again, true);
  try {
    if (d.folder) { await server('open', { where: d.folder }); toast('폴더를 열었어요.'); }
    else if (d.restore != null) {
      S.gen++;
      busy(true, '실제 값으로 되돌리는 중…'); await tick();
      try { const r = await server('restore', { name: d.restore }); toast(`4_완성본에 ${r.final}(으)로 되돌렸어요.`); }
      finally { busy(false); }
      refresh();
    }
  } catch (e) { toast(e.message); }
}
$('board').addEventListener('click', e => {
  if (e.target.id === 'folder-leave') return location.reload();
  if (e.target.closest('summary button')) e.preventDefault(); // 묶음 제목줄의 단추를 눌러도 묶음이 접히지 않게
  boardAction(e.target);
});
async function initBoard() {
  document.querySelector('#view-home > .home').hidden = true; $('board').hidden = false;
  $('tour-btn').hidden = true; $('back-doc').textContent = '← 작업판';
  $('safe-note').textContent = HOOK ? '이 컴퓨터 안에서만 동작 · AI에는 [AI에게 넘기기]를 누른 마스킹본만 보여요' : '파일은 이 컴퓨터 밖으로 나가지 않아요 · 2_AI용에는 [AI에게 넘기기]를 누른 마스킹본만 생겨요';
  busy(true, '작업판을 여는 중…');
  await refresh();
  busy(false);
  setInterval(() => { if (!$('view-home').hidden && $('busy').hidden) refresh(); }, 2000);
  addEventListener('focus', () => { if (!$('view-home').hidden) refresh(); });
}

// ── 웹판: 작업 폴더 열기 (크롬·엣지). 업로드 방식은 그대로 두고 고를 수 있게 한다
let folderName = '', picked = null; // picked: 비밀번호를 기다리는 폴더 { dir, isNew }
function renderFolderEntry() {
  const el = $('folder-entry');
  if (HOOK || ONLY) return;
  if (S.docs.length) { el.innerHTML = ''; return; } // 올려 둔 문서가 있을 때는 섞이지 않게 감춘다
  if (!window.showDirectoryPicker) { el.innerHTML = '<p class="hint">크롬·엣지에서는 작업 폴더를 열어 파일을 자동으로 읽고 저장할 수 있어요.</p>'; return; }
  el.innerHTML = picked
    ? `<form class="card obj" id="folder-form"><div class="obj-main"><b class="obj-title">${esc(picked.dir.name)}</b><span class="obj-meta">${picked.isNew ? '이 폴더에서 처음 시작해요. 대응표를 잠글 비밀번호를 정하세요(4글자 이상). 잊으면 되돌릴 수 없어요.' : '이 폴더의 대응표를 여는 비밀번호를 넣으세요.'}</span><input type="password" id="folder-pw" placeholder="비밀번호" autocomplete="off">${picked.isNew ? ' <input type="password" id="folder-pw2" placeholder="한 번 더" autocomplete="off">' : ''}<span class="obj-meta" id="folder-msg"></span></div><span></span><div class="obj-act"><button type="button" class="link" id="folder-cancel">취소</button><button class="primary small">열기</button></div></form>`
    : '<div class="card obj"><div class="obj-main"><b class="obj-title">작업 폴더로 하기</b><span class="obj-meta">폴더에 파일을 넣으면 바로 나타나고, AI 결과를 모아 거르고 되돌려요. 결정한 것은 다음에도 기억해요. 아래에 파일을 바로 올려도 돼요.</span></div><span></span><div class="obj-act"><button class="primary small" id="folder-pick">작업 폴더 열기</button></div></div>';
  if (picked) {
    $('folder-cancel').onclick = () => { picked = null; renderFolderEntry(); };
    $('folder-form').onsubmit = e => { e.preventDefault(); enterFolder(); };
    $('folder-pw').focus();
  } else $('folder-pick').onclick = async () => {
    let dir;
    try { dir = await window.showDirectoryPicker({ mode: 'readwrite', id: 'pii-work' }); } catch { return; } // 취소
    pickFolder(dir);
  };
}
async function pickFolder(dir) {
  try { picked = { dir, ...await inspectFolder(dir) }; } catch (e) { return toast(e.message); }
  renderFolderEntry();
}
async function enterFolder() {
  const pw = $('folder-pw').value;
  if (picked.isNew && pw !== $('folder-pw2').value) { $('folder-msg').textContent = '두 비밀번호가 달라요.'; return; }
  busy(true, '폴더를 여는 중…'); await tick();
  try { folderServer = await openFolderServer(picked.dir, pw); }
  catch (e) { busy(false); $('folder-msg').textContent = e.message; return; }
  folderName = picked.dir.name; picked = null;
  BOARD = true; SEND = 'AI에게 넘기기';
  S.tags = new Map(); S.decisions = new Map(); S.roster = []; S.students = [];
  await initBoard();
}
addEventListener('dragover', e => { if (BOARD && !HOOK) e.preventDefault(); });
addEventListener('drop', e => { if (BOARD && !HOOK) { e.preventDefault(); toast('작업 폴더의 1_원본에 파일을 넣어 주세요.'); } });

// ════════════ 되돌리기: 복원키 → AI 결과 → 되돌린 파일
const keyDocs = (key, rec) => key?.docs || rec?.docs || (key?.source ? [{ name: key.source, ext: extOf(key.source) }] : []);
function openRestore({ rec = null, keyText = '', keyName = '' }) {
  S.restore = { rec, keyText: rec ? rec.key : keyText, keyName: rec ? rec.keyName : keyName, key: null, keyErr: '', file: null, out: null };
  show('restore');
  renderRestore();
}
$('back-restore').onclick = () => { S.restore = null; show('home'); renderHome(); };
function renderRestore() {
  const R = S.restore, docs = keyDocs(R.key, R.rec);
  const title = R.rec ? `${dateLabel(new Date(R.rec.created))} 작업의 복원키` : R.keyName || '복원키';
  const n = R.key ? Object.keys(R.key.entries).length : R.rec?.tagCount;
  const meta = [n != null ? `이름표 ${n}개` : '', docs.length ? `문서 ${docs.length}개` : '', R.key ? '열림' : '비밀번호로 잠겨 있어요'].filter(Boolean).join(' · ');
  const act = R.key ? '' : '<input type="password" id="r-pw" placeholder="복원키 비밀번호" autocomplete="current-password"><button class="primary small" id="r-open">열기</button>';
  $('r-key').innerHTML = `<div class="card obj key-card"><div class="obj-main"><b class="obj-title">${esc(title)}</b><span class="obj-meta">${esc(meta)}</span>${docs.length ? `<ul class="docnames">${docs.map(x => `<li>${esc(x.name)}</li>`).join('')}</ul>` : ''}</div><span class="status ${R.key ? 'ok' : ''}">${R.key ? '열림' : '잠김'}</span><div class="obj-act">${act}</div>${R.keyErr ? `<div class="obj-body"><p class="msg">${esc(R.keyErr)}</p></div>` : ''}</div>`;
  if (!R.key) {
    $('r-open').onclick = unlock;
    $('r-pw').onkeydown = e => { if (e.key === 'Enter') unlock(); };
    $('r-ai').innerHTML = ''; $('r-out').innerHTML = '';
    return;
  }
  $('r-ai').innerHTML = `<div class="card obj"><div class="obj-main"><b class="obj-title" id="r-ai-title">AI가 돌려준 파일이나 답</b><span class="obj-meta">파일을 끌어다 놓거나, 채팅 답을 아래에 붙여 넣으세요</span></div><span></span><div class="obj-act"><button class="primary small" id="r-go">되돌리기</button></div>
    <div class="obj-body ai-in">
      <label class="drop small" id="r-drop"><input type="file" id="r-file" accept="${ONLY ? '.csv,.md,.txt' : '.hwp,.hwpx,.xlsx,.csv,.docx,.odt,.pdf,.md,.txt'}"><span id="r-drop-text">AI 결과 파일을 끌어다 놓거나 눌러서 고르기</span></label>
      <textarea id="r-text" rows="5" placeholder="또는 AI가 채팅으로 답한 글을 여기에 붙여 넣기"></textarea>
      ${docs.length > 1 ? `<label class="hint">붙여 넣은 답은 어느 문서의 결과인가요? (그 문서와 같은 형식으로 만들어요) <select id="r-target">${docs.map((x, i) => `<option value="${i}">${esc(x.name)}</option>`).join('')}</select></label>` : ''}
      <p class="msg" id="r-msg"></p>
    </div></div>`;
  // 파일과 붙여 넣은 답은 둘 중 하나만: 하나를 넣으면 다른 하나는 비운다
  const pick = f => { if (!f) return; R.file = f; $('r-text').value = ''; $('r-ai-title').textContent = f.name; $('r-drop-text').textContent = '다른 파일로 바꾸기'; };
  $('r-text').oninput = () => { if (R.file && $('r-text').value) { R.file = null; $('r-file').value = ''; $('r-ai-title').textContent = 'AI가 돌려준 파일이나 답'; $('r-drop-text').textContent = 'AI 결과 파일을 끌어다 놓거나 눌러서 고르기'; } };
  $('r-file').onchange = e => pick(e.target.files[0]);
  const rd = $('r-drop');
  rd.ondragover = e => { e.preventDefault(); rd.classList.add('over'); };
  rd.ondragleave = () => rd.classList.remove('over');
  rd.ondrop = e => { e.preventDefault(); rd.classList.remove('over'); pick(e.dataTransfer.files[0]); };
  $('r-go').onclick = doRestore;
  renderRestoreOut();
}
async function unlock() {
  const R = S.restore;
  busy(true, '복원키를 여는 중…'); await tick();
  try { R.key = await E.unlockKey(R.keyText, $('r-pw').value); R.keyErr = ''; }
  catch (e) { R.keyErr = e.message; }
  busy(false); renderRestore();
}
async function doRestore() {
  const R = S.restore, text = $('r-text').value;
  $('r-msg').textContent = '';
  if (!R.file && !text.trim()) { $('r-msg').textContent = 'AI 결과 파일을 고르거나 답을 붙여 넣어 주세요.'; return; }
  const docs = keyDocs(R.key, R.rec);
  // 파일: 이름이 같은 마스킹본이 있으면 그 문서(없으면 받은 파일 형식 그대로) / 붙여 넣은 답: 고른 문서 형식으로
  const fileBase = R.file ? R.file.name.replace(/ \(\d+\)(?=\.[^.]+$)/, '') : '';
  const target = R.file ? docs.find(x => x.name === fileBase) : docs[+($('r-target')?.value || 0)];
  const base = target ? target.name.replace(/\.[^.]+$/, '').replace(/_마스킹$/, '') : '';
  busy(true, '되돌리는 중…'); await tick();
  try {
    const src = R.file ? new Uint8Array(await R.file.arrayBuffer()) : enc(text);
    const name = R.file ? R.file.name : `${base ? base + '_' : ''}AI답변.txt`;
    R.out = await E.restore(src, name, R.key.entries, { sourceName: target?.name });
    renderRestoreOut();
  } catch (e) { $('r-msg').textContent = e.message; console.warn(e); }
  busy(false);
}
function renderRestoreOut() {
  const o = S.restore.out;
  if (!o) { $('r-out').innerHTML = ''; return; }
  const ext = extOf(o.name);
  $('r-out').innerHTML = `<div class="card obj doc-card"><div class="obj-main"><b class="obj-title">${esc(o.name)}</b><span class="obj-meta">${fmtName(ext)} · 이름표 ${o.count}곳을 실제 값으로 되돌렸어요${o.converted ? ` · 처음 문서와 같은 ${FMT[o.converted]} 형식으로 만들었어요` : ''} · AI에 다시 올리지 마세요</span></div><span class="status ok">되돌림</span><div class="obj-act"><button class="primary small" id="r-dl">내려받기</button>${o.alt ? '<button class="ghost small" id="r-dl2">글로 받기</button>' : ''}</div></div>`;
  $('r-dl').onclick = () => download(o.bytes, o.name);
  if (o.alt) $('r-dl2').onclick = () => download(o.alt.bytes, o.alt.name);
}

if (ONLY) {
  $('file').accept = '.' + ONLY;
  $('drop-formats').textContent = 'csv 파일 (엑셀은 [CSV UTF-8]로 저장해서 넣기)';
  $('safe-note').textContent = '파일과 명단은 이 컴퓨터 밖으로 나가지 않아요 · 이 페이지는 인터넷으로 무엇도 보내지 못하게 막혀 있어요';
}
$('tour-btn').onclick = () => Tour.start(!$('view-doc').hidden ? 'doc' : 'home');
if (HOOK) initBoard();
else { renderHome(); setTimeout(() => { if (!S.docs.length) Tour.auto('home'); }, 600); }
window.__app = { S, E, H, Tour, pickFolder };
