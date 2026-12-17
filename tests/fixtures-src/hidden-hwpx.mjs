// 화면(본문)에는 없고 문서 정보에만 전화번호가 숨은 한글 파일 만들기
import { readFileSync, writeFileSync } from 'node:fs';
import JSZip from 'jszip';
import { openDoc } from '../../src/engine/formats/rhwp.js';
const hwpx = (await openDoc(readFileSync(new URL('../가짜데이터/가정통신문.hwp', import.meta.url)))).exportHwpx();
const z = await JSZip.loadAsync(hwpx);
let hpf = await z.file('Contents/content.hpf').async('string');
hpf = hpf.includes('<opf:title>') ? hpf.replace(/<opf:title>[^<]*<\/opf:title>/, '<opf:title>문의 010-9876-5432</opf:title>') : hpf.replace('</opf:metadata>', '<opf:title>문의 010-9876-5432</opf:title></opf:metadata>');
z.file('Contents/content.hpf', hpf);
writeFileSync(new URL('../가짜데이터/숨은정보.hwpx', import.meta.url), await z.generateAsync({ type: 'uint8array' }));
console.log('ok', hpf.includes('010-9876-5432'));
