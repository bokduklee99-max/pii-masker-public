// 공용 도구 (브라우저·Node 공통)

export const escapeXml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const unescapeXml = s => String(s)
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&amp;/g, '&');

export const escapeRe = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// 헷갈리는 글자(0·O·1·I)를 뺀 32글자
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function randomCode(len = 3) {
  const a = new Uint8Array(len);
  globalThis.crypto.getRandomValues(a);
  return [...a].map(x => CODE_CHARS[x % 32]).join('');
}

export const toU8 = d => (d instanceof Uint8Array ? d : new Uint8Array(d));

export function b64encode(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
}
export function b64decode(s) {
  const bin = atob(s);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}

// 겹치지 않는 구간 목록으로 글자 바꾸기. spans: [{start,end,text}]
export function spliceSpans(text, spans) {
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  let out = '', at = 0;
  const placed = [];
  for (const s of sorted) {
    if (s.start < at) continue;
    out += text.slice(at, s.start);
    placed.push({ start: out.length, end: out.length + s.text.length, itemId: s.itemId });
    out += s.text;
    at = s.end;
  }
  return { text: out + text.slice(at), placed };
}

// XML 글 노드(> … <) 안에서만 바꾸기. pairs: [[원래, 새 값]] (이스케이프 전 값)
export function replaceInXmlText(xml, pairs) {
  if (!pairs.length) return { xml, count: 0 };
  let count = 0;
  const esc = pairs.map(([a, b]) => [escapeXml(a), escapeXml(b)]).sort((x, y) => y[0].length - x[0].length);
  const out = xml.replace(/>([^<]+)</g, (m, t) => {
    let s = t;
    for (const [a, b] of esc) {
      if (!a || !s.includes(a)) continue;
      const parts = s.split(a);
      count += parts.length - 1;
      s = parts.join(b);
    }
    return '>' + s + '<';
  });
  return { xml: out, count };
}

// 검문용: XML을 글로 펼치기. 문단·칸 끝은 줄바꿈, 나머지 태그는 지워 쪼개진 글자를 잇는다
const BLOCK_END = /<\/(?:[\w-]+:)?(?:p|tc|tr|tbl|c|si|row|comment|v|f|is|meta|title|creator|lastModifiedBy|subject|keywords|description|Company|Manager|sheet|text)>/g;
export function xmlToText(xml) {
  return unescapeXml(xml.replace(BLOCK_END, '\n').replace(/<[^>]+>/g, ''));
}
export function xmlAttrValues(xml) {
  const out = [];
  for (const m of xml.matchAll(/=\s*"([^"]*)"/g)) if (m[1]) out.push(unescapeXml(m[1]));
  return out.join('\n');
}

// 흰 PNG 만들기 (한글 미리보기 그림 바꾸기용)
import { zlibSync } from 'fflate';
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = u => { let c = 0xffffffff; for (const b of u) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
export function blankPng(w = 120, h = 170) {
  const raw = new Uint8Array((w * 3 + 1) * h).fill(255);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  const chunk = (type, data) => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    out.set([...type].map(c => c.charCodeAt(0)), 4);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13); const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 2;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlibSync(raw)), chunk('IEND', new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
