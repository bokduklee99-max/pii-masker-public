// 이음 오피스의 한글 엔진(rhwp WASM) 올리기. 브라우저는 파일 안에 넣은 wasm, Node 는 vendor 의 파일을 쓴다
import init, { HwpDocument } from '../../../vendor/rhwp-core/rhwp.js';

let loading = null;

// 엔진이 글자 폭을 물어보는 함수. 화면에서는 캔버스, 그 밖에서는 어림값
function measure() {
  if (globalThis.measureTextWidth) return;
  const ctx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  globalThis.measureTextWidth = (font, text) => {
    if (!ctx) return text.length * 10;
    ctx.font = font;
    return ctx.measureText(text).width;
  };
}

async function load() {
  measure();
  const wasm = globalThis.__rhwpWasm
    ? await globalThis.__rhwpWasm()
    : (await import('node:fs')).readFileSync(new URL('../../../vendor/rhwp-core/rhwp_bg.wasm', import.meta.url));
  await init({ module_or_path: wasm });
}

export async function openDoc(bytes) {
  loading ||= load().catch(e => { loading = null; throw e; });
  await loading;
  if (!bytes) { const d = HwpDocument.createEmpty(); d.createBlankDocument(); return d; }
  try {
    return new HwpDocument(new Uint8Array(bytes)); // 복사본: 엔진이 받은 버퍼를 건드릴 수 있다
  } catch (e) {
    const m = String(e?.message || e);
    throw new Error(/암호|password/i.test(m) ? '암호가 걸린 한글 문서는 읽지 못해요.' : `한글 문서를 읽지 못했어요: ${m.slice(0, 200)}`);
  }
}
