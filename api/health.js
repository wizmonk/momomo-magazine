// Vercel Serverless Function: GET /api/health
// 배포 상태 확인용. 비밀값은 절대 응답에 넣지 않는다.
'use strict';

function dbConfigured() {
  return Boolean(
    process.env.DATABASE_URL ||
    process.env.SUPABASE_URL ||
    process.env.POSTGRES_URL
  );
}

module.exports = function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ ok: false, error: 'method_not_allowed' });
  }

  return res.status(200).json({
    ok: true,
    service: 'momomo-magazine',
    runtime: 'vercel',
    db: dbConfigured() ? 'configured' : 'not_configured',
    time: new Date().toISOString(),
  });
};
