// 가짜 데이터로 찾기 결과 훑어보기 (가짜 값이라 출력해도 됨)
import { readFileSync } from 'node:fs';
import * as E from '../src/engine/index.js';
const roster = ['김가람', '이나래', '박다온'];
for (const f of process.argv.slice(2)) {
  const job = await E.analyze(readFileSync(f), f.split('/').pop(), { roster });
  console.log('==', f, '조각', job.doc.segments.length);
  for (const it of E.itemList(job)) console.log(' ', it.tier, it.category, JSON.stringify(it.value), '×' + it.occ.length, it.source, it.suggest || '');
  for (const it of E.itemList(job)) it.reviewed = true;
  const r = await E.apply(job);
  console.log('  →', r.name, r.bytes.length, 'bytes / 검문', r.gate.ok ? '통과' : JSON.stringify(r.gate.problems), '/ 경고', r.warnings.length);
  const back = await E.restore(r.bytes, r.name, r.entries);
  console.log('  복원', back.name, back.count);
}
