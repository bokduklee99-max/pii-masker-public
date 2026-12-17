// 지난 작업 기록 — 이 컴퓨터의 브라우저 저장소에만 둔다.
// 남기는 것: 날짜, 마스킹본 이름(이름표로 바뀐 이름), 형식, 개수, 비밀번호로 잠긴 복원키.
// 원본·명단·실제 값(잠기지 않은 것)은 남기지 않는다.
const KEY = 'pii-masker-history-v1';
const FORMAT = 'pii-masker-history';

export function available() {
  try { localStorage.setItem(KEY + '-t', '1'); localStorage.removeItem(KEY + '-t'); return true; } catch { return false; }
}
export function list() {
  try { const a = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(a) ? a.sort((x, y) => (y.created > x.created ? 1 : -1)) : []; } catch { return []; }
}
function save(arr) { localStorage.setItem(KEY, JSON.stringify(arr)); }
export function add(rec) { const a = list().filter(r => r.id !== rec.id); a.push(rec); save(a); }
export function remove(id) { save(list().filter(r => r.id !== id)); }
export function get(id) { return list().find(r => r.id === id) || null; }

// 백업 파일: 잠긴 복원키가 들어 있으므로 AI에 올리지 않는다
export function exportText() {
  return JSON.stringify({ format: FORMAT, v: 1, note: '개인정보 마스킹 작업 기록 백업입니다. 복원키(비밀번호로 잠김)가 들어 있으니 AI에 올리지 마세요.', saved: new Date().toISOString(), records: list() }, null, 1);
}
export function importText(text) {
  let o;
  try { o = JSON.parse(text); } catch { throw new Error('작업 기록 백업 파일이 아니에요.'); }
  if (o?.format !== FORMAT || !Array.isArray(o.records)) throw new Error('작업 기록 백업 파일이 아니에요.');
  const have = new Map(list().map(r => [r.id, r]));
  let added = 0;
  for (const r of o.records) {
    if (!r?.id || typeof r.key !== 'string' || !Array.isArray(r.docs)) continue;
    if (!have.has(r.id)) added++;
    have.set(r.id, r);
  }
  save([...have.values()]);
  return added;
}
