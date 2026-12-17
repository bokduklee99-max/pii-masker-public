// 웹판 폴더 모드: 훅 작업판의 서버(src/hook/sync.mjs)가 하던 일을 브라우저가 고른 폴더에 직접 한다.
// 대응표(실제 값)·문서 상태·결정 장부는 작업 폴더의 한 파일에 비밀번호로 잠가 둔다. 복원키 형식이라 [되돌리기]에서도 열린다.
import * as E from '../engine/index.js';
import { DIRS, extOf, aliasOf, isOutputName, finalNameOf, cleanDecisions, resultRows } from '../engine/board.js';

export const LOCK_FILE = '작업판.복원키.json';
const ROSTER_RE = /\.(xlsx|csv|txt)$/i;
const fail = m => { throw new Error(m); };
const toB64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const fromB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const hidden = n => n.startsWith('.') || n.startsWith('~$') || n.endsWith('.crswap');
const sigOf = f => `${f.size}:${f.lastModified}`;
const bytesOf = async f => new Uint8Array(await f.arrayBuffer());

async function walk(dir, deep = true, prefix = '', out = []) {
  for await (const [raw, h] of dir.entries()) {
    const name = raw.normalize('NFC');
    if (hidden(name)) continue;
    if (h.kind === 'directory') { if (deep) await walk(h, deep, prefix + name + '/', out); }
    else out.push({ name, rel: prefix + name, raw, dir, handle: h, file: await h.getFile() });
  }
  return out.sort((a, b) => (a.rel < b.rel ? -1 : 1));
}
async function write(dir, name, data) {
  const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await w.write(data);
  await w.close();
}

// 비밀번호를 묻기 전에: 처음 여는 폴더인지, 열면 안 되는 폴더인지
export async function inspectFolder(root) {
  try { await root.getFileHandle(LOCK_FILE); return { isNew: false }; } catch (e) { if (e.name !== 'NotFoundError') throw e; }
  try {
    if ((await walk(await root.getDirectoryHandle(DIRS.ai))).length) fail('이 폴더의 2_AI용에는 다른 곳(Claude Code 작업판 등)에서 만든 파일이 있어요. 섞이면 되돌릴 수 없게 되니 새 폴더를 골라 주세요.');
  } catch (e) { if (e.name !== 'NotFoundError') throw e; }
  return { isNew: true };
}

