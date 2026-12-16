// 사이트 설정: 스타일 테마 (발행인 선택)
// GET /api/settings        → {ok, style_mode:'auto'|'manual', style:'a'|'b'|'c'|null}
// POST /api/settings       → 관리자 열쇠 필요. {style_mode, style}
'use strict';
const { supabaseConfig, headers, verifyAdmin, rateLimited } = require('./_adminAuth');
const STYLES = ['a', 'b', 'c'];

function send(res, code, obj, cache) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', cache || 'no-store');
  res.end(JSON.stringify(obj));
}
async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = [];
  for await (const ch of req) chunks.push(ch);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}
module.exports = async (req, res) => {
  const config = supabaseConfig();
  if (req.method === 'GET') {
    if (!config) return send(res, 200, { ok: true, style_mode: 'auto', style: null, source: 'fallback' });
    try {
      const r = await fetch(config.url + '/rest/v1/momomo_site_settings?id=eq.1&select=style_mode,style',
        { headers: headers(config.key), signal: AbortSignal.timeout(8000) });
      if (!r.ok) return send(res, 200, { ok: true, style_mode: 'auto', style: null, source: 'fallback' });
      const data = await r.json();
      const row = Array.isArray(data) && data[0];
      if (!row) return send(res, 200, { ok: true, style_mode: 'auto', style: null, source: 'fallback' });
      return send(res, 200, { ok: true, style_mode: row.style_mode === 'manual' ? 'manual' : 'auto',
        style: STYLES.includes(row.style) ? row.style : null, source: 'db' },
        'public, s-maxage=15, stale-while-revalidate=120');
    } catch (_) {
      return send(res, 200, { ok: true, style_mode: 'auto', style: null, source: 'fallback' });
    }
  }
  if (req.method === 'POST' || req.method === 'PATCH') {
    if (!config) return send(res, 503, { ok: false, error: 'db_not_configured' });
    if (rateLimited(req, 'settings', 30, 60000)) return send(res, 429, { ok: false, error: 'rate_limited' });
    const auth = await verifyAdmin(req, config);
    if (!auth.ok) return send(res, 401, { ok: false, error: 'unauthorized' });
    let body;
    try { body = await readBody(req); } catch (_) { return send(res, 400, { ok: false, error: 'bad_json' }); }
    const mode = body.style_mode === 'manual' ? 'manual' : 'auto';
    const style = STYLES.includes(body.style) ? body.style : null;
    if (mode === 'manual' && !style) return send(res, 400, { ok: false, error: 'style_required' });
    try {
      const r = await fetch(config.url + '/rest/v1/momomo_site_settings', {
        method: 'POST',
        headers: headers(config.key, { Prefer: 'resolution=merge-duplicates,return=representation' }),
        body: JSON.stringify({ id: 1, style_mode: mode, style: mode === 'manual' ? style : null, updated_at: new Date().toISOString() }),
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) return send(res, 502, { ok: false, error: 'supabase_error' });
      return send(res, 200, { ok: true, style_mode: mode, style: mode === 'manual' ? style : null });
    } catch (_) { return send(res, 502, { ok: false, error: 'supabase_error' }); }
  }
  return send(res, 405, { ok: false, error: 'method_not_allowed' });
};
