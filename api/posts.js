// Vercel Serverless Function: GET/POST /api/posts
//
// Supabase REST(PostgREST) 연동.
// - GET : status='public' 글만 최신순으로 반환한다.
// - POST/PATCH/DELETE: 관리자 열쇠(DB momomo_admin_keys 해시, 등록 전에는 ADMIN_TOKEN 환경변수 폴백)를 확인한 뒤에만 저장한다.
//         기본 상태는 'draft'이며, 공개하려면 status='public'으로 명시한다.
//
// 필요한 Vercel 환경변수 (값은 코드/저장소에 절대 넣지 않는다):
// - SUPABASE_URL               예: https://<project-ref>.supabase.co
// - SUPABASE_SERVICE_ROLE_KEY  서버 전용 비밀키. 브라우저에 노출 금지.
// - ADMIN_TOKEN                DB 열쇠 등록 전 초기 인증용 폴백. 등록 후에는 DB 열쇠만 통한다.
//
// 환경변수가 없으면 기존 안내 응답을 돌려준다(GET 200 빈 목록, POST 503).
// 테이블/RLS는 supabase/schema.sql 참고.
'use strict';

const crypto = require('crypto');
const { verifyAdmin, rateLimited } = require('./_adminAuth');

const MAX_TITLE_LENGTH = 200;
const MAX_BODY_LENGTH = 10000;
const MAX_AUTHOR_LENGTH = 100;
const MAX_SECTION_LENGTH = 50;
const MAX_IMAGE_URL_LENGTH = 2048;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const ALLOWED_STATUSES = ['draft', 'review', 'public', 'private'];
const SELECT_COLUMNS =
  'id,title,body,section,author_name,status,image_url,allow_zoom,thumbnail_url,pdf_url,images,start_date,end_date,start_time,end_time,created_at,updated_at';
// period.sql 실행 전(기간 컬럼 없음)에도 목록이 깨지지 않게 단계별 폴백한다.
const NO_PERIOD_SELECT_COLUMNS =
  'id,title,body,section,author_name,status,image_url,allow_zoom,thumbnail_url,pdf_url,images,created_at,updated_at';
// images.sql 실행 전(images 컬럼 없음)에도 목록이 깨지지 않게 단계별 폴백한다.
const MID_SELECT_COLUMNS =
  'id,title,body,section,author_name,status,image_url,allow_zoom,thumbnail_url,pdf_url,created_at,updated_at';
// zoom_thumbnail.sql 실행 전(컬럼 없음)에도 목록이 깨지지 않게 폴백한다.
const LEGACY_SELECT_COLUMNS =
  'id,title,body,section,author_name,status,image_url,created_at,updated_at';
const MAX_THUMBNAIL_LENGTH = 300000; // PDF 첫 페이지/사진 썸네일 data URL 상한
const MAX_IMAGES = 10; // 글당 사진 최대 장수
const MAX_IMAGE_DATA_LENGTH = 300000; // 파일 사진 1장 data URL 상한 (축소 저장)
const MAX_IMAGES_TOTAL_LENGTH = 1500000; // 사진 목록 전체 상한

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

function sendJson(res, status, payload, cacheControl) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', cacheControl || 'no-store');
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
      'SUPABASE_SERVICE_ROLE_KEY를 등록하고 관리자 열쇠를 DB에 등록하면 포스팅이 활성화됩니다. ' +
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
  const response = await fetch(config.url + '/rest/v1/' + path,
    Object.assign({ signal: AbortSignal.timeout(8000) }, options));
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

function isValidThumbnail(value) {
  if (value.length > MAX_THUMBNAIL_LENGTH) return false;
  if (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(value)) return true;
  return isValidImageUrl(value);
}

/* 사진 여러 장: [{url, cover}] 또는 문자열 배열을 받아 정규화한다.
   - url은 이미지 주소 또는 축소된 data URL만 허용
   - cover(대표)는 정확히 1장만 남기고, 지정이 없으면 첫 사진을 대표로 한다 */
