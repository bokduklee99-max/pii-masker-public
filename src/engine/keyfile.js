// 복원키: 이름표 ↔ 실제 값. 비밀번호로 잠가서 내 컴퓨터에만 둔다 (PBKDF2 + AES-GCM)
import { b64encode, b64decode } from './util.js';

const ITER = 310000;
const subtle = () => globalThis.crypto.subtle;

async function deriveKey(password, salt) {
  const base = await subtle().importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

// entries: { "[학생_K3Q]": { value, category, tier } }
export async function lockKey(entries, password, meta = {}) {
  if (!password || password.length < 4) throw new Error('비밀번호는 4글자 이상으로 정해 주세요.');
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt);
  const plain = new TextEncoder().encode(JSON.stringify({ v: 1, created: new Date().toISOString(), ...meta, entries }));
  const data = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, key, plain));
  return JSON.stringify({ format: 'pii-masker-key', v: 1, note: '개인정보 마스킹 복원키입니다. AI에 올리지 마세요.', kdf: { name: 'PBKDF2-SHA256', iter: ITER, salt: b64encode(salt) }, iv: b64encode(iv), data: b64encode(data) }, null, 1);
}

export async function unlockKey(text, password) {
  let o;
  try { o = JSON.parse(text); } catch { throw new Error('복원키 파일이 아니에요.'); }
  if (o.format !== 'pii-masker-key') throw new Error('복원키 파일이 아니에요.');
  const key = await deriveKey(password, b64decode(o.kdf.salt));
  try {
    const plain = await subtle().decrypt({ name: 'AES-GCM', iv: b64decode(o.iv) }, key, b64decode(o.data));
    return JSON.parse(new TextDecoder().decode(plain));
  } catch { throw new Error('비밀번호가 맞지 않아요.'); }
}
