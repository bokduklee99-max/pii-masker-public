import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openHwpx, applyHwpx, restoreHwpx } from '../src/engine/formats/hwpx.js';

test('한글: 두 칸짜리 글자 뒤의 자리도 정확히 바꾸고 되돌린다', async () => {
  const doc = await openHwpx(readFileSync(new URL('./가짜데이터/가정통신문.hwp', import.meta.url)), 'a.hwp');
  const s = doc.segments.find(x => !x.readOnly && x.text.length > 5);
  const one = await applyHwpx(doc, new Map([[s.id, [{ start: 0, end: s.text.length, text: '😀😀 김가람 끝' }]]]), []);
  const again = await openHwpx(one.bytes, 'b.hwpx');
  const t = again.segments.find(x => x.text.startsWith('😀'));
  const at = t.text.indexOf('김가람');
  const two = await applyHwpx(again, new Map([[t.id, [{ start: at, end: at + 3, text: '[학생_ABC]' }]]]), []);
  assert.ok(two.markdown.includes('😀😀 [학생_ABC] 끝'));
  const back = await restoreHwpx(two.bytes, 'b.hwpx', x => ({ text: x.split('[학생_ABC]').join('김가람') }), [['[학생_ABC]', '김가람']]);
  const last = await openHwpx(back.bytes, 'c.hwpx');
  assert.ok(last.segments.some(x => x.text.includes('😀😀 김가람 끝')));
});
