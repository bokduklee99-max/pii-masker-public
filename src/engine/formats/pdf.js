// PDF 읽기: 이음 오피스와 같은 pdf.js. 결과는 글(md)로만 내보낸다
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as worker from 'pdfjs-dist/legacy/build/pdf.worker.mjs';

// 파일 하나로 묶은 화면에서는 워커 파일을 따로 띄울 수 없어 같은 곳에서 돌린다
globalThis.pdfjsWorker ||= worker;

// 한글 PDF 에 필요한 글자 대응표(CMap): 화면은 파일 안에 넣은 것, Node 는 패키지의 파일
class Data {
  async fetch({ kind, filename }) {
    if (kind !== 'cMapUrl') throw new Error('쓰지 않는 자료');
    const inside = globalThis.__cmaps?.[filename];
    if (inside) return Uint8Array.from(atob(inside), c => c.charCodeAt(0));
    const { readFileSync } = await import('node:fs');
    const { createRequire } = await import('node:module');
    const at = createRequire(import.meta.url).resolve('pdfjs-dist/package.json').replace(/package\.json$/, 'cmaps/');
    return new Uint8Array(readFileSync(at + filename));
  }
}

// 한 쪽의 글 조각 → 줄 → 문단
function paragraphs(items) {
  const lines = [];
  for (const it of items) {
    if (!it.str) continue;
    const x = it.transform[4], y = it.transform[5], h = it.height || Math.abs(it.transform[3]) || 10;
    let line = lines.find(l => Math.abs(l.y - y) < h * 0.5);
    if (!line) lines.push(line = { y, h, parts: [] });
    line.parts.push({ x, w: it.width, s: it.str });
  }
  lines.sort((a, b) => b.y - a.y);
  const out = [];
  let prev = null;
  for (const l of lines) {
    l.parts.sort((a, b) => a.x - b.x);
    let text = '', end = null;
    for (const p of l.parts) {
      if (end !== null && p.x - end > l.h * 0.2 && !/\s$/.test(text) && !/^\s/.test(p.s)) text += ' ';
      text += p.s; end = p.x + p.w;
    }
    text = text.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim(); // 어떤 PDF 는 빈칸이 제어 문자로 나온다
    if (!text) continue;
    // 줄 간격이 보통이면 같은 문단으로 잇는다: 줄이 바뀌며 나뉜 문장을 함께 보려고
    if (prev && prev.y - l.y < l.h * 1.9) out[out.length - 1] += ' ' + text;
    else out.push(text);
    prev = l;
  }
  return out;
}

export async function readPdf(bytes) {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), cMapUrl: 'cmaps/', cMapPacked: true, BinaryDataFactory: Data, useWorkerFetch: false, useWasm: false, disableFontFace: true, verbosity: 0 });
  let doc;
  try { doc = await task.promise; } catch (e) {
    throw new Error(e?.name === 'PasswordException' ? '암호가 걸린 PDF 는 읽지 못해요.' : 'PDF 를 읽지 못했어요.');
  }
  const blocks = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      for (const text of paragraphs((await page.getTextContent()).items)) blocks.push({ type: 'paragraph', text });
      // 메모·입력 칸의 글도 함께 본다
      for (const a of await page.getAnnotations()) for (const t of [a.contentsObj?.str, typeof a.fieldValue === 'string' && a.fieldValue]) if (t?.trim()) blocks.push({ type: 'paragraph', text: t });
    }
  } finally {
    await task.destroy();
  }
  if (!blocks.length) throw new Error('PDF 에서 글자를 찾지 못했어요. 스캔한 그림 PDF 는 읽지 못해요.');
  return { blocks };
}
