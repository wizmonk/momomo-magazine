-- 사진 확대 허용 + PDF/사진 썸네일 컬럼 추가
-- 실행: Supabase 대시보드 > SQL Editor에 붙여넣고 Run (여러 번 실행해도 안전)
--
-- allow_zoom   : 사진 클릭 확대 허용 여부. 기본 false(확대 안 함).
--                관리도구에서 체크한 콘텐츠만 true.
-- thumbnail_url: 대표 썸네일. PDF 첫 페이지 썸네일(data URL) 또는 이미지 URL.
--                확대·크롭 없이 원본 비율 그대로 표시한다.
-- pdf_url      : 첨부 PDF 주소. 카드 대표이미지는 thumbnail_url을 쓰고,
--                상세에서는 PDF 미리보기 + 새 창 열기를 제공한다.

alter table public.posts
  add column if not exists allow_zoom boolean not null default false;

alter table public.posts
  add column if not exists thumbnail_url text
  check (thumbnail_url is null or char_length(thumbnail_url) <= 300000);

alter table public.posts
  add column if not exists pdf_url text
  check (pdf_url is null or char_length(pdf_url) <= 2048);

-- 기존 글은 기본값 false로 확대 불가 상태가 된다 (의도된 기본값).
-- 특정 기존 글만 확대 허용하려면 예:
-- update public.posts set allow_zoom = true where title = '글 제목';
