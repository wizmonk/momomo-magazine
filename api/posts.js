// Vercel Serverless Function: GET/POST /api/posts
//
// Supabase REST(PostgREST) 연동.
// - GET : status='public' 글만 최신순으로 반환한다.
// - POST: 관리자 토큰(ADMIN_TOKEN)을 확인한 뒤에만 글을 저장한다.
//         기본 상태는 'draft'이며, 공개하려면 status='public'으로 명시한다.
//
// 필요한 Vercel 환경변수 (값은 코드/저장소에 절대 넣지 않는다):
// - SUPABASE_URL               예: https://<project-ref>.supabase.co
// - SUPABASE_SERVICE_ROLE_KEY  서버 전용 비밀키. 브라우저에 노출 금지.
// - ADMIN_TOKEN                POST 인증용 긴 무작위 문자열.
//
// 환경변수가 없으면 기존 안내 응답을 돌려준다(GET 200 빈 목록, POST 503).
// 테이블/RLS는 supabase/schema.sql 참고.
'use strict';

const crypto = require('crypto');

const MAX_TITLE_LENGTH = 200;
const MAX_BODY_LENGTH = 10000;
const MAX_AUTHOR_LENGTH = 100;
const MAX_SECTION_LENGTH = 50;
const MAX_IMAGE_URL_LENGTH = 2048;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const ALLOWED_STATUSES = ['draft', 'review', 'public', 'private'];
const SELECT_COLUMNS =
  'id,title,body,section,author_name,status,image_url,created_at,updated_at';

function supabaseConfig() {
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !key) return null;
  try {
    // 잘못된 URL이면 연동되지 않은 것으로 취급해 안내 응답을 준다.
    new URL(url);
  } catch (_) {
    return null;
  }
  return { url, key };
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
      '아직 DB 포스팅이 활성화되지 않았습니다. Supabase 프로젝트를 만들고 ' +
      'supabase/schema.sql을 실행한 뒤, Vercel 환경변수에 SUPABASE_URL, ' +
      'SUPABASE_SERVICE_ROLE_KEY, ADMIN_TOKEN을 등록하면 포스팅이 활성화됩니다. ' +
      '그 전까지 콘텐츠는 기존처럼 content/current/issue.json으로 발행합니다.',
  });
}

function supabaseHeaders(key, extra) {
  return Object.assign(
    {
      apikey: key,
      Authorization: 'Bearer ' + key,
      'Content-Type': 'application/json',
    },
    extra || {}
  );
}

async function supabaseRequest(config, path, options) {
  const response = await fetch(config.url + '/rest/v1/' + path, options);
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch (_) {
      data = null;
    }
  }
  return { response, data };
}

function upstreamError(res, context, status) {
  // Supabase 응답 본문/키는 클라이언트에 그대로 넘기지 않는다.
  console.error('Supabase request failed:', context, 'status', status);
  return sendJson(res, 502, {
    ok: false,
    configured: true,
    error: 'supabase_error',
    message: 'DB 요청에 실패했습니다. 잠시 후 다시 시도해 주세요.',
  });
}

function parseLimit(raw) {
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 1) return DEFAULT_LIMIT;
  return Math.min(n, MAX_LIMIT);
}

function isValidSection(section) {
  return (
    typeof section === 'string' &&
    section.length >= 1 &&
    section.length <= MAX_SECTION_LENGTH &&
    /^[a-zA-Z0-9_-]+$/.test(section)
  );
}

function isValidImageUrl(value) {
  if (value.length > MAX_IMAGE_URL_LENGTH) return false;
  // 사이트 내부 상대 경로(/assets/...)도 허용한다.
  if (value.startsWith('/')) return !value.startsWith('//');
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch (_) {
    return false;
  }
}

