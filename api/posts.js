// Vercel Serverless Function: GET/POST /api/posts
//
// 아직 DB를 연결하지 않은 골격이다.
// - GET : DB 미연결이면 빈 목록 + 안내를 200으로 돌려줘 화면이 깨지지 않게 한다.
// - POST: 저장할 곳이 없으므로 503으로 안내한다. 가짜로 저장된 척하지 않는다.
//
// DB를 붙일 때 할 일:
// 1) Vercel 프로젝트 Settings > Environment Variables에 DATABASE_URL 등 등록
//    (값은 코드/저장소에 넣지 않는다)
// 2) 아래 TODO 자리에 실제 조회/저장 쿼리 구현
// 3) POST 활성화 전에 관리자 인증 + 검수(스팸 방지)를 반드시 먼저 붙인다
'use strict';

const MAX_TITLE_LENGTH = 200;
const MAX_BODY_LENGTH = 10000;

function dbConfigured() {
  return Boolean(
    process.env.DATABASE_URL ||
    process.env.SUPABASE_URL ||
    process.env.POSTGRES_URL
  );
}

function sendJson(res, status, payload) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).json(payload);
}

function notConfigured(res, status) {
  return sendJson(res, status, {
    ok: status === 200,
    configured: false,
    posts: [],
    error: status === 200 ? undefined : 'db_not_configured',
    message:
      '아직 DB 포스팅이 활성화되지 않았습니다. Vercel 환경변수에 DATABASE_URL을 등록하고 ' +
      'api/posts.js의 조회/저장 쿼리를 구현하면 포스팅이 활성화됩니다. ' +
      '그 전까지 콘텐츠는 기존처럼 content/current/issue.json으로 발행합니다.',
  });
}

module.exports = async function handler(req, res) {
  if (req.method === 'GET') {
    if (!dbConfigured()) return notConfigured(res, 200);
    // TODO(DB): 최신 포스팅 목록 조회 후 { ok: true, configured: true, posts: [...] } 반환
    return notConfigured(res, 200);
  }

  if (req.method === 'POST') {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const text = typeof body.body === 'string' ? body.body.trim() : '';

    if (!title || title.length > MAX_TITLE_LENGTH) {
      return sendJson(res, 400, {
        ok: false,
        error: 'invalid_title',
        message: '제목은 1~' + MAX_TITLE_LENGTH + '자로 입력해 주세요.',
      });
    }
    if (!text || text.length > MAX_BODY_LENGTH) {
      return sendJson(res, 400, {
        ok: false,
        error: 'invalid_body',
        message: '본문은 1~' + MAX_BODY_LENGTH + '자로 입력해 주세요.',
      });
    }

    if (!dbConfigured()) return notConfigured(res, 503);
    // TODO(DB+인증): 관리자 인증 확인 -> 검수 상태로 저장 -> 201 반환
    return notConfigured(res, 503);
  }

  res.setHeader('Allow', 'GET, POST');
  return sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
};
