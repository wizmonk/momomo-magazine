// 관리자 열쇠 검증 공용 모듈 (라우트 아님: _ 접두사)
// 우선순위: DB(admin_keys 해시) → 없으면 ADMIN_TOKEN 환경변수 폴백.
// DB에 열쇠가 등록되면 환경변수 열쇠는 더 이상 통하지 않는다.
'use strict';
const crypto = require('crypto');

function supabaseConfig() {
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !key) return null;
  try { new URL(url); } catch (_) { return null; }
  return { url, key };
}
function headers(key, extra) {
  return Object.assign({ apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, extra || {});
}
function hashKey(v) { return crypto.createHash('sha256').update(v).digest('hex'); }
function safeEqualHex(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
function providedToken(req) {
  const h = req.headers || {};
  if (typeof h['x-admin-token'] === 'string' && h['x-admin-token'].trim()) return h['x-admin-token'].trim();
  const auth = h.authorization || h.Authorization;
  if (typeof auth === 'string' && /^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, '').trim();
  return '';
}
// DB 열쇠 해시 조회. 테이블 없음/행 없음/오류면 null (폴백 허용)
async function dbKeyHash(config) {
  try {
    const r = await fetch(config.url + '/rest/v1/admin_keys?id=eq.1&select=key_hash', { headers: headers(config.key) });
    if (!r.ok) return null;
    const data = await r.json();
    return Array.isArray(data) && data[0] && data[0].key_hash ? data[0].key_hash : null;
  } catch (_) { return null; }
}
// 반환: {ok, source:'db'|'env'|null, configured}
async function verifyAdmin(req, config) {
  const provided = providedToken(req);
  const dbHash = await dbKeyHash(config);
  if (dbHash) return { ok: !!provided && safeEqualHex(hashKey(provided), dbHash), source: 'db', configured: true };
  const env = (process.env.ADMIN_TOKEN || '').trim();
  if (!env) return { ok: false, source: null, configured: false };
  return { ok: !!provided && safeEqualHex(hashKey(provided), hashKey(env)), source: 'env', configured: true };
}
module.exports = { supabaseConfig, headers, hashKey, providedToken, dbKeyHash, verifyAdmin };
