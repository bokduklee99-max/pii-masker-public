// 웹(csv 전용) 판: 한글·엑셀 처리 부품 자리. 화면이 csv만 받으므로 불릴 일이 없다
const no = () => { throw new Error('이 페이지는 csv 파일만 다뤄요.'); };
export const openHwpx = no, applyHwpx = no, restoreHwpx = no;
export const openXlsx = no, applyXlsx = no, restoreXlsx = no;
export const openOdt = no, applyOdt = no, restoreOdt = no, odtToText = no;
