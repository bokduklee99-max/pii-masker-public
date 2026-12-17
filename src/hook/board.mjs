#!/usr/bin/env node
// 작업판 창만 열기(바탕화면 바로가기용): node src/hook/board.mjs <작업 폴더>
import { openReview } from './open.mjs';
import { real } from './paths.mjs';

try { await openReview(real(process.argv[2]), { always: true }); }
catch { console.error('작업판을 켜지 못했어요.'); process.exit(1); }
