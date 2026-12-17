// 개인정보 찾기 규칙 — AI 없이 패턴·명단·단어 사전으로만 찾는다
import { findIds } from './idrules.js';
import { urlSpans, inSpans } from './allow.js';

export const TIER = { ID: 'id', QUASI: 'quasi', SENS: 'sens' };
export const TIER_LABEL = { id: '식별자', quasi: '준식별자', sens: '민감정보' };


const SURNAMES = new Set(('김 이 박 최 정 강 조 윤 장 임 한 오 서 신 권 황 안 송 류 유 전 홍 고 문 양 손 배 백 허 남 심 노 하 곽 성 차 주 우 구 민 진 나 지 엄 채 원 천 방 공 현 함 변 염 여 추 도 소 석 선 설 마 길 연 위 표 명 기 반 왕 금 옥 육 인 맹 제 모 탁 국 어 은 편 용 예 경 봉 사 부 피 감 음 빈 동 온 호 범 좌 팽 승 간 상 시 갈 단 견 당').split(' '));
const DOUBLE_SURNAMES = ['남궁', '황보', '제갈', '선우', '독고', '사공', '서문'];
// 성씨로 시작하지만 이름이 아닌 말
const NAME_STOP = new Set(('전체 전교 해당 다른 모든 우리 각각 담임 교과 일반 신입 재학 졸업 참가 대상 지도 관련 담당 학년 여학 남학 고등 중등 초등 상담 보건 방과 진로 정보 기간 전학 편입 이번 지난 다음 한명 한분 한반 이반 김치 오늘 내일 어제 주말 학교 학급 학부 기타 남자 여자 성실 차분 조용 정직 강한 신중 진지 원만 명랑 안전 공부 정리 정말 주변 주위 하루 나머지 도움 도우미 부모 부반 반장 회장 위원 동생 동료 친구 소수 다수 노력 이해 심화 기초 기본 장기 단기 조별 조원 모둠 방송 반대 반면 이후 이전 이상 이하 이미 이제 이렇 이런 이와 이를 이는 이가 이의 이번에 안내 명단 연락 연락처 정보 성적 기록 활동 참여 출석 결석 지각 명부 신청 동의 확인 생활 소감 이름 성명 주소 번호 사진 서명 대표 주의 유의 사항 문의 선생 선생님 학생 교사 교감 교장 보호 보호자 학부모 수행 평가 비고 반번 시간 장소 기한 제출 방법 내용 결과 계획 목적 운영 주제 과목 과제 조사 발표 토론 수업 교실 체육 미술 음악 국어 영어 수학 과학 사회 역사 도덕 기술 가정 한국 세계 동아 공통 선택 진학 취업 전형 모집 합격 성장 변화 우수 노력상 모범 표창 감사 축하 부탁 공지 알림 회신 가정 통신 통신문 가정통신').split(' '));
const TITLE_AFTER = { 학생: '학생', 군: '학생', 양: '학생', 어머니: '학생', 아버지: '학생', 보호자: '학생', 학부모: '학생', 선생님: '교사', 선생: '교사', 교사: '교사', 교감: '교사', 교장: '교사', 주무관: '교사', 님: '이름', 씨: '이름' };
const TITLE_BEFORE = { 담임: '교사', 교사: '교사', 교감: '교사', 교장: '교사', 주무관: '교사', 학생: '학생', 보호자: '이름', 학부모: '이름', 성명: '이름', 이름: '이름' };

export function looksLikeName(w) {
  if (w.length < 2 || w.length > 4) return false;
  if (NAME_STOP.has(w) || NAME_STOP.has(w.slice(0, 2))) return false;
  if (DOUBLE_SURNAMES.some(s => w.startsWith(s))) return w.length >= 3;
  return SURNAMES.has(w[0]);
}

const H = '[가-힣]';
const RE_NAME_AFTER = new RegExp(`(?<!${H})(${H}{2,4})\\s?(${Object.keys(TITLE_AFTER).sort((a, b) => b.length - a.length).join('|')})(?=$|[^가-힣]|[은는이가을를의께에도과와])`, 'g');
const RE_NAME_BEFORE = new RegExp(`(?<!${H})(${Object.keys(TITLE_BEFORE).join('|')})(?:\\s*[:：]\\s*|\\s+)(${H}{2,3})(?=$|[^가-힣]|[은는이가을를의께에도과와])`, 'g');

