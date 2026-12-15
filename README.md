# MOMOMO Magazine

모모모 패션매거진 — 주 1회 발행(매주 월요일 오전 10시), 카톡 대화 입력 시 수시 수정, 전체 공개.
공개 주소: https://momomo-magazine.vercel.app (관리도구 /admin.html, 공개 화면에 관리 메뉴 없음)

## 구조
- `index.html` — 화면. `content/current/issue.json`을 fetch해 렌더링하고, 실패 시 내장 기본값으로 동작
- `content/current/issue.json` — 현재 호 데이터(호수·테마·배경·통계·섹션·카드·사진 슬롯·아카이브 목록)
- `content/issues/<호수>/issue.json` — 이전 호 고정 스냅샷(수정 불가), `content/issues/index.json` 아카이브 목록
- `assets/photos/slots.json` — 사진 슬롯 정의. 웹용 `assets/photos/web/<slot>.jpg`, 원본 `assets/photos/originals/<slot>.jpg`
  파일이 없으면 그라데이션 플레이스홀더 표시. 교체 전 모델·촬영자 동의 확인
- `tools/update_from_kakao.py` — 카톡 내보내기 txt → issue.json 통계 갱신
- `tools/publish_issue.py` — 현재 호 고정 보관 + 다음 호 골격 생성(호별 테마·배경·예시 콘텐츠 교체 필요 표시)
- 투고: GitHub Issues 양식 (`.github/ISSUE_TEMPLATE/submission.yml`)
- 서비스: GitHub Pages (`.github/workflows/pages.yml`)

## 개발/운영
```bash
python3 -m http.server 8000          # 로컬 확인 http://localhost:8000
python3 tools/update_from_kakao.py <카톡.txt> --dry-run   # 집계 미리보기
python3 tools/update_from_kakao.py <카톡.txt>             # issue.json 반영
python3 tools/publish_issue.py --theme "새 테마" --dry-run
python3 tools/publish_issue.py --theme "새 테마"          # 일요일 저녁 마감 시
```
주간 흐름: 일요일 저녁 카톡 파일 반영·테마/배경 교체·이전 호 고정 → 월요일 오전 10시 발행.
사진 교체: 동의 확인 → 원본을 `originals/`, 웹용(긴 변 1600px 이하 권장)을 `web/`에 슬롯 이름으로 저장.

## Vercel + Supabase 운영 (현재 방식)
공개 화면은 Vercel에서 서비스하고, 콘텐츠는 Supabase DB(`posts`)에서 관리한다.
표지·통계·테마·이전 호 아카이브 목록은 `content/current/issue.json` 기준이다.
지난 호는 관리도구 발행 준비의 "지난 호 HTML로 말기"로 단일 HTML 파일을 만들어
구글드라이브 "모모모 매거진 아카이브"에 보관하고, DB에는 최신호만 남긴다.
지난 호 수정은 최신호 발행 시점에 확인·수정 후 다시 말아 재발행한다.

- `vercel.json` — 정적 배포 설정. HTML은 매번 재확인, `content/`는 5분,
  `assets/`(사진 등)는 1일 캐시. 같은 파일명으로 사진을 교체하면 최대 1일 늦게
  보일 수 있으니 급하면 파일명을 바꾸거나 Vercel에서 재배포한다.
- `api/health.js` — `GET /api/health` 배포 상태 확인(DB 연결 여부만 표시, 비밀값 없음)
- `api/posts.js` — `GET/POST/PATCH/DELETE /api/posts` Supabase 연동 포스팅.
  GET은 공개 글만(관리자 조회는 토큰 필요), 쓰기는 관리자 열쇠 확인 후에만 저장한다.
- `api/admin-key.js` — 관리자 열쇠 DB 관리. 열쇠는 DB `admin_keys`에 해시로만
  저장되고, 총괄관리자 전용 메뉴에서 등록·변경한다. DB에 등록된 뒤에는 DB 열쇠만
  통하며, `ADMIN_TOKEN` 환경변수는 DB 등록 전 초기 인증용 폴백이다.
- `supabase/schema.sql` — `posts` 테이블과 RLS 정책(공개 글만 anon 읽기, 쓰기는
  service role만). Supabase SQL Editor에서 실행한다.
- `supabase/zoom_thumbnail.sql` — 사진 확대 허용(`allow_zoom`, 기본 false)과
  PDF/사진 대표 썸네일(`thumbnail_url`), PDF 주소(`pdf_url`) 컬럼 추가.
  기존 DB에는 이 파일만 한 번 실행하면 된다(재실행 안전). 실행 전에도
  목록/저장은 폴백으로 동작하지만 확대·썸네일 설정은 저장되지 않는다.
