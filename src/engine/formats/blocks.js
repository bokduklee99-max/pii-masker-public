// 문서 블록(문단·표) ↔ 검수용 조각(segment)·화면 모델
// 조각 ref.path 는 블록 트리 안의 위치(배열 경로)
import { headerRule } from '../rules.js';

// 표 칸마다 무슨 칸인지(제목) 정한다. 학교 서식은 세 가지가 섞여 있다
//  ① 왼쪽 칸이 제목: | 성 명 | 김가람 | 학 번 | 20301 |  ② 위쪽 줄이 제목(맨 위에 표 제목 줄이 있을 수 있음)  ③ 칸 자체가 제목
const isLabel = c => !!(c && headerRule(c.text));
export function cellHeaders(cells) {
  // 같은 열에 제목 칸이 두 줄 이상 있거나 한 줄짜리 표면 왼쪽 칸 제목(①), 아니면 윗줄 제목(②)
  const width = Math.max(0, ...cells.map(row => (row || []).length));
  const sideways = cells.length === 1 || Array.from({ length: width }, (_, col) => cells.filter(row => isLabel(row?.[col])).length).some(n => n >= 2);
  let headRow = cells.slice(0, 5).findIndex(row => (row || []).some(isLabel));
  if (headRow < 0) headRow = 0;
  const top = (cells[headRow] || []).map(c => c?.text ?? '');
  return cells.map((row, r) => (row || []).map((c, col) => {
    if (!c || isLabel(c)) return null;
    if (sideways) {
      for (let k = col - 1; k >= 0; k--) { const l = row[k]; if (!l || !l.text.trim()) continue; return isLabel(l) ? l.text : null; }
      return null;
    }
    return r > headRow ? top[col] || null : null;
  }));
}

export function getAt(root, path) { return path.reduce((o, k) => (o == null ? o : o[k]), root); }
export function setAt(root, path, v) { const p = [...path]; const last = p.pop(); getAt(root, p)[last] = v; }

// blocks → { segments, view }. opts.topLevelRef(i) 로 한글처럼 최상위 블록 번호가 필요한 형식을 지원
export function blocksToSegments(blocks, { idPrefix = 's', readOnly = () => false } = {}) {
  const segments = [], view = [];
  let n = 0;
  const seg = (text, ref, extra = {}) => {
    const s = { id: `${idPrefix}${n++}`, text: String(text ?? ''), ref, ...extra };
    segments.push(s);
    return s.id;
  };
  const walk = (list, base, top) => {
    list.forEach((b, i) => {
      const path = [...base, i];
      const topIndex = top ?? i;
      if (b.type === 'table' && b.table) {
        const t = b.table;
        const heads = cellHeaders(t.cells);
        const rows = t.cells.map((row, r) => row.map((c, col) => {
          if (!c) return null;
          return seg(c.text, { path: [...path, 'table', 'cells', r, col, 'text'], blockIndex: topIndex, row: r, col, top: top == null },
            { header: heads[r][col], readOnly: top != null || readOnly(topIndex, r, col) });
        }));
        view.push({ type: 'table', rows, caption: t.caption });
      } else if (typeof b.text === 'string' && b.text.length) {
        const id = seg(b.text, { path: [...path, 'text'], blockIndex: topIndex, top: top == null }, { readOnly: top != null || readOnly(topIndex) });
        view.push({ type: b.type === 'heading' ? 'h' : 'p', level: b.level, seg: id });
      }
      if (typeof b.footnoteText === 'string' && b.footnoteText) {
        const id = seg(b.footnoteText, { path: [...path, 'footnoteText'], blockIndex: topIndex }, { readOnly: true });
        view.push({ type: 'p', note: '각주', seg: id });
      }
      if (Array.isArray(b.children) && b.children.length) walk(b.children, [...path, 'children'], topIndex);
    });
  };
  walk(blocks, [], null);
  return { segments, view };
}

export function blocksToMarkdown(blocks) {
  const cell = c => String(c?.text ?? '').replace(/\n/g, ' ').replace(/\|/g, '\\|');
  return blocks.map(b => {
    if (b.type !== 'table') return b.text;
    const rows = b.table.cells.map(r => '| ' + r.map(cell).join(' | ') + ' |');
    return [rows[0], '|' + ' --- |'.repeat(b.table.cells[0].length), ...rows.slice(1)].join('\n');
  }).join('\n\n');
}
