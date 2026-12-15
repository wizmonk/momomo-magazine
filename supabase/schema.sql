-- MOMOMO Magazine — Supabase schema
--
-- 실행 방법:
--   Supabase 대시보드 > SQL Editor에 이 파일 전체를 붙여넣고 Run.
--   여러 번 실행해도 안전하도록 작성했다(idempotent).
--
-- 보안 원칙:
--   - anon(비로그인) / authenticated 사용자는 status='public' 글만 읽을 수 있다.
--   - 쓰기(insert/update/delete)는 어떤 정책도 열어주지 않는다.
--     쓰기는 Vercel 서버 함수(api/posts.js)가 service_role 키로만 수행한다.
--     service_role은 RLS를 우회하므로, 이 키는 서버 환경변수에만 두고
--     브라우저 코드·Git 저장소에 절대 넣지 않는다.

create extension if not exists pgcrypto;

create table if not exists public.posts (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (char_length(title) between 1 and 200),
  body        text not null check (char_length(body) between 1 and 10000),
  section     text not null default 'activity'
              check (char_length(section) between 1 and 50),
  author_name text check (author_name is null or char_length(author_name) <= 100),
  status      text not null default 'draft'
              check (status in ('draft', 'review', 'public', 'private')),
  image_url   text check (image_url is null or char_length(image_url) <= 2048),
  allow_zoom  boolean not null default false,
  thumbnail_url text check (thumbnail_url is null or char_length(thumbnail_url) <= 300000),
  pdf_url     text check (pdf_url is null or char_length(pdf_url) <= 2048),
  images      jsonb not null default '[]'::jsonb
              check (jsonb_typeof(images) = 'array' and jsonb_array_length(images) <= 10),
  start_date  date,
  end_date    date,
  start_time  time,
  end_time    time,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- 기존 테이블에 새 컬럼 추가 (재실행 안전)
alter table public.posts add column if not exists allow_zoom boolean not null default false;
alter table public.posts add column if not exists thumbnail_url text
  check (thumbnail_url is null or char_length(thumbnail_url) <= 300000);
alter table public.posts add column if not exists pdf_url text
  check (pdf_url is null or char_length(pdf_url) <= 2048);
-- 사진 여러 장: [{url, cover}] 배열, cover=true인 1장이 카드 대표이미지 (supabase/images.sql)
alter table public.posts add column if not exists images jsonb not null default '[]'::jsonb;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'posts_images_is_array') then
    alter table public.posts add constraint posts_images_is_array
      check (jsonb_typeof(images) = 'array' and jsonb_array_length(images) <= 10);
  end if;
end $$;

-- 구인·일정 기간 (supabase/period.sql)
alter table public.posts add column if not exists start_date date;
alter table public.posts add column if not exists end_date   date;
alter table public.posts add column if not exists start_time time;
alter table public.posts add column if not exists end_time   time;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'posts_period_order') then
    alter table public.posts add constraint posts_period_order check (
      (start_date is null or end_date is null or end_date >= start_date)
      and (start_date is null or end_date is null or start_date <> end_date
           or start_time is null or end_time is null or end_time >= start_time)
    );
  end if;
end $$;

-- 공개 목록 조회(최신순)와 섹션별 조회용 인덱스
create index if not exists posts_public_created_idx
  on public.posts (created_at desc)
  where status = 'public';

create index if not exists posts_public_end_date_idx
  on public.posts (end_date)
  where status = 'public' and end_date is not null;

create index if not exists posts_section_status_created_idx
  on public.posts (section, status, created_at desc);

-- updated_at 자동 갱신
create or replace function public.set_posts_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists posts_set_updated_at on public.posts;
create trigger posts_set_updated_at
  before update on public.posts
  for each row
  execute function public.set_posts_updated_at();

-- Row Level Security
alter table public.posts enable row level security;

-- 기본 권한 정리: anon/authenticated는 읽기만, 쓰기 권한 자체를 주지 않는다.
revoke all on table public.posts from anon;
revoke all on table public.posts from authenticated;
grant select on table public.posts to anon;
grant select on table public.posts to authenticated;
grant all on table public.posts to service_role;

-- 공개 글만 읽기 허용. insert/update/delete 정책은 만들지 않으므로
-- anon/authenticated의 쓰기는 RLS에서 거부된다(service_role만 우회 가능).
drop policy if exists "posts: public read" on public.posts;
create policy "posts: public read"
  on public.posts
  for select
  to anon, authenticated
  using (status = 'public');

-- 관리자 열쇠 (총괄관리자 전용, 해시만 저장, 공개 접근 차단)
create table if not exists public.admin_keys (
  id         int primary key check (id = 1),
  key_hash   text not null check (char_length(key_hash) = 64),
  updated_at timestamptz not null default now()
);
alter table public.admin_keys enable row level security;
revoke all on table public.admin_keys from anon;
revoke all on table public.admin_keys from authenticated;
grant all on table public.admin_keys to service_role;
-- 스타일 테마 설정 (발행인 선택): A 보그형 / B 엘르형 / C 바자형 / 자동 추천
create table if not exists public.site_settings (
  id int primary key check (id = 1),
  style_mode text not null default 'auto' check (style_mode in ('auto','manual')),
  style text check (style in ('a','b','c')),
  updated_at timestamptz not null default now()
);
insert into public.site_settings (id, style_mode, style)
values (1, 'auto', null)
on conflict (id) do nothing;
alter table public.site_settings enable row level security;
revoke all on public.site_settings from anon, authenticated;
-- 읽기는 /api/settings (service_role) 경유만 허용. 쓰기는 관리자 열쇠 인증 후 API 경유.
