# MOMOMO Magazine

모모모 패션매거진 — 주 1회 발행(매주 월요일 오전 10시), 카톡 대화 입력 시 수시 수정, 전체 공개.
공개 주소: https://wizmonk.github.io/momomo-magazine/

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

## Vercel 전환 준비 (GitHub Pages와 병행)
현재 공개 주소는 GitHub Pages 그대로 유지한다. 아래 파일은 Vercel에서만 쓰이며,
GitHub Pages에서는 무시되므로 기존 발행에 영향이 없다. 화면(`index.html`)은 아직
`/api/*`를 호출하지 않아 Pages에서도 그대로 동작한다.

- `vercel.json` — 정적 배포 설정. HTML은 매번 재확인, `content/`는 5분,
  `assets/`(사진 등)는 1일 캐시. 같은 파일명으로 사진을 교체하면 최대 1일 늦게
  보일 수 있으니 급하면 파일명을 바꾸거나 Vercel에서 재배포한다.
- `api/health.js` — `GET /api/health` 배포 상태 확인(DB 연결 여부만 표시, 비밀값 없음)
- `api/posts.js` — `GET/POST /api/posts` 포스팅 골격. DB 미연결 시 GET은 빈 목록+안내,
  POST는 503 안내를 돌려준다. 실제 저장 쿼리와 관리자 인증은 아직 없다.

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

### DB 포스팅을 켤 때
1. Supabase/Postgres 등 DB를 만들고 연결 문자열을
   Vercel Settings → Environment Variables에 `DATABASE_URL`로 등록한다.
   비밀값은 코드나 저장소에 절대 넣지 않는다. 등록 후 재배포해야 반영된다.
2. `api/posts.js`의 TODO 자리에 조회/저장 쿼리를 구현한다.
3. POST를 열기 전에 관리자 인증과 검수(스팸 방지)를 먼저 붙인다.
   인증 없이 열면 누구나 글을 쓸 수 있다.