export async function openFolderServer(root, password) {
  const { isNew } = await inspectFolder(root);
  let key;
  if (isNew) key = { entries: {}, files: {}, next: 1, decisions: {} };
  else {
    const o = await E.unlockKey(await (await (await root.getFileHandle(LOCK_FILE)).getFile()).text(), password);
    key = { entries: o.entries || {}, files: o.files || {}, next: o.next || 1, decisions: o.decisions || {} };
  }
  const dirs = {};
  for (const [k, n] of Object.entries(DIRS)) dirs[k] = await root.getDirectoryHandle(n, { create: true });

  const save = async () => write(root, LOCK_FILE, await E.lockKey(key.entries, password, { files: key.files, next: key.next, decisions: key.decisions, docs: Object.values(key.files).flatMap(r => r.outputs.slice(0, 1).map(name => ({ name, ext: extOf(name) }))) }));
  if (isNew) await save(); // 4글자가 안 되면 여기서 알려 준다

  let rosterCache = { sig: null };
  async function readRoster() {
    const files = (await walk(dirs.roster)).filter(f => ROSTER_RE.test(f.name));
    const rosterSig = files.map(f => `${f.rel}|${sigOf(f.file)}`).join('\n');
    if (rosterCache.sig !== rosterSig) {
      const names = new Set(), students = new Map();
      let bad = 0;
      for (const f of files) {
        try {
          const r = await E.rosterFromFile(await bytesOf(f.file), f.name);
          for (const n of r.names) names.add(n);
          for (const s of r.students) if (!students.has(s.id)) students.set(s.id, s);
        } catch { bad++; }
      }
      rosterCache = { sig: rosterSig, names: [...names], students: [...students.values()], bad };
    }
    return { ...rosterCache, files: files.map(f => f.rel), rosterSig };
  }
  const outputs = async () => new Set((await walk(dirs.ai, false)).map(f => f.name));
  async function removeOutputs(rec) {
    for (const o of rec?.outputs || []) await dirs.ai.removeEntry(o).catch(e => { if (e.name !== 'NotFoundError') throw e; });
  }
  async function sync() {
    const docs = await walk(dirs.source), made = await outputs();
    let changed = false;
    for (const rel of Object.keys(key.files)) if (!docs.some(d => d.rel === rel)) { await removeOutputs(key.files[rel]); delete key.files[rel]; changed = true; }
    for (const d of docs) {
      const sig = sigOf(d.file), old = key.files[d.rel];
      const readable = E.ACCEPT.includes(extOf(d.name));
      if (old && !(old.status === 'skipped' && readable) && old.sig === sig && old.outputs.every(o => made.has(o))) continue;
      await removeOutputs(old);
      key.files[d.rel] = { n: old?.n || key.next++, sig, status: readable ? 'pending' : 'skipped', outputs: [] };
      changed = true;
    }
    if (changed) await save();
    return docs;
  }
  const recOf = rel => (Object.hasOwn(key.files, rel) ? key.files[rel] : null);
  const sourceFile = async rel => (await walk(dirs.source)).find(d => d.rel === rel);

  const routes = {
    async state() {
      await sync();
      const roster = await readRoster(), made = await walk(dirs.ai, false), finals = await walk(dirs.final, false), results = await walk(dirs.result, false);
      const finalNames = finals.map(f => f.name);
      return {
        roster: { files: roster.files, count: roster.names.length, bad: roster.bad, names: roster.names, students: roster.students },
        tags: Object.entries(key.entries).map(([t, e]) => [e.key ?? e.value, t]),
        decisions: Object.entries(key.decisions),
        docs: Object.entries(key.files).sort((a, b) => a[1].n - b[1].n).map(([rel, r]) => ({
          rel, name: rel.split('/').pop(), ext: extOf(rel), status: r.status,
          stale: r.status === 'ok' && r.rosterSig !== roster.rosterSig,
          alias: aliasOf(r.n, extOf(rel)), sig: r.sig,
        })),
        results: resultRows(key, results.map(f => ({ name: f.name, mtime: f.file.lastModified })), finalNames),
        finals: finalNames,
        finalTimes: Object.fromEntries(finals.map(f => [f.name, f.file.lastModified])),
        ready: made.length,
      };
    },
    async doc(rel) {
      await sync();
      const rec = recOf(rel);
      if (!rec || rec.status === 'skipped') fail('그런 문서가 없어요.');
      return { rel, sig: rec.sig, alias: aliasOf(rec.n, extOf(rel)), bytes: toB64(await bytesOf((await sourceFile(rel)).file)) };
    },
    async approve({ rel, sig, name, bytes, entries, decisions, allow }) {
      const rec = recOf(rel), src = await sourceFile(rel);
      if (!rec || !src || rec.sig !== sig || sigOf(src.file) !== sig) fail('그사이 원본이 바뀌었어요. 화면을 새로 고쳐 다시 검수해 주세요.');
      if (!isOutputName(name, rec.n)) fail('마스킹본 이름이 맞지 않아요.');
      const body = fromB64(bytes);
      const out = [[name, body]];
      if (/\.(hwpx|xlsx|odt)$/.test(name)) { // AI가 못 읽는 형식은 글(md)도 함께
        let md;
        try { md = name.endsWith('.odt') ? await E.odtToText(body) : await E.readMarkdown(body, name); }
        catch { fail('AI가 읽을 글을 만들지 못했어요.'); }
        const text = md.replace(/\[[가-힣A-Za-z]{1,6}_[A-Z0-9]{3}\]/g, ' ');
        const job = { allow: E.makeAllow((allow || []).slice(0, 5000)) };
        if (Object.values(entries).some(e => !/^\d{1,3}$/.test(e.value) && E.leftIn(job, text, e.value))) fail('읽기용 글에 바꾸기로 한 값이 남아 있어 저장하지 않았어요.');
        out.push([name.replace(/\.[^.]+$/, '.md'), md]);
      }
      const { rosterSig } = await readRoster();
      await removeOutputs(rec);
      Object.assign(key.entries, entries);
      Object.assign(key.decisions, cleanDecisions(decisions));
      await save(); // 대응표를 먼저 저장해야 마스킹본을 되돌릴 수 있다
      for (const [n, b] of out) await write(dirs.ai, n, b);
      Object.assign(rec, { status: 'ok', outputs: out.map(o => o[0]), rosterSig });
      await save();
      return {};
    },
    async retract({ rel }) {
      const rec = recOf(rel);
      if (!rec) return {};
      await removeOutputs(rec);
      Object.assign(rec, { outputs: [], status: 'pending' });
      delete rec.rosterSig;
      await save();
      return {};
    },
    async restore({ name }) {
      const f = (await walk(dirs.result, false)).find(x => x.name === name);
      if (!f) fail('그런 결과 파일이 없어요.');
      if (!Object.keys(key.entries).length) fail('이 작업 폴더의 대응표가 없어요.');
      let r;
      try { r = await E.restore(await bytesOf(f.file), name, key.entries); } catch { fail('이 파일은 되돌리지 못했어요.'); }
      const final = finalNameOf(key, name, extOf(r.name));
      await write(dirs.final, final, r.bytes);
      return { final, count: r.count };
    },
  };
  // 화면의 2초 새로 고침과 단추가 겹쳐도 대응표를 한 번에 한 일만 고치게 줄을 세운다
  let queue = Promise.resolve();
  return (route, data) => {
    const [name, query] = route.split('?');
    const job = queue.then(() => routes[name](data ?? new URLSearchParams(query).get('rel')));
    queue = job.catch(() => {});
    return job;
  };
}
