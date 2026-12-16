// GET/POST /api/admin-key — 관리자 열쇠 DB 관리 (총괄관리자 전용 기능의 서버 측)
// GET : 현재 열쇠로 인증 후 DB 열쇠 등록 여부만 반환 (값 노출 없음)
// POST: 현재 열쇠 인증 후 새 열쇠 해시를 DB에 저장 {new_key}
'use strict';
const { supabaseConfig, headers, hashKey, verifyAdmin, clearKeyCache, rateLimited } = require('./_adminAuth');

function send(res, status, payload) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).json(payload);
}
function parseBody(req) {
  if (!req.body) return {};
  if (typeof req.body === 'object') return req.body;
  if (typeof req.body !== 'string') return {};
  try { const p = JSON.parse(req.body); return p && typeof p === 'object' ? p : {}; } catch (_) { return null; }
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return send(res, 405, { ok: false, error: 'method_not_allowed' });
  }
  if (rateLimited(req, 'admin-key', 20, 10 * 60 * 1000)) return send(res, 429, { ok: false, error: 'rate_limited', message: '시도가 너무 많아요. 잠시 후 다시 해주세요.' });
  const config = supabaseConfig();
  if (!config) return send(res, 503, { ok: false, error: 'db_not_configured', message: 'DB가 연결되지 않았어요.' });

  const auth = await verifyAdmin(req, config);
  if (!auth.configured) return send(res, 503, { ok: false, error: 'admin_not_configured', message: '관리자 열쇠가 아직 설정되지 않았어요.' });
  if (!auth.ok) return send(res, 401, { ok: false, error: 'unauthorized', message: '현재 열쇠가 올바르지 않습니다.' });

  if (req.method === 'GET') {
    return send(res, 200, { ok: true, db_key_set: auth.source === 'db', source: auth.source });
  }
  const body = parseBody(req);
  if (body === null) return send(res, 400, { ok: false, error: 'invalid_json' });
  const newKey = typeof body.new_key === 'string' ? body.new_key.trim() : '';
  if (newKey.length < 12 || newKey.length > 200) {
    return send(res, 400, { ok: false, error: 'invalid_key', message: '새 열쇠는 12자 이상으로 정해 주세요. (20자 이상 권장)' });
  }
  try {
    const r = await fetch(config.url + '/rest/v1/momomo_admin_keys', {
      method: 'POST',
      headers: headers(config.key, { Prefer: 'resolution=merge-duplicates,return=minimal' }),
      body: JSON.stringify({ id: 1, key_hash: hashKey(newKey), updated_at: new Date().toISOString() }), signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) {
      console.error('momomo_admin_keys upsert failed', r.status);
      return send(res, 502, { ok: false, error: 'supabase_error', message: 'DB 저장에 실패했어요. momomo_admin_keys 테이블이 있는지 확인해 주세요.' });
    }
  } catch (_) {
    return send(res, 502, { ok: false, error: 'supabase_error', message: 'DB 저장에 실패했어요.' });
  }
  clearKeyCache();
  return send(res, 200, { ok: true, db_key_set: true, message: '열쇠가 DB에 저장됐어요. 이제 새 열쇠만 통해요.' });
};