function normalizeImages(raw) {
  if (raw === undefined || raw === null) return { images: [] };
  if (!Array.isArray(raw) || raw.length > MAX_IMAGES) return null;
  const images = [];
  let total = 0;
  for (const item of raw) {
    const url =
      typeof item === 'string'
        ? item.trim()
        : item && typeof item.url === 'string'
          ? item.url.trim()
          : '';
    if (!url) return null;
    const isData = url.startsWith('data:');
    if (isData) {
      if (url.length > MAX_IMAGE_DATA_LENGTH) return null;
      if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(url)) return null;
    } else if (!isValidImageUrl(url)) {
      return null;
    }
    total += url.length;
    if (total > MAX_IMAGES_TOTAL_LENGTH) return null;
    images.push({ url, cover: !!(item && typeof item === 'object' && item.cover === true) });
  }
  if (images.length) {
    const coverIdx = images.findIndex((x) => x.cover);
    images.forEach((x, i) => { x.cover = i === (coverIdx >= 0 ? coverIdx : 0); });
  }
  return { images };
}

/* 구인·일정 기간: 시작일/종료일(YYYY-MM-DD), 시작시간/종료시간(HH:MM, 옵션).
   빈 값은 null. 형식이 틀리거나 기간이 거꾸로면 null 반환(400). */
function normalizePeriod(body) {
  const pick = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const startDate = pick(body.start_date);
  const endDate = pick(body.end_date);
  let startTime = pick(body.start_time);
  let endTime = pick(body.end_time);
  const validDate = (s) => {
    const m = s && s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return false;
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
  };
  const validTime = (s) => {
    const m = s && s.match(/^(\d{2}):(\d{2})(?::(\d{2}))?$/);
    return !!m && +m[1] <= 23 && +m[2] <= 59 && (m[3] === undefined || +m[3] <= 59);
  };
  if (startDate && !validDate(startDate)) return null;
  if (endDate && !validDate(endDate)) return null;
  if (startTime && !validTime(startTime)) return null;
  if (endTime && !validTime(endTime)) return null;
  if (startTime) startTime = startTime.slice(0, 5);
  if (endTime) endTime = endTime.slice(0, 5);
  if (startDate && endDate && endDate < startDate) return null;
  if (startDate && startDate === endDate && startTime && endTime && endTime < startTime) return null;
  return { start_date: startDate, end_date: endDate, start_time: startTime, end_time: endTime };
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
    order: 'created_at.desc',
    limit: String(parseLimit(query.limit)),
  });
  // 관리자 조회(?admin=1 + 토큰): 비공개·초안 포함 전체. 아니면 공개 글만.
  let adminAll = false;
  if (String(query.admin || '') === '1') {
    const auth = await verifyAdmin(req, config);
    if (!auth.ok) return sendJson(res, 401, { ok: false, error: 'unauthorized', message: '관리자 열쇠가 올바르지 않습니다.' });
    adminAll = true;
  }
  if (!adminAll) params.set('status', 'eq.public');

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
    // 최신 컬럼부터, SQL 미실행으로 컬럼이 없으면 단계별로 줄여 재시도
    // (period.sql → images.sql → zoom_thumbnail.sql 순으로 빠진 경우 대응)
    for (const cols of [SELECT_COLUMNS, NO_PERIOD_SELECT_COLUMNS, MID_SELECT_COLUMNS, LEGACY_SELECT_COLUMNS]) {
      params.set('select', cols);
      result = await supabaseRequest(config, 'momomo_posts?' + params.toString(), {
        method: 'GET',
        headers: supabaseHeaders(config.key),
      });
      if (result.response.ok) break;
    }
  } catch (_) {
    return upstreamError(res, 'GET posts', 'network');
  }

  if (!result.response.ok || !Array.isArray(result.data)) {
    return upstreamError(res, 'GET posts', result.response.status);
  }

  const payload = { ok: true, configured: true, posts: result.data };
  const etag = '"' + crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 32) + '"';
  res.setHeader('ETag', etag);
  // 공개 목록은 CDN에서 짧게 캐시 (새 글 반영 최대 ~15초 지연, stale 허용)
  const cache = adminAll ? 'no-store' : 'public, s-maxage=15, stale-while-revalidate=120';
  if ((req.headers || {})['if-none-match'] === etag) {
    res.setHeader('Cache-Control', cache);
    return res.status(304).end();
  }
  return sendJson(res, 200, payload, cache);
}

