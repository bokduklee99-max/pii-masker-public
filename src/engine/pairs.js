// 명렬표처럼 '번호 | 바로 오른쪽 이름'인 칸 짝 찾기 (엑셀)
import { looksLikeName, LABEL_WORDS } from './rules.js';

const colNum = s => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
const colName = n => { let s = ''; while (n) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };

// 반환: [{ num: 번호 칸, who: 이름 칸, name }]
export function numberNamePairs(segments, roster = []) {
  const cells = segments.filter(s => s.ref?.cell);
  const at = new Map(cells.map(s => [`${s.ref.sheet}!${s.ref.cell}`, s]));
  const byCol = new Map();
  for (const num of cells) {
    if (!/^\d{1,5}$/.test(num.text.trim())) continue;
    const [, col, row] = num.ref.cell.match(/^([A-Z]+)(\d+)$/) || [];
    if (!col) continue;
    const who = at.get(`${num.ref.sheet}!${colName(colNum(col) + 1)}${row}`);
    const name = who?.text.trim(), flat = name?.replace(/\s/g, '');
    if (!flat || !/^[가-힣]{2,5}$/.test(flat) || LABEL_WORDS.has(flat)) continue;
    const k = `${num.ref.sheet}!${col}`;
    if (!byCol.has(k)) byCol.set(k, []);
    byCol.get(k).push({ num, who, name });
  }
  // 우연히 숫자 옆에 글이 온 것과 구별: 같은 열에서 이름처럼 생긴 짝이 세 번 이상일 때만
  return [...byCol.values()].filter(list => list.filter(p => roster.includes(p.name) || looksLikeName(p.name.replace(/\s/g, ''))).length >= 3).flat();
}
