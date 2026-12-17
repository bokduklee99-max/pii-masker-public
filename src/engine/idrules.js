// 번호 모양·주소 찾기. 놓치는 것보다 더 잡는 쪽을 고른다(검수 화면에서 '그대로 두기'를 고를 수 있다)
const PROVINCE = '(?:[가-힣]{1,8}(?:특별자치시|특별자치도|특별시|광역시)|[가-힣]{2,4}도|[가-힣]{2,4}시)';
const ADDRESS = new RegExp(
  `(?:${PROVINCE}\\s+)?(?:[가-힣]{1,8}[시군구]\\s+){1,3}(?:[가-힣]{1,8}[읍면]\\s+)?` +
  '(?:[가-힣0-9·]{1,15}(?:로|길)\\s*\\d+(?:-\\d+)?(?:번길\\s*\\d+(?:-\\d+)?)?|[가-힣]{1,8}(?:동|리|가)\\s*\\d+(?:-\\d+)?번지)' +
  '(?:,?\\s*\\d+동)?(?:\\s*\\d+호)?', 'g');

const RULES = [
  { rule: '주민번호', re: /(?<!\d)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\s?-\s?[1-8]\d{6}(?!\d)/g },
  { rule: '전화', re: /(?<![\d-])(?:\+82[-.\s]?1[016789]|\(?0(?:1[016789]|2|[3-6]\d|70|80|50\d)\)?)[-.\s]?\d{3,4}[-.\s]?\d{4}(?![\d-])/g },
  { rule: '이메일', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g },
  { rule: '면허', re: /(?<![\d-])\d{2}-\d{2}-\d{6}-\d{2}(?![\d-])/g },
  { rule: '사업자번호', re: /(?<![\d-])\d{3}-\d{2}-\d{5}(?![\d-])/g },
  { rule: '카드', re: /(?<![\d-])\d{4}([- ])\d{4}\1\d{4}\1\d{4}(?![\d-])/g },
  // 계좌: 붙임표로 나뉜 숫자 묶음, 숫자 10~16자리. 날짜로 시작하면 뺀다
  { rule: '계좌', re: /(?<![\d-])\d{2,6}(?:-\d{2,8}){2,3}(?![\d-])/g, ok: v => { const n = v.replace(/\D/g, '').length; return n >= 10 && n <= 16 && !/^(?:19|20)\d\d-(?:0?[1-9]|1[0-2])-/.test(v); } },
  { rule: '여권', re: /(?<![A-Za-z0-9])[MSRODG](?:\d{8}|\d{3}[A-Z]\d{4})(?![A-Za-z0-9])/g },
  { rule: '주소', re: ADDRESS },
];

// 겹치면 먼저 적은 규칙이 이긴다
export function findIds(text) {
  const hits = [];
  for (const { rule, re, ok } of RULES) {
    for (const m of text.matchAll(re)) {
      if (ok && !ok(m[0])) continue;
      const index = m.index, length = m[0].length;
      if (!hits.some(h => index < h.index + h.length && h.index < index + length)) hits.push({ rule, index, length });
    }
  }
  return hits.sort((a, b) => a.index - b.index);
}