async function handlePost(req, res, config, patchId) {
  if (rateLimited(req, 'posts-post', 30, 10 * 60 * 1000)) {
    return sendJson(res, 429, { ok: false, error: 'rate_limited', message: '시도가 너무 많아요. 잠시 후 다시 해주세요.' });
  }
  // 인증을 먼저 확인해 비인증 요청이 검증 로직을 타지 않게 한다.
  const auth = await verifyAdmin(req, config);
  if (!auth.configured) {
    return sendJson(res, 503, {
      ok: false, configured: true, error: 'admin_not_configured',
      message: '관리자 열쇠가 설정되지 않아 포스팅을 받지 않습니다.',
    });
  }
  if (!auth.ok) {
    return sendJson(res, 401, { ok: false, error: 'unauthorized', message: '관리자 열쇠가 올바르지 않습니다.' });
  }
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
  // 사진 확대 허용: 명시적으로 true일 때만 허용 (기본 확대 안 함)
  const allowZoom = body.allow_zoom === true;
  const thumbnailUrl =
    typeof body.thumbnail_url === 'string' && body.thumbnail_url.trim()
      ? body.thumbnail_url.trim()
      : null;
  const pdfUrl =
    typeof body.pdf_url === 'string' && body.pdf_url.trim()
      ? body.pdf_url.trim()
      : null;
  // 기간은 구인·일정안내 글에만 쓴다. 다른 섹션에 들어오면 무시(null)한다.
  const period = ['jobs', 'schedule'].includes(section)
    ? normalizePeriod(body)
    : { start_date: null, end_date: null, start_time: null, end_time: null };
  const normalizedImages = normalizeImages(body.images);
  const images = normalizedImages ? normalizedImages.images : null;
  const coverImage = images && images.length ? images.find((x) => x.cover) : null;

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
  if (thumbnailUrl && !isValidThumbnail(thumbnailUrl)) {
    return sendJson(res, 400, {
      ok: false, error: 'invalid_thumbnail_url',
      message: '썸네일이 올바르지 않거나 너무 큽니다.',
    });
  }
  if (pdfUrl && (!isValidImageUrl(pdfUrl) || !/\.pdf($|[?#])/i.test(pdfUrl))) {
    return sendJson(res, 400, {
      ok: false, error: 'invalid_pdf_url',
      message: 'PDF 주소가 올바르지 않습니다.',
    });
  }
  if (!period) {
    return sendJson(res, 400, {
      ok: false, error: 'invalid_period',
      message: '기간이 올바르지 않습니다. 종료일은 시작일보다 빠를 수 없고, 같은 날이면 종료시간이 시작시간보다 빠를 수 없습니다.',
    });
  }
  if (!images) {
    return sendJson(res, 400, {
      ok: false, error: 'invalid_images',
      message: '사진은 최대 ' + MAX_IMAGES + '장까지, 파일 사진은 축소된 크기(약 300KB 이하)로 올려 주세요.',
    });
  }
  // 대표 사진이 주소 형태면 image_url에도 넣어 기존 화면/폴백에서도 대표이미지가 보이게 한다.
  const effectiveImageUrl =
    imageUrl || (coverImage && !coverImage.url.startsWith('data:') ? coverImage.url : null);
  // 대표 사진이 파일(data URL)이고 썸네일이 없으면 대표 사진을 썸네일로도 쓴다.
  const effectiveThumbnailUrl =
    thumbnailUrl || (coverImage && coverImage.url.startsWith('data:') ? coverImage.url : null);

  const baseRow = {
    title, body: text, section, author_name: authorName, status, image_url: effectiveImageUrl,
  };
  const zoomRow = {
    ...baseRow, allow_zoom: allowZoom, thumbnail_url: effectiveThumbnailUrl, pdf_url: pdfUrl,
  };
  // 최신 컬럼부터 시도하고, SQL 미실행으로 컬럼이 없으면 단계별로 줄여 저장한다.
  // 기간/사진 목록이 빠진 경우에만 warning으로 알린다(대표 사진은 image_url/thumbnail_url로 유지).
  const attempts = [
    { row: { ...zoomRow, images, ...period } },
    { row: { ...zoomRow, images }, warning: 'period_sql_not_applied' },
    { row: { ...zoomRow, ...period }, warning: 'images_sql_not_applied' },
    { row: { ...zoomRow }, warning: 'period_sql_not_applied' },
    { row: { ...baseRow }, warning: 'zoom_thumbnail_sql_not_applied' },
  ];
  let result;
  let warning;
  try {
    for (const attempt of attempts) {
      result = await supabaseRequest(config, patchId ? 'momomo_posts?id=eq.' + encodeURIComponent(patchId) : 'momomo_posts', {
        method: patchId ? 'PATCH' : 'POST',
        headers: supabaseHeaders(config.key, { Prefer: 'return=representation' }),
        body: JSON.stringify(attempt.row),
      });
      if (result.response.ok) {
        // 기간을 실제로 입력했는데 빠진 경우에만 경고한다
        const hasPeriod = Object.values(period).some(Boolean);
        warning = attempt.warning === 'period_sql_not_applied' && !hasPeriod ? undefined : attempt.warning;
        break;
      }
    }
  } catch (_) {
    return upstreamError(res, patchId ? 'PATCH posts' : 'POST posts', 'network');
  }

  if (!result.response.ok || !Array.isArray(result.data) || !result.data[0]) {
    return upstreamError(res, patchId ? 'PATCH posts' : 'POST posts', result.response.status);
  }

  return sendJson(res, 201, {
    ok: true,
    configured: true,
    post: result.data[0],
    ...(warning ? { warning } : {}),
  });
}

async function handleDelete(req, res, config, id) {
  const auth = await verifyAdmin(req, config);
  if (!auth.ok) return sendJson(res, 401, { ok: false, error: 'unauthorized', message: '관리자 열쇠가 올바르지 않습니다.' });
  try {
    const result = await supabaseRequest(config, 'momomo_posts?id=eq.' + encodeURIComponent(id), {
      method: 'DELETE', headers: supabaseHeaders(config.key, { Prefer: 'return=representation' }),
    });
    if (!result.response.ok) return upstreamError(res, 'DELETE posts', result.response.status);
    return sendJson(res, 200, { ok: true, configured: true, deleted: Array.isArray(result.data) ? result.data.length : 0 });
  } catch (_) { return upstreamError(res, 'DELETE posts', 'network'); }
}

module.exports = async function handler(req, res) {
  if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST, PATCH, DELETE');
    return sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
  }
  const config = supabaseConfig();
  if (!config) return notConfigured(res, req.method === 'GET' ? 200 : 503);
  const id = String((req.query || {}).id || '').trim();
  if ((req.method === 'PATCH' || req.method === 'DELETE') && !/^[0-9a-fA-F-]{36}$/.test(id)) {
    return sendJson(res, 400, { ok: false, error: 'invalid_id', message: '글 id가 올바르지 않습니다.' });
  }
  if (req.method === 'GET') return handleGet(req, res, config);
  if (req.method === 'DELETE') return handleDelete(req, res, config, id);
  return handlePost(req, res, config, req.method === 'PATCH' ? id : null);
};