// 호칭이 앞뒤로 붙은 이름 (띄어쓰기가 사라진 PDF 대비): 담임최바다선생님, 학생김가람군
const RE_NAME_SANDWICH = new RegExp(`(${Object.keys(TITLE_BEFORE).join('|')})\\s*(${H}{2,3}?)\\s*(선생님|선생|교사|학생|군|양|님)`, 'g');

const RE_EXTRA_ID = [
  { re: /\b\d{1,2}\s*학년\s*\d{1,2}\s*반\s*\d{1,2}\s*번/g, cat: '반번호' },
  { re: /(?<![\d학년\s])\b\d{1,2}\s*반\s*\d{1,2}\s*번/g, cat: '반번호' },
  { re: /(?<=학번\s*[:：]?\s*)\d{4,10}\b/g, cat: '학번' },
  { re: /(?<=생년월일\s*[:：]?\s*)\d{2,4}[.\-/년 ]\s*\d{1,2}[.\-/월 ]\s*\d{1,2}일?/g, cat: '생년월일' },
];

// 준식별자: 장소·가족 생업·눈에 띄는 역할
const PLACE_SUFFIX = ['초등학교', '중학교', '고등학교', '유치원', '어린이집', '아파트', '빌라', '오피스텔', '시장', '교회', '성당', '사찰', '학원', '공원', '마을', '타운', '마트', '센터', '도서관', '복지관'];
const PLACE_GENERIC = { 초등학교: '한 학교', 중학교: '한 학교', 고등학교: '한 학교', 유치원: '한 유치원', 어린이집: '한 어린이집', 아파트: '사는 아파트', 빌라: '사는 집', 오피스텔: '사는 집', 시장: '동네 시장', 교회: '종교 시설', 성당: '종교 시설', 사찰: '종교 시설', 학원: '다니는 학원', 공원: '동네 공원', 마을: '동네', 타운: '동네', 마트: '동네 가게', 센터: '한 기관', 도서관: '동네 도서관', 복지관: '한 기관' };
const RE_PLACE = new RegExp(`(?<![가-힣])(${H}{1,8}(${PLACE_SUFFIX.join('|')}))(?=$|[^가-힣]|[은는이가을를의에로과와도])`, 'g');
const GENERIC_PLACE_WORDS = new Set(['초등학교', '중학교', '고등학교', '유치원', '어린이집', '아파트', '시장', '교회', '성당', '학원', '공원', '마을', '마트', '센터', '도서관', '복지관', '우리학교', '동네시장', '전통시장', '재래시장', '학교', '본교']);
const FAMILY = '외할머니|외할아버지|할머니|할아버지|어머니|아버지|엄마|아빠|이모|삼촌|고모|외삼촌|큰아버지|작은아버지|형|누나|언니|오빠|부모님|가족';
const WORKPLACE = '반찬가게|가게|식당|음식점|회사|공장|농장|과수원|사업|직장|미용실|세탁소|편의점|약국|병원|가게일|장사';
const RE_FAMILY_WORK = new RegExp(`(?:${FAMILY})[가-힣\\s]{0,10}?(?:${WORKPLACE})`, 'g');
const RE_ROLE = /(?:전교\s?(?:회장|부회장)|학생회장|(?:축구|야구|농구|배구|육상|수영|합창|밴드|방송)부\s?(?:주장|부장)|반장|부반장)/g;