// 길이 차이로 정보가 새지 않도록 해시끼리 상수 시간 비교한다.
function tokenMatches(provided, expected) {
  if (!provided || !expected) return false;
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function providedAdminToken(req) {
  const headers = req.headers || {};
  const direct = headers['x-admin-token'];
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  const auth = headers.authorization || headers.Authorization;
  if (typeof auth === 'string' && /^Bearer\s+/i.test(auth)) {
    return auth.replace(/^Bearer\s+/i, '').trim();
  }
  return '';
}

function parseBody(req) {
  if (!req.body) return {};
  if (typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try {
      const parsed = JSON.parse(req.body);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
      return null;
    }
  }
  return {};
}

async function handleGet(req, res, config) {
  const query = req.query || {};
  const params = new URLSearchParams({
    select: SELECT_COLUMNS,
    status: 'eq.public',
    order: 'created_at.desc',
    limit: String(parseLimit(query.limit)),
  });

  if (query.section !== undefined) {
    const section = String(query.section).trim();
    if (!isValidSection(section)) {
      return sendJson(res, 400, {
        ok: false,
        error: 'invalid_section',
        message: '섹션 이름이 올바르지 않습니다.',
      });
    }
    params.set('section', 'eq.' + section);
  }

  let result;
  try {
    result = await supabaseRequest(config, 'posts?' + params.toString(), {
      method: 'GET',
      headers: supabaseHeaders(config.key),
    });
  } catch (_) {
    return upstreamError(res, 'GET posts', 'network');
  }

  if (!result.response.ok || !Array.isArray(result.data)) {
    return upstreamError(res, 'GET posts', result.response.status);
  }

  return sendJson(res, 200, {
    ok: true,
    configured: true,
    posts: result.data,
  });
}

async function handlePost(req, res, config) {
  const body = parseBody(req);
  if (body === null) {
    return sendJson(res, 400, {
      ok: false,
      error: 'invalid_json',
      message: '요청 본문이 올바른 JSON이 아닙니다.',
    });
  }

  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const text = typeof body.body === 'string' ? body.body.trim() : '';
  const section =
    typeof body.section === 'string' && body.section.trim()
      ? body.section.trim()
      : 'activity';
  const authorName =
    typeof body.author_name === 'string' && body.author_name.trim()
      ? body.author_name.trim()
      : null;
  const status =
    typeof body.status === 'string' && body.status.trim()
      ? body.status.trim()
      : 'draft';
  const imageUrl =
    typeof body.image_url === 'string' && body.image_url.trim()
      ? body.image_url.trim()
      : null;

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
  if (!isValidSection(section)) {
    return sendJson(res, 400, {
      ok: false,
      error: 'invalid_section',
      message: '섹션 이름이 올바르지 않습니다.',
    });
  }
  if (authorName && authorName.length > MAX_AUTHOR_LENGTH) {
    return sendJson(res, 400, {
      ok: false,
      error: 'invalid_author_name',
      message: '작성자 이름은 ' + MAX_AUTHOR_LENGTH + '자 이하로 입력해 주세요.',
    });
  }
  if (!ALLOWED_STATUSES.includes(status)) {
    return sendJson(res, 400, {
      ok: false,
      error: 'invalid_status',
      message: '상태는 draft, review, public, private 중 하나여야 합니다.',
    });
  }
  if (imageUrl && !isValidImageUrl(imageUrl)) {
    return sendJson(res, 400, {
      ok: false,
      error: 'invalid_image_url',
      message: '이미지 주소가 올바르지 않습니다.',
    });
  }

  // 관리자 토큰이 설정되지 않았으면 쓰기를 열지 않는다.
  const adminToken = (process.env.ADMIN_TOKEN || '').trim();
  if (!adminToken) {
    return sendJson(res, 503, {
      ok: false,
      configured: true,
      error: 'admin_not_configured',
      message:
        '관리자 토큰(ADMIN_TOKEN)이 설정되지 않아 포스팅을 받지 않습니다. ' +
        'Vercel 환경변수에 ADMIN_TOKEN을 등록해 주세요.',
    });
  }
  if (!tokenMatches(providedAdminToken(req), adminToken)) {
    return sendJson(res, 401, {
      ok: false,
      error: 'unauthorized',
      message: '관리자 토큰이 올바르지 않습니다.',
    });
  }

  let result;
  try {
    result = await supabaseRequest(config, 'posts', {
      method: 'POST',
      headers: supabaseHeaders(config.key, {
        Prefer: 'return=representation',
      }),
      body: JSON.stringify({
        title,
        body: text,
        section,
        author_name: authorName,
        status,
        image_url: imageUrl,
      }),
    });
  } catch (_) {
    return upstreamError(res, 'POST posts', 'network');
  }

  if (!result.response.ok || !Array.isArray(result.data) || !result.data[0]) {
    return upstreamError(res, 'POST posts', result.response.status);
  }

  return sendJson(res, 201, {
    ok: true,
    configured: true,
    post: result.data[0],
  });
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
  }

  const config = supabaseConfig();
  if (!config) {
    return notConfigured(res, req.method === 'GET' ? 200 : 503);
  }

  return req.method === 'GET'
    ? handleGet(req, res, config)
    : handlePost(req, res, config);
};
