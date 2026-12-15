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
