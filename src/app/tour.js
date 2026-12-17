// 처음 쓰는 사람을 위한 안내: 눌러야 할 곳에 빛나는 테두리와 움직이는 손가락·말풍선을 차례로 보여 준다.
// 화면 모양만 바꾸고 파일·명단 값은 만지지 않는다. 처음 한 번만 자동으로 뜨고, 위쪽 [사용 안내]로 다시 본다.
const KEY = 'pii-tour-v1';
const TOURS = {
  home: [
    { sel: '#roster-card', title: '① 먼저 학생 명단', text: '반 학생 이름을 넣으면 이름을 더 정확히 찾아요. 명렬표 파일을 고르거나 직접 적어 [적용]을 누르세요.', side: 'left' },
    { sel: '#drop', title: '② 여기에 파일 넣기', text: '가릴 파일을 이 칸에 끌어다 놓거나, 눌러서 고르세요. 여러 개를 한꺼번에 넣어도 돼요.', side: 'bottom' },
    { sel: '#key-drop', title: '③ AI 답을 받은 뒤에는', text: '나중에 AI가 준 답의 이름표를 실제 이름으로 되돌릴 때 이곳을 써요. 지금은 건너뛰어도 돼요.', side: 'left' },
    { sel: '#safe-note', title: '안심하세요', text: '파일과 명단은 이 컴퓨터 밖으로 나가지 않아요. 인터넷으로 보내지 못하게 막혀 있어요.', side: 'bottom' },
  ],
  doc: [
    { sel: '#doc', title: '① 원래 문서', text: '색칠된 곳이 찾은 개인정보예요. 빠진 곳은 글을 마우스로 끌어 골라 더할 수 있어요.', side: 'right' },
    { sel: '#items', title: '② 찾은 항목', text: '항목을 누르면 문서의 그 자리로 가요. 바꿀 방법을 고르고 체크해 두세요.', side: 'left' },
    { sel: '[data-all]:not([disabled])', title: '③ 맞으면 [모두 확인]', text: '위에서부터 읽어 보고 맞으면 눌러요. 아닌 항목만 따로 처리 방법을 바꾸세요.', side: 'left' },
    { sel: '#bar-cta', title: '④ 마지막 검문', text: '다 확인하면 이 단추로 바꾸고 한 번 더 검사해요. 통과해야 내려받을 수 있어요.', side: 'top' },
  ],
};

const done = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
const mark = name => { try { localStorage.setItem(KEY, JSON.stringify({ ...done(), [name]: 1 })); } catch {} };
const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

let root = null, off = null;
export function stop() { off?.(); off = null; root?.remove(); root = null; }

export function start(name, { force = true } = {}) {
  if (!force && done()[name]) return false;
  const steps = (TOURS[name] || []).filter(s => { const e = document.querySelector(s.sel); return e && e.offsetParent !== null; });
  if (!steps.length) return false;
  stop();
  let i = 0;
  root = document.createElement('div');
  root.className = 'tour';
  root.innerHTML = '<div class="tour-dim"></div><div class="tour-ring"></div><div class="tour-hand" aria-hidden="true">👆</div><div class="tour-tip" role="dialog" aria-live="polite"></div>';
  document.body.appendChild(root);
  const ring = root.querySelector('.tour-ring'), hand = root.querySelector('.tour-hand'), tip = root.querySelector('.tour-tip');
  if (reduce()) root.classList.add('still');

  const close = remember => { if (remember) mark(name); stop(); };
  function place() {
    const s = steps[i], el = document.querySelector(s.sel);
    if (!el) return close(false);
    const r = el.getBoundingClientRect(), p = 8;
    Object.assign(ring.style, { left: r.left - p + 'px', top: r.top - p + 'px', width: r.width + p * 2 + 'px', height: r.height + p * 2 + 'px' });
    const tw = Math.min(340, innerWidth - 24);
    tip.style.width = tw + 'px';
    const th = tip.offsetHeight;
    let x, y, side = s.side;
    const fit = { bottom: r.bottom + p + 54 + th < innerHeight, top: r.top - p - 54 - th > 0, left: r.left - p - 20 - tw > 0, right: r.right + p + 20 + tw < innerWidth };
    if (!fit[side]) side = ['bottom', 'top', 'left', 'right'].find(k => fit[k]) || 'bottom';
    if (side === 'bottom') { x = r.left + r.width / 2 - tw / 2; y = r.bottom + p + 54; }
    else if (side === 'top') { x = r.left + r.width / 2 - tw / 2; y = r.top - p - 54 - th; }
    else if (side === 'left') { x = r.left - p - 20 - tw; y = r.top + Math.min(r.height / 2, 120) - th / 2; }
    else { x = r.right + p + 20 + tw > innerWidth ? innerWidth - tw - 12 : r.right + p + 20; y = r.top + Math.min(r.height / 2, 120) - th / 2; }
    x = Math.max(12, Math.min(innerWidth - tw - 12, x)); y = Math.max(12, Math.min(innerHeight - th - 12, y));
    Object.assign(tip.style, { left: x + 'px', top: y + 'px' });
    // 손가락: 눌러야 할 곳을 향해 위아래(또는 옆)로 움직인다
    hand.dataset.side = side;
    const hx = side === 'left' ? r.left - p - 40 : side === 'right' ? r.right + p + 4 : r.left + r.width / 2 - 16;
    const hy = side === 'bottom' ? r.bottom + p + 2 : side === 'top' ? r.top - p - 42 : r.top + Math.min(r.height / 2, 120) - 18;
    Object.assign(hand.style, { left: hx + 'px', top: hy + 'px' });
  }
  function render() {
    const s = steps[i], last = i === steps.length - 1;
    tip.innerHTML = `<div class="tour-n">${i + 1} / ${steps.length}</div><b>${s.title}</b><p>${s.text}</p>
      <div class="tour-btns"><button class="tour-skip" data-act="skip">그만 보기</button>${i ? '<button class="tour-back" data-act="back">이전</button>' : ''}<button class="tour-next" data-act="next">${last ? '시작하기' : '다음'}</button></div>`;
    tip.classList.remove('in'); void tip.offsetWidth; tip.classList.add('in');
    document.querySelector(s.sel)?.scrollIntoView({ block: 'center', behavior: 'instant' });
    place();
    tip.querySelector('.tour-next').focus({ preventScroll: true });
  }
  tip.onclick = e => {
    const a = e.target.closest('[data-act]')?.dataset.act;
    if (a === 'skip') close(true);
    else if (a === 'back') { i--; render(); }
    else if (a === 'next') { if (i === steps.length - 1) close(true); else { i++; render(); } }
  };
  root.querySelector('.tour-dim').onclick = () => close(true);
  const key = e => { if (e.key === 'Escape') close(true); else if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); tip.querySelector('.tour-next')?.click(); } else if (e.key === 'ArrowLeft') tip.querySelector('.tour-back')?.click(); };
  const re = () => place();
  document.addEventListener('keydown', key); addEventListener('resize', re);
  off = () => { document.removeEventListener('keydown', key); removeEventListener('resize', re); };
  render();
  return true;
}

// 처음 한 번만 자동으로. 자동 시험(webdriver)이나 ?tour=0 이면 뜨지 않는다.
export function auto(name) {
  if (navigator.webdriver || /[?&]tour=0\b/.test(location.search)) return false;
  return start(name, { force: false });
}
