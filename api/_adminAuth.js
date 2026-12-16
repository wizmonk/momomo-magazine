// 관리자 열쇠 검증 공용 모듈 (라우트 아님: _ 접두사)
// 우선순위: DB(momomo_admin_keys 해시) → 없으면 ADMIN_TOKEN 환경변수 폴백.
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
// DB 열쇠 해시 조회.
// - 행 없음/테이블 없음(마이그레이션 전): null → 환경변수 폴백 허용
// - 그 외 오류: 'error' → fail-closed (DB 열쇠 등록 후 환경변수 열쇠가 되살아나지 않게)
let _cache = { hash: undefined, at: 0 };
async function dbKeyHash(config, force) {
  if (!force && _cache.hash !== undefined && Date.now() - _cache.at < 10000) return _cache.hash;
  let result;
  try {
    const r = await fetch(config.url + '/rest/v1/momomo_admin_keys?id=eq.1&select=key_hash',
      { headers: headers(config.key), signal: AbortSignal.timeout(8000) });
    if (r.status === 404) result = null;
    else if (!r.ok) result = 'error';
    else {
      const data = await r.json();
      result = Array.isArray(data) && data[0] && data[0].key_hash ? data[0].key_hash : null;
    }
  } catch (_) { result = 'error'; }
  if (result !== 'error') _cache = { hash: result, at: Date.now() };
  return result;
}
function clearKeyCache() { _cache = { hash: undefined, at: 0 }; }
// 반환: {ok, source:'db'|'env'|null, configured}
async function verifyAdmin(req, config) {
  const provided = providedToken(req);
  const dbHash = await dbKeyHash(config);
  if (dbHash === 'error') return { ok: false, source: 'db', configured: true };
  if (dbHash) return { ok: !!provided && safeEqualHex(hashKey(provided), dbHash), source: 'db', configured: true };
  const env = (process.env.ADMIN_TOKEN || '').trim();
  if (!env) return { ok: false, source: null, configured: false };
  return { ok: !!provided && safeEqualHex(hashKey(provided), hashKey(env)), source: 'env', configured: true };
}
// 인스턴스 메모리 기반 간이 rate limit (서버리스라 완전하진 않지만 무차별 대입 완화)
const _hits = new Map();
function rateLimited(req, bucket, max, windowMs) {
  const ip = String((req.headers || {})['x-forwarded-for'] || 'unknown').split(',')[0].trim();
  const k = bucket + ':' + ip, now = Date.now();
  const arr = (_hits.get(k) || []).filter(t => now - t < windowMs);
  arr.push(now); _hits.set(k, arr);
  if (_hits.size > 5000) _hits.clear();
  return arr.length > max;
}
module.exports = { supabaseConfig, headers, hashKey, providedToken, dbKeyHash, clearKeyCache, verifyAdmin, rateLimited };