// 민감정보: 건강·가정사·학대 등 (법 제23조 민감정보와 그에 가까운 것)
const SENS_WORDS = ['입원', '병원', '치료', '진단', '수술', '투약', '복용', '처방', '정신과', '심리치료', '우울', '불안장애', '공황', 'ADHD', '자폐', '틱장애', '장애', '질환', '질병', '알레르기', '아토피', '천식', '당뇨', '뇌전증', '발작', '이혼', '별거', '재혼', '한부모', '조손', '가정폭력', '학대', '방임', '자해', '자살', '극단적', '상담센터', 'Wee', '위클래스', '기초수급', '수급자', '차상위', '성폭력', '임신', '소년원', '보호관찰', '가출'];
const RE_SENS_WORD = new RegExp(SENS_WORDS.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g');

// 성 없이 이름만 부르는 경우(학생 글에 흔함): "나래랑", "가람이가", "지환이와"
// 명단·이름 열에 있는 사람의 이름(성 뺀 두 글자)을 받아, 이름 뒤에 부르는 말·조사가 붙은 곳만 찾는다
// 반환: Map(이름 → 성까지 붙은 이름, 같은 이름이 둘 이상이면 null)
// 성을 뺀 두 글자 이름(없으면 null): 김가람 → 가람, 남궁민수 → 민수
export function givenOfName(n) {
  const w = String(n || '').trim();
  if (!/^[가-힣]{3,4}$/.test(w)) return null;
  const ds = DOUBLE_SURNAMES.find(d => w.startsWith(d));
  const g = ds ? w.slice(ds.length) : w.length === 3 && SURNAMES.has(w[0]) ? w.slice(1) : null;
  return g && g.length === 2 && !NAME_STOP.has(g) ? g : null;
}
export function givenNames(names) {
  const out = new Map();
  for (const n of names) {
    const w = String(n || '').trim(), g = givenOfName(w);
    if (!g) continue;
    out.set(g, out.has(g) && out.get(g) !== w ? null : w);
  }
  return out;
}
export const GIVEN_TAIL = '(?:이(?:가|는|랑|와|도|를|의|에게|한테|하고|네|나|도)?|가|는|랑|와|과|도|를|을|의|에게|한테|하고|네|야|아|씨|님)?';

// 열 머리글로 알아보는 칸
const HEADER_RULES = [
  { re: /^(이름|성명|성\s명|학생명|학생\s?이름|학생\s?성명|아동명)$/, cat: '학생', tier: TIER.ID, spread: true },
  { re: /(교사|교원|담임|선생님)\s?(이름|성명|명)?$/, cat: '교사', tier: TIER.ID, spread: true },
  { re: /^(보호자|학부모|부모)\s?(이름|성명|명)?$/, cat: '이름', tier: TIER.ID, spread: true },
  { re: /학번|수험번호/, cat: '학번', tier: TIER.ID, spread: true },
  { re: /연락처|전화|휴대폰|핸드폰|휴대전화/, cat: '전화', tier: TIER.ID, spread: true },
  { re: /주민/, cat: '주민번호', tier: TIER.ID, spread: true },
  { re: /이메일|메일|e-?mail/i, cat: '이메일', tier: TIER.ID, spread: true },
  { re: /주소|거주지/, cat: '주소', tier: TIER.ID, spread: true },
  { re: /생년월일|생일/, cat: '생년월일', tier: TIER.ID, spread: true },
  { re: /^(출석\s?)?번호$/, cat: '번호', tier: TIER.ID, spread: false },
];
export function headerRule(header) {
  // 학교 서식은 '이 름', '연 락 처'처럼 글자 사이를 띄우기도 해서 띄어쓰기를 빼고 본다
  const h = String(header || '').replace(/\s+/g, '');
  if (!h || h.length > 20) return null;
  return HEADER_RULES.find(r => r.re.test(h)) || null;
}

// 글 한 덩어리에서 찾기. 반환: [{start,end,value,tier,category,spread,suggest,source}]
// 이름·학번 열 안에 있어도 개인정보가 아닌 칸 (합계 줄·빈칸 표시 등)
export const LABEL_WORDS = new Set('평균 합계 계 총계 소계 총점 총합 최고 최저 최고점 최저점 인원 인원수 순위 등급 표준편차 중앙값 비고 없음 해당없음 미정 결시 결석 미응시 응시자 학년평균 반평균 전체평균 - -- ※'.split(' '));
// allow: 가리지 않을 말(역사 인물·용어 등, allow.js). rosterOnly: 사람이 '건너뛰기'로 정한 열 — 명단 이름만 본다
export function detect(text, opts = {}) {
  const hits = detectRaw(text, opts);
  const { allow = null } = opts;
  const urls = urlSpans(text);
  if (!allow && !urls.length) return hits;
  return hits.filter(h => {
    if (h.source === '열 머리글' || h.tier === TIER.SENS) return true;
    if (urls.length && h.category !== '이메일' && inSpans(urls, h.start, h.end)) return false;
    if (!allow) return true;
    if (h.source !== '명단' && allow.has(h.value)) return false; // 명단 학생은 역사 인물과 이름이 같아도 가린다
    return !allow.covers(text, h.start, h.end);                  // 더 긴 낱말 속: '황국신민서사'의 '신민서'
  });
}
function detectRaw(text, { roster = [], given = [], header = null, idOnly = false, rosterOnly = false } = {}) {
  const hits = [];
  const add = (start, end, tier, category, source, extra = {}) => {
    const value = text.slice(start, end);
    if (!value.trim()) return;
    hits.push({ start, end, value, tier, category, source, spread: true, ...extra });
  };
  if (!text) return hits;

  // 1) 열 머리글: 칸 전체가 식별자
  const hr = header && headerRule(header);
  if (hr && text.trim() && !LABEL_WORDS.has(text.trim().replace(/\s+/g, ''))) {
    const s = text.indexOf(text.trim());
    add(s, s + text.trim().length, hr.tier, hr.cat, '열 머리글', { spread: hr.spread });
  }
  // 2) 명단
  for (const n of roster) {
    if (!n) continue;
    let i = text.indexOf(n);
    while (i >= 0) { add(i, i + n.length, TIER.ID, '학생', '명단'); i = text.indexOf(n, i + n.length); }
  }
  if (rosterOnly) return hits;
  // 2-1) 성 없이 부른 이름
  if (given.length) {
    const re = new RegExp(`(?<![가-힣])(${given.map(g => g.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?=${GIVEN_TAIL}(?![가-힣]))`, 'g');
    for (const m of text.matchAll(re)) add(m.index, m.index + m[1].length, TIER.ID, '이름', '이름만(명단)');
  }
  // 3) 번호 모양 + 주소
  for (const h of findIds(text)) add(h.index, h.index + h.length, TIER.ID, h.rule, '번호 모양');
  for (const { re, cat } of RE_EXTRA_ID) for (const m of text.matchAll(re)) add(m.index, m.index + m[0].length, TIER.ID, cat, '번호 모양');
  // 4) 이름 후보 (호칭 앞뒤)
  for (const m of text.matchAll(RE_NAME_AFTER)) {
    const w = m[1];
    if (looksLikeName(w)) add(m.index, m.index + w.length, TIER.ID, TITLE_AFTER[m[2]], '이름 후보');
  }
  for (const m of text.matchAll(RE_NAME_BEFORE)) {
    const w = m[2], s = m.index + m[0].length - w.length;
    if (looksLikeName(w)) add(s, s + w.length, TIER.ID, TITLE_BEFORE[m[1]], '이름 후보');
  }
  for (const m of text.matchAll(RE_NAME_SANDWICH)) {
    const w = m[2], s = m.index + m[0].indexOf(w, m[1].length);
    if (looksLikeName(w)) add(s, s + w.length, TIER.ID, TITLE_AFTER[m[3]] || TITLE_BEFORE[m[1]], '이름 후보');
  }
  if (idOnly) return hits;

  // 5) 준식별자
  for (const m of text.matchAll(RE_PLACE)) {
    const v = m[1].trim(), suf = m[2];
    if (GENERIC_PLACE_WORDS.has(v.replace(/\s/g, '')) || v === suf) continue;
    const s = m.index + m[1].indexOf(v);
    add(s, s + v.length, TIER.QUASI, '장소', '장소 이름', { suggest: PLACE_GENERIC[suf] || '한 장소' });
  }
  for (const m of text.matchAll(RE_FAMILY_WORK)) add(m.index, m.index + m[0].length, TIER.QUASI, '가족', '가족 이야기', { suggest: /가게$/.test(m[0]) ? '가족 가게' : '가족 일터' });
  for (const m of text.matchAll(RE_ROLE)) add(m.index, m.index + m[0].length, TIER.QUASI, '역할', '눈에 띄는 역할', { suggest: '학급 활동' });

  // 6) 민감정보: 단어가 든 문장 전체
  const sentences = [];
  for (const m of text.matchAll(/[^.!?\n。]+[.!?。]?/g)) if (m[0].trim()) sentences.push({ start: m.index, end: m.index + m[0].length });
  for (const sen of sentences) {
    const chunk = text.slice(sen.start, sen.end);
    if (!RE_SENS_WORD.test(chunk)) { RE_SENS_WORD.lastIndex = 0; continue; }
    RE_SENS_WORD.lastIndex = 0;
    const lead = (chunk.match(/^[\s\-·•○□ㅇ※*]+/) || [''])[0].length, tail = chunk.length - chunk.trimEnd().length;
    add(sen.start + lead, sen.end - tail, TIER.SENS, '민감', '민감 단어', { spread: false });
  }
  return hits;
}

// 같은 값이 다른 종류로 여러 번 잡히면 하나로: 명단·열 머리글 > 번호 모양 > 이름 후보
const SOURCE_RANK = { 명단: 0, '열 머리글': 1, '이름만(명단)': 2, '번호 모양': 2, '이름 후보': 3, 직접: 0 };
export function betterHit(a, b) {
  if (!a) return b;
  const ra = SOURCE_RANK[a.source] ?? 5, rb = SOURCE_RANK[b.source] ?? 5;
  return rb < ra ? b : a;
}