- `supabase/admin_keys.sql` — 관리자 열쇠 해시 테이블(총괄관리자 전용, 공개 접근 차단).
- `supabase/images.sql` — 사진 여러 장·대표사진(`images`) 컬럼.
- `supabase/period.sql` — 구인·일정 기간(시작일/종료일/시작시간/종료시간) 컬럼.
  위 SQL들은 기존 DB에 한 번씩 실행하면 된다(재실행 안전).

### 배포 절차
1. https://vercel.com 에 GitHub 계정으로 로그인
2. Add New → Project → 저장소 `wizmonk/momomo-magazine` Import
3. 설정: Framework Preset `Other`, Root Directory `./`,
   Build Command 비움(없음), Output Directory 비움(저장소 루트 그대로)
4. Deploy → 발급된 주소에서 `/`, `/admin.html`, `/api/health`, `/api/posts` 확인
5. 이후 GitHub에 커밋/푸시하면 자동 재배포된다. PR마다 미리보기 주소가 따로 생긴다.
6. 문제가 있으면 Vercel Deployments에서 이전 배포를 Promote 해 되돌리고,
   그 사이에도 GitHub Pages 주소는 그대로 살아 있다.
7. 도메인을 붙일 때는 Vercel 프로젝트 Settings → Domains에서 연결하고,
   확인이 끝날 때까지 Pages 주소를 안내 주소로 유지한다.

### Supabase DB 포스팅 켜기
1. https://supabase.com 에서 GitHub 계정으로 로그인 → New project로 프로젝트 생성
   (이름 예: `momomo-magazine`, 리전은 가까운 곳, DB 비밀번호는 따로 보관).
2. 프로젝트 대시보드 → SQL Editor → `supabase/schema.sql` 전체를 붙여넣고 Run.
   `posts` 테이블과 RLS 정책이 만들어진다. 여러 번 실행해도 안전하다.
   - anon(비로그인)은 `status='public'` 글만 읽을 수 있고, 쓰기는 막혀 있다.
   - 쓰기는 서버 함수가 service role 키로만 수행한다.
3. Supabase 프로젝트 Settings → API에서 아래 두 값을 확인한다.
   - Project URL → `SUPABASE_URL`
   - `service_role` 키 → `SUPABASE_SERVICE_ROLE_KEY`
     (anon 키가 아니다. service_role은 RLS를 우회하는 비밀키이므로
     브라우저 코드·Git 저장소·채팅에 절대 넣지 않는다.)
4. 초기 관리자 열쇠를 길고 무작위한 문자열로 하나 만든다(예: 비밀번호 관리자에서 생성).
   이 값이 `ADMIN_TOKEN`이며, DB 열쇠 등록 전 초기 인증에만 쓴다.
   배포 후 관리도구 총괄관리자 메뉴 "관리자 열쇠 관리"에서 열쇠를 DB에 등록하면
   그때부터 DB 열쇠만 통하고 환경변수 열쇠는 더 이상 쓰이지 않는다.
   열쇠 변경도 같은 메뉴에서 하며, 값은 화면·콘텐츠·문서에 남기지 않는다.
5. Vercel 프로젝트 Settings → Environment Variables에 아래 3개를 등록한다.
   Production(필요하면 Preview도)에 적용하고, 등록 후 재배포해야 반영된다.
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `ADMIN_TOKEN`
6. 재배포 후 확인한다.
   ```bash
   # 공개 글 목록 (처음에는 빈 목록)
   curl https://<vercel-주소>/api/posts

   # 글 작성 (기본 상태 draft, 공개하려면 "status":"public")
   curl -X POST https://<vercel-주소>/api/posts \
     -H 'Content-Type: application/json' \
     -H 'X-Admin-Token: <관리자 열쇠 값>' \
     -d '{"title":"제목","body":"본문","section":"activity","author_name":"029/몽크","status":"public"}'
   ```
   열쇠가 없거나 틀리면 401, 환경변수가 없으면 503 안내가 돌아온다.
7. Supabase 키가 노출됐다고 의심되면 Supabase에서 키를 재발급하고 Vercel 환경변수를
   교체한 뒤 재배포한다. 관리자 열쇠는 관리도구 총괄관리자 메뉴에서 DB 열쇠를
   변경하면 즉시 새 열쇠만 통한다.
