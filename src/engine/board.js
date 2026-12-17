// 작업판 공통 규칙: 훅 서버(src/hook/sync.mjs)와 웹판 폴더 모드(src/app/folder.js)가 같이 쓴다
export const DIRS = { roster: '0_명단', source: '1_원본', ai: '2_AI용', result: '3_AI결과', final: '4_완성본' };
export const extOf = n => n.toLowerCase().split('.').pop();
export const stemOf = n => n.replace(/\.[^.]+$/, '');
const baseOf = p => p.split('/').pop();
export const aliasOf = (n, ext) => `문서${String(n).padStart(2, '0')}.${ext}`;

// 마스킹본 이름은 번호 이름만 (파일 이름에도 개인정보가 들어갈 수 있다)
export const isOutputName = (name, n) => typeof name === 'string' && new RegExp(`^문서${String(n).padStart(2, '0')}[^\\\\/:]*_마스킹\\.(hwpx|xlsx|odt|csv|md|txt)$`).test(name);

// 결과 이름 → 완성본 이름: 문서NN(_마스킹)을 원본 이름으로 바꾸고 _완성을 붙인다
export function finalNameOf(key, name, ext = extOf(name)) {
  let stem = stemOf(name);
  const m = stem.match(/문서(\d{2,})(_마스킹)?/);
  const doc = m && Object.entries(key.files).find(([, r]) => r.n === Number(m[1]));
  stem = doc ? stem.replace(m[0], () => stemOf(baseOf(doc[0]))) : stem.replace(/_마스킹$/, '');
  return `${stem}_완성.${ext}`;
}
export const docOfResult = (key, name) => {
  const m = name.match(/문서(\d{2,})/);
  return m && Object.entries(key.files).find(([, r]) => r.n === Number(m[1]))?.[0] || null;
};

// 결정 장부로 받을 것만 거른다: { 열쇠: { action, suggest? } }
const ACTIONS = new Set(['tag', 'generic', 'keep', 'skip', 'find']);
export function cleanDecisions(d) {
  const out = {};
  if (!d || typeof d !== 'object' || Array.isArray(d)) return out;
  for (const [k, v] of Object.entries(d)) {
    if (k.length > 500 || !v || !ACTIONS.has(v.action)) continue;
    out[k] = { action: v.action, ...(typeof v.suggest === 'string' && v.suggest && { suggest: v.suggest.slice(0, 200) }) };
  }
  return out;
}

// 화면이 그리는 AI 결과 항목
export function resultRows(key, results, finals) {
  return results.map(({ name, mtime }) => {
    const ext = extOf(name);
    const want = [finalNameOf(key, name, ext), ...(ext === 'hwp' ? [finalNameOf(key, name, 'hwpx')] : [])];
    return { name, doc: docOfResult(key, name), restored: want.some(f => finals.includes(f)), mtime };
  });
}
