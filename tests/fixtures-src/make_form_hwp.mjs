// 학교 서식 모양 가짜 한글 파일: 왼쪽 칸이 제목인 표, 맨 위 제목 줄이 있는 표, 글자 사이를 띄운 제목, 쌍점 뒤 붙여 쓴 이름
// 실행: node tests/fixtures-src/make_form_hwp.mjs → tests/가짜데이터/상담서식.hwp
import { writeFileSync } from 'node:fs';
import { textToFormat } from '../../src/engine/formats/fromtext.js';
import { openDoc } from '../../src/engine/formats/rhwp.js';
const md = `# 학생 상담 기록부

| 성 명 | 한소율 | 학 번 | 20315 |
| --- | --- | --- | --- |
| 연 락 처 | 010-2468-1357 | 보호자 성명 | 한도윤 |
| 주 소 | 가짜시 나무구 별빛로 12 | 생년월일 | 2009.03.14 |

## 상담 대상 목록

| 2학년 3반 상담 대상 | | |
| --- | --- | --- |
| 번호 | 이  름 | 상담일 |
| 4 | 문채원 | 11/20 |
| 9 | 백지호 | 11/21 |

상담 교사:윤서진
`;
const doc = await openDoc(await textToFormat(md, 'hwpx'));
writeFileSync(new URL('../가짜데이터/상담서식.hwp', import.meta.url), doc.exportHwp());
console.log('ok');
