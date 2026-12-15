-- 글 사진 여러 장 (images jsonb) 컬럼 추가
-- 실행: Supabase 대시보드 > SQL Editor에 붙여넣고 Run (여러 번 실행해도 안전)
--
-- images: [{ "url": "...", "cover": true }, { "url": "...", "cover": false }, ...]
--   - url   : 이미지 주소(https://...) 또는 축소된 사진 data URL(data:image/jpeg;base64,...)
--   - cover : 대표 사진 여부. 글마다 정확히 1장만 true (카드 대표이미지로 사용).
--             관리도구에서 "대표로 지정"으로 고르고, 지정이 없으면 첫 사진이 대표.
--   - 최대 10장, 전체 크기 상한은 api/posts.js에서 검증한다.
-- 기존 글은 기본값 '[]'(사진 목록 없음)로, 기존 image_url 대표이미지가 그대로 쓰인다.

alter table public.posts
  add column if not exists images jsonb not null default '[]'::jsonb;

-- 배열이 아닌 값/과도한 크기가 직접 들어가지 않도록 방어
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'posts_images_is_array'
  ) then
    alter table public.posts
      add constraint posts_images_is_array
      check (jsonb_typeof(images) = 'array' and jsonb_array_length(images) <= 10);
  end if;
end $$;
