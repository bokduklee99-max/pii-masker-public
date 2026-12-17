// 시험용 가짜 ODT. 이름·연락처는 모두 지어낸 값이다.
// 개인정보가 숨기 쉬운 곳(서식 경계·각주·글상자·메모·변경 추적·머리말·문서 정보·그림·개체)을 한 파일에 담는다.
import JSZip from 'jszip';

export const ODT_MIME = 'application/vnd.oasis.opendocument.text';
const NS = ['office:office', 'text:text', 'table:table', 'style:style', 'meta:meta'].map(p => p.split(':')).map(([p, u]) => `xmlns:${p}="urn:oasis:names:tc:opendocument:xmlns:${u}:1.0"`).join(' ')
  + ' xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/"';
const xml = (root, body) => `<?xml version="1.0" encoding="UTF-8"?>\n<office:${root} ${NS} office:version="1.3">${body}</office:${root}>`;
const p = t => `<text:p text:style-name="Standard">${t}</text:p>`;
const cell = (t, extra = '') => `<table:table-cell office:value-type="string"${extra}>${p(t)}</table:table-cell>`;
const info = '<office:change-info><dc:creator>최바다</dc:creator><dc:date>2026-03-02T10:00:00</dc:date></office:change-info>';
// 1×1 그림 뒤에 이름을 붙여, 그림 파일 속 정보가 남는지 본다
const PNG = Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpVHQAAAABJRU5ErkJggg==', 'base64'), Buffer.from('김가람 최바다', 'utf8')]);

export const BODY = [
  '<text:tracked-changes>',
  `<text:changed-region xml:id="ct1" text:id="ct1"><text:deletion>${info}${p('삭제된 문장: 정하늘 학생 010-7777-8888')}</text:deletion></text:changed-region>`,
  '</text:tracked-changes>',
  `<text:h text:style-name="H" text:outline-level="1">상담 기록</text:h>`,
  // 한 이름이 서식 세 조각·책갈피·쪽 나눔 표시로 나뉜 경우
  p('담당 학생 <text:span text:style-name="T1">김</text:span><text:span text:style-name="T2">가<text:soft-page-break/></text:span><text:bookmark text:name="김가람_책갈피"/>람 은 <text:span text:style-name="T1">010-11</text:span>11-2222 로 연락한다.'),
  p('이나래 <text:s text:c="2"/>학생과 상담<text:change text:change-id="ct1"/>했다.'),
  p('각주 있는 박<text:note text:id="ftn1" text:note-class="footnote"><text:note-citation>1</text:note-citation><text:note-body>' + p('최바다 학생의 메일 choi.bada@example.com') + '</text:note-body></text:note>다온 학생.'),
  p('메모 <office:annotation office:name="__A1"><dc:creator>최바다</dc:creator><dc:date>2026-03-02T11:00:00</dc:date><meta:creator-initials>최바다</meta:creator-initials>' + p('이<text:span text:style-name="T2">나래</text:span> 보호자 통화') + '</office:annotation>있음<office:annotation-end office:name="__A1"/>'),
  p('<draw:frame draw:name="글상자1" text:anchor-type="paragraph" svg:width="5cm" svg:height="2cm"><draw:text-box>' + p('글상자 속 <text:span text:style-name="T1">정하</text:span>늘 학생') + '</draw:text-box></draw:frame>'),
  p('<draw:frame draw:name="김가람 사진" text:anchor-type="as-char" svg:width="1cm" svg:height="1cm"><draw:image xlink:href="Pictures/김가람.png" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad" draw:mime-type="image/png"/><svg:title>김가람 증명사진</svg:title><svg:desc>최바다가 찍음</svg:desc></draw:frame>'),
  p('<draw:frame draw:name="개체1" text:anchor-type="as-char" svg:width="3cm" svg:height="2cm"><draw:object xlink:href="./Object 1" xlink:type="simple"/><draw:image xlink:href="./ObjectReplacements/Object 1" xlink:type="simple"/></draw:frame>'),
  p('<text:a xlink:type="simple" xlink:href="mailto:choi.bada@example.com">메일 보내기</text:a> <text:author-name text:fixed="true">최바다</text:author-name> <text:a xlink:type="simple" xlink:href="file:///C:/Users/%EA%B9%80%EA%B0%80%EB%9E%8C/a.odt">링크</text:a>'),
  '<table:table table:name="표1"><table:table-column table:number-columns-repeated="2"/>',
  `<table:table-row>${cell('성명')}${cell('학번')}</table:table-row>`,
  `<table:table-row>${cell('<text:span text:style-name="T1">박</text:span>다온')}<table:table-cell office:value-type="float" office:value="20301">${p('20301')}</table:table-cell></table:table-row>`,
  '</table:table>',
].join('');

export async function fakeOdt({ body = BODY, extra = {}, manifest = '', mimetype = ODT_MIME, forms = '' } = {}) {
  const files = {
    'content.xml': xml('document-content', `<office:scripts/><office:automatic-styles><style:style style:name="T1" style:family="text"><style:text-properties fo:font-weight="bold"/></style:style><style:style style:name="T2" style:family="text"><style:text-properties fo:color="#ff0000"/></style:style></office:automatic-styles><office:body><office:text>${forms}${body}</office:text></office:body>`),
    'styles.xml': xml('document-styles', `<office:styles><style:style style:name="Standard" style:family="paragraph"/></office:styles><office:master-styles><style:master-page style:name="Standard"><style:header>${p('담임 <text:span>최</text:span>바다')}</style:header><style:footer>${p('학생 김가람')}</style:footer></style:master-page></office:master-styles>`),
    'meta.xml': xml('document-meta', '<office:meta><dc:title>김가람 상담 기록</dc:title><meta:initial-creator>최바다</meta:initial-creator><dc:creator>최바다</dc:creator><meta:user-defined meta:name="대상">이나래</meta:user-defined></office:meta>'),
    'settings.xml': xml('document-settings', '<office:settings><config:config-item-set xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0" config:name="ooo:configuration-settings"><config:config-item config:name="PrinterName" config:type="string">최바다의 프린터</config:config-item></config:config-item-set></office:settings>'),
    'manifest.rdf': '<?xml version="1.0" encoding="utf-8"?>\n<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/>',
    'Thumbnails/thumbnail.png': PNG,
    'Pictures/김가람.png': PNG,
    'Object 1/content.xml': xml('document-content', '<office:body>' + p('김가람 점수') + '</office:body>'),
    'ObjectReplacements/Object 1': PNG,
    ...extra,
  };
  const zip = new JSZip();
  zip.file('mimetype', mimetype, { compression: 'STORE' });
  for (const [k, v] of Object.entries(files)) zip.file(k, v, { createFolders: false });
  zip.file('META-INF/manifest.xml', `<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><manifest:file-entry manifest:full-path="/" manifest:media-type="${ODT_MIME}"/>${manifest}</manifest:manifest>`, { createFolders: false });
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
