-- 모모모 매거진 DB를 naesakku Supabase 프로젝트에 합치기
-- 실행 위치: naesakku 프로젝트(ref fyqqabotnurqzemhtskz) SQL Editor. 재실행 안전.
-- 테이블명 규칙: <서비스>_<용도>  예) momomo_posts, naesakku_stickers, mym_issues
-- 주의: 아래 콘텐츠는 ISSUE 01 마이그레이션 42건 기준이다.
-- 일시중지된 momomo-magazine DB에서 이후 관리도구로 수정한 내용(사진 교체 등)은
-- 이 파일에 없으므로, 그 수정본이 필요하면 일시중지 해제 후 내보내기가 먼저 필요하다.
-- 관리자 열쇠(momomo_admin_keys)는 비어 있는 상태로 시작한다:
-- ADMIN_TOKEN 환경변수 폴백으로 로그인한 뒤 관리도구에서 열쇠를 다시 등록한다.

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

create table if not exists public.momomo_posts (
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
alter table public.momomo_posts add column if not exists allow_zoom boolean not null default false;
alter table public.momomo_posts add column if not exists thumbnail_url text
  check (thumbnail_url is null or char_length(thumbnail_url) <= 300000);
alter table public.momomo_posts add column if not exists pdf_url text
  check (pdf_url is null or char_length(pdf_url) <= 2048);
-- 사진 여러 장: [{url, cover}] 배열, cover=true인 1장이 카드 대표이미지 (supabase/images.sql)
alter table public.momomo_posts add column if not exists images jsonb not null default '[]'::jsonb;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'momomo_posts_images_is_array') then
    alter table public.momomo_posts add constraint momomo_posts_images_is_array
      check (jsonb_typeof(images) = 'array' and jsonb_array_length(images) <= 10);
  end if;
end $$;

-- 구인·일정 기간 (supabase/period.sql)
alter table public.momomo_posts add column if not exists start_date date;
alter table public.momomo_posts add column if not exists end_date   date;
alter table public.momomo_posts add column if not exists start_time time;
alter table public.momomo_posts add column if not exists end_time   time;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'momomo_posts_period_order') then
    alter table public.momomo_posts add constraint momomo_posts_period_order check (
      (start_date is null or end_date is null or end_date >= start_date)
      and (start_date is null or end_date is null or start_date <> end_date
           or start_time is null or end_time is null or end_time >= start_time)
    );
  end if;
end $$;

-- 공개 목록 조회(최신순)와 섹션별 조회용 인덱스
create index if not exists momomo_posts_public_created_idx
  on public.momomo_posts (created_at desc)
  where status = 'public';

create index if not exists momomo_posts_public_end_date_idx
  on public.momomo_posts (end_date)
  where status = 'public' and end_date is not null;

create index if not exists momomo_posts_section_status_created_idx
  on public.momomo_posts (section, status, created_at desc);

-- updated_at 자동 갱신
create or replace function public.set_momomo_posts_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists momomo_posts_set_updated_at on public.momomo_posts;
create trigger momomo_posts_set_updated_at
  before update on public.momomo_posts
  for each row
  execute function public.set_momomo_posts_updated_at();

-- Row Level Security
alter table public.momomo_posts enable row level security;

-- 기본 권한 정리: anon/authenticated는 읽기만, 쓰기 권한 자체를 주지 않는다.
revoke all on table public.momomo_posts from anon;
revoke all on table public.momomo_posts from authenticated;
grant select on table public.momomo_posts to anon;
grant select on table public.momomo_posts to authenticated;
grant all on table public.momomo_posts to service_role;

-- 공개 글만 읽기 허용. insert/update/delete 정책은 만들지 않으므로
-- anon/authenticated의 쓰기는 RLS에서 거부된다(service_role만 우회 가능).
drop policy if exists "momomo_posts: public read" on public.momomo_posts;
create policy "momomo_posts: public read"
  on public.momomo_posts
  for select
  to anon, authenticated
  using (status = 'public');

-- 관리자 열쇠 (총괄관리자 전용, 해시만 저장, 공개 접근 차단)
create table if not exists public.momomo_admin_keys (
  id         int primary key check (id = 1),
  key_hash   text not null check (char_length(key_hash) = 64),
  updated_at timestamptz not null default now()
);
alter table public.momomo_admin_keys enable row level security;
revoke all on table public.momomo_admin_keys from anon;
revoke all on table public.momomo_admin_keys from authenticated;
grant all on table public.momomo_admin_keys to service_role;
-- 스타일 테마 설정 (발행인 선택): A 보그형 / B 엘르형 / C 바자형 / 자동 추천
create table if not exists public.momomo_site_settings (
  id int primary key check (id = 1),
  style_mode text not null default 'auto' check (style_mode in ('auto','manual')),
  style text check (style in ('a','b','c')),
  updated_at timestamptz not null default now()
);
insert into public.momomo_site_settings (id, style_mode, style)
values (1, 'auto', null)
on conflict (id) do nothing;
alter table public.momomo_site_settings enable row level security;
revoke all on public.momomo_site_settings from anon, authenticated;
-- 읽기는 /api/settings (service_role) 경유만 허용. 쓰기는 관리자 열쇠 인증 후 API 경유.


-- ===== ISSUE 01 콘텐츠 42건 =====
-- MOMOMO ISSUE 01 카드 DB 마이그레이션
-- Supabase 대시보드 > SQL Editor에 전체 붙여넣고 Run. 재실행해도 제목 기준 중복 삽입 없음.
-- 이전 호(issue00) 카드는 고정판 아카이브로 유지하므로 제외 (42건 삽입 대상).

-- 테스트 글 삭제
delete from public.momomo_posts where title = 'DB 연동 테스트';

insert into public.momomo_posts (title, body, section, author_name, status, image_url, created_at)
select v.title, v.body, v.section, v.author_name, v.status, v.image_url,
       timestamptz '2026-12-15 10:00:00+09' - (v.ord || ' minutes')::interval
from (values
  ('모모모 — 모델과 모델이 만나는 모임','촬영, 크로키, 프로필, 네트워킹. 모모모 단톡방 대표 이미지입니다.','activity','모모모','public','https://momomo-magazine.vercel.app/assets/photos/web/momomo-group.png',0),
  ('모모모 첫 공지 — 모델과 모델이 만나는 모임','안녕하세요! 모모모에 오신 것을 환영합니다. 💗

모모모는 현직 모델, 모델 지망생, 일반인, 사진작가, 영상 제작자가 함께하는 창작 커뮤니티입니다. 서로 사진을 찍어주고, 포트폴리오를 만들고, 크로키와 촬영 활동을 함께해요!

🌷 닉네임 규칙: 가입번호/닉네임/지역/성별 (예: 001/모모/서울/남). 닉네임은 가급적 두 글자, 가입번호는 운영진이 순서대로 부여합니다.

📷 활동 안내: 크로키, 촬영, 영상, 친목, 모집. 모델 경험이 없어도 누구나 참여할 수 있습니다.

💌 유료 모델 섭외는 커뮤니티에 공지하며, 촬영 조건과 보수를 사전에 안내합니다.

💗 규칙: 서로 존중하기, 동의 없는 사진·개인정보 공유 금지, 촬영·활용은 사전 동의 원칙.

🤖 모봇 명령어: /안내 /규칙 /이름 /모집 /촬영 /일정 /신고 /소개

서로의 모델이 되어주고, 함께 성장해요! 💗','activity','000/모모/서울/남','public','https://momomo-magazine.vercel.app/assets/photos/web/momomo-group.png',1),
  ('제1회 창립총회','2026년 12월 3일 목요일 오후 7시부터 9시까지 멘사코리아에서 제1회 창립총회가 열렸습니다. 참석 15명, 불참 5명.

총회에서는 멤버들 자기소개와 모모모의 발전 방향 논의, 운영진 구성을 했습니다.','activity','000/모모/서울/남','public','https://momomo-magazine.vercel.app/assets/photos/web/first-assembly.png',2),
  ('회원 76명, 창립총회 이후의 기록','모모모 전체 회원은 76명입니다. 회원번호가 아직 없는 회원이 27명, 번호가 겹치는 회원이 15명(004, 027, 031, 048, 049, 055, 066)입니다.

12월 3일 광화문 멘사코리아에서 제1회 창립총회를 열었고, 이후 촬영 후기와 구인 공고, 자료 공유가 대화의 중심이 됐습니다. 다음 신규 회원번호는 068로 안내된 이력이 있으며, 번호 없는 회원은 임의로 등록하지 않습니다.','members','모모모 기자 · 카톡 대화 집계','public',NULL,3),
  ('회원번호 안내 — 다음 신규 번호는 068','회원 표기는 번호/닉네임/지역/성별/역할 형식의 카톡 대화명을 그대로 사용합니다.

번호가 없는 회원이 27명으로 적지 않아, 새 회원이 들어올 때 번호를 안내하고 본인이 대화명을 바꾸는 시점에 명부에 반영하는 방식을 유지합니다. 중복 번호 15명은 확인이 필요한 항목으로 따로 관리합니다.','members','모모모 기자','public',NULL,4),
  ('톡게시판에 쌓인 공지와 일정','톡게시판에는 공지, 일정, 투표, 글 공유 등 19건이 올라와 있습니다. 창립총회 안내부터 친목벙 일정까지, 모임의 공식 기록이 이곳에 모입니다.

매거진의 일정안내와 구인 섹션은 이 게시판과 대화 내용을 바탕으로 정리합니다.','members','모모모 기자','public',NULL,5),
  ('친목벙 — 카페에서 커피 마시며 친목을 나눠요','12월 19일 토요일 14:00—16:00, 종로3가역 번트 서울에서 친목벙이 열립니다. 주최는 052/파츠/서울/남/포토, 정원은 6명, 비용은 엔빵입니다.

종료 후 세운상가 빈티지 촬영은 선택 일정입니다. 카메라 없이 가볍게 와도 되는 자리이니, 처음인 회원도 부담 없이 신청해 주세요.','schedule','052/파츠/서울/남/포토 주최','public',NULL,6),
  ('광화문 정기모임, 주 1회 준비 중','광화문에서 매주 만나는 정기모임을 준비하고 있습니다. 톡게시판 투표로 요일과 시간 의견을 모으는 중입니다.

창립총회가 열렸던 광화문 일대가 거점이 될 예정이며, 확정되면 일정안내 섹션에 먼저 공지합니다.','schedule','모모모 기자','public',NULL,7),
  ('[모모모] 12월 모델 구인 공고 7건','12월 4일 게시된 모델 구인 공고 묶음입니다. 서울 스튜디오 촬영 등 7건의 공고가 한 번에 공유됐습니다.

공고별 일정이 다르므로, 지원 전 대화 원문에서 날짜와 조건을 확인해 주세요. 날짜가 지난 건은 마감으로 봅니다.','jobs','000/모모/서울/남 게시','public',NULL,8),
  ('모델·출연 구인 (12/7 저녁)','성과발표회 현장 리포터 등 모델·출연 구인이 공유됐습니다. 촬영뿐 아니라 행사 출연까지 활동 범위가 넓어지고 있습니다.

지원 전 일정과 장소, 페이 조건을 원문에서 확인해 주세요.','jobs','000/모모/서울/남 게시','public',NULL,9),
  ('모델 구인 (페이 지급) 5건','페이가 지급되는 모델 구인 5건이 공유됐습니다. SNS 콘텐츠 촬영 등 상업 촬영이 포함돼 있습니다.

상업 촬영은 사용 범위와 기간을 계약 전에 꼭 확인하는 것을 권합니다.','jobs','000/모모/서울/남 게시','public',NULL,10),
  ('여성 모델 구인 2건','11월 26일 게시된 여성 모델 구인 2건입니다. 홍보영상 고객 역할 등 촬영 공고가 포함돼 있었습니다.

게시 후 시간이 지나 마감으로 표시합니다. 비슷한 공고는 구인 섹션에서 계속 업데이트됩니다.','jobs','000/모모/서울/남 게시','public',NULL,11),
  ('초보 사진가와 겨울 포트폴리오 함께 만들 모델','인물사진을 시작한 지 1년 가까이 된 010/브루/일산/남/포토가 봄·여름·가을에 이어 겨울 포트폴리오를 함께 만들 모델을 찾았습니다.

상호 포트폴리오 촬영은 컨셉과 결과물 공유 방식을 미리 정해 두면 좋습니다.','jobs','010/브루/일산/남/포토 게시','public',NULL,12),
  ('팝콘의 촬영 후기 — 유석·몽크와 함께','021/팝콘/경기/여가 049/유석/성남/남, 029/몽크/부천/남/포토와 촬영을 마치고 감사 인사를 남겼습니다.

촬영 후 후기를 나누는 문화가 자리 잡으면서, 다음 촬영 약속으로 자연스럽게 이어지고 있습니다.

인스타그램에서 보기: https://www.instagram.com/p/Dg6UQt8ks7w/','activity','M @__bbor_ · P @monk.photo','public','https://momomo-magazine.vercel.app/assets/photos/web/popcorn.jpg',13),
  ('크리스마스 촬영 스팟 — 용산공원','010/브루/일산/남/포토가 크리스마스로 꾸며진 용산공원을 촬영 스팟으로 추천했습니다.

연말 분위기의 야외 촬영지로, 해 진 뒤 조명과 함께 담으면 계절감이 살아납니다. 방문 전 운영 시간과 촬영 규정을 확인해 주세요.','activity','010/브루/일산/남/포토','public',NULL,14),
  ('미니앨범으로 남기는 촬영의 하루','029/몽크/부천/남/포토가 컴카드·프로필 촬영 가이드 PDF와, 촬영 결과물을 엮은 미니앨범(BOOR, LUYAH)을 공유했습니다. 회원들의 호응이 이어졌고, 웹에서 미니앨범을 만드는 도구도 소개됐습니다.

촬영 결과물을 한 권으로 남기는 방식은 모델 선물용으로도 인기가 높습니다.

미니앨범 보기: https://wizmonk.github.io/portfolio-minialbum/','activity','029/몽크/부천/남/포토','public','https://momomo-magazine.vercel.app/assets/photos/web/boor/page-1.jpg',15),
  ('컴카드와 프로필 촬영, 참고 자료 공유','컴카드와 프로필 촬영 시 참고할 정보를 정리한 가이드가 공유됐습니다. 처음 모델 활동을 시작하는 회원에게 특히 유용한 자료입니다.

자료는 대화에서 확인할 수 있으며, 매거진 자료실 섹션으로 옮기는 것을 검토 중입니다.','activity','029/몽크/부천/남/포토','public',NULL,16),
  ('화보 슬롯 01 — Winter Red','이번 호 대표 화보 자리입니다. 현재는 색면 플레이로 구성한 임시 지면이며, 모델·촬영자 동의가 확인된 실제 회원 사진으로 교체됩니다.

교체 우선순위는 표지 → 화보 → 갤러리 → 삽화 순입니다.','gallery','사진 슬롯 · 동의 확인 후 교체','public','https://momomo-magazine.vercel.app/assets/photos/web/gal1.jpg',17),
  ('화보 슬롯 02 — Noir','흑백 톤 화보 자리입니다. 실제 사진 교체 시 캡션에 대화명과 촬영자 크레딧을 함께 표기합니다.','gallery','사진 슬롯','public','https://momomo-magazine.vercel.app/assets/photos/web/gal2.jpg',18),
  ('화보 슬롯 03 — Golden Hour','노을 시간대 야외 촬영 화보 자리입니다. 원본은 GitHub 저장소 assets/photos/originals/ 폴더에 보관합니다.','gallery','사진 슬롯','public','https://momomo-magazine.vercel.app/assets/photos/web/gal3.jpg',19),
  ('화보 슬롯 04 — Velvet','벨벳과 촛불 무드의 스튜디오 화보 자리입니다. 투고로 받은 사진 중 검수를 거친 작품이 실립니다.','gallery','사진 슬롯','public','https://momomo-magazine.vercel.app/assets/photos/web/gal4.jpg',20),
  ('화보 슬롯 05 — Cream','밝은 톤의 데일리 화보 자리입니다. 호가 바뀔 때마다 배경과 예시 콘텐츠는 새로 교체됩니다.','gallery','사진 슬롯','public','https://momomo-magazine.vercel.app/assets/photos/web/gal5.jpg',21),
  ('화보 슬롯 06 — City Walk','스트리트 패션 화보 자리입니다. 세운상가·종로 일대 빈티지 촬영 결과물이 후보입니다.','gallery','사진 슬롯','public','https://momomo-magazine.vercel.app/assets/photos/web/gal6.jpg',22),
  ('기사·사진·자기소개 투고','기사, 사진, 자기소개, 구인·구직 소식을 보내 주세요. 검수를 거쳐 다음 호에 실립니다.

섹션 선택, 카톡 대화명, 사진 게재 동의 체크까지 한 번에 접수됩니다.

투고 양식 열기: https://github.com/wizmonk/momomo-magazine/issues/new?template=submission.yml','submit','투고 접수','public',NULL,24),
  ('BOOR 미니앨범','BOOR 미니앨범 PDF에서 추출한 페이지 화보입니다.

[페이지 이미지]
https://momomo-magazine.vercel.app/assets/photos/web/boor/page-1.jpg
https://momomo-magazine.vercel.app/assets/photos/web/boor/page-2.jpg
https://momomo-magazine.vercel.app/assets/photos/web/boor/page-3.jpg
https://momomo-magazine.vercel.app/assets/photos/web/boor/page-4.jpg
https://momomo-magazine.vercel.app/assets/photos/web/boor/page-5.jpg
https://momomo-magazine.vercel.app/assets/photos/web/boor/page-6.jpg
https://momomo-magazine.vercel.app/assets/photos/web/boor/page-7.jpg','gallery','PHOTO Monk','public','https://momomo-magazine.vercel.app/assets/photos/web/boor/page-2.jpg',25),
  ('LUYAH 미니앨범','푸른수목원 늦가을, LUYAH 미니앨범 페이지 화보입니다.

[페이지 이미지]
https://momomo-magazine.vercel.app/assets/photos/web/luyah/page-01.jpg
https://momomo-magazine.vercel.app/assets/photos/web/luyah/page-02.jpg
https://momomo-magazine.vercel.app/assets/photos/web/luyah/page-03.jpg
https://momomo-magazine.vercel.app/assets/photos/web/luyah/page-04.jpg
https://momomo-magazine.vercel.app/assets/photos/web/luyah/page-05.jpg
https://momomo-magazine.vercel.app/assets/photos/web/luyah/page-06.jpg
https://momomo-magazine.vercel.app/assets/photos/web/luyah/page-07.jpg
https://momomo-magazine.vercel.app/assets/photos/web/luyah/page-08.jpg
https://momomo-magazine.vercel.app/assets/photos/web/luyah/page-09.jpg
https://momomo-magazine.vercel.app/assets/photos/web/luyah/page-10.jpg
https://momomo-magazine.vercel.app/assets/photos/web/luyah/page-11.jpg','gallery','MODEL luyah · PHOTO Monk','public','https://momomo-magazine.vercel.app/assets/photos/web/luyah/page-01.jpg',26),
  ('컴카드 — 탈리','탈리 컴카드 촬영. H 165cm, B-W-H 40.5-33-42, Shoes 249.

인스타그램: https://www.instagram.com/aeum_mj716/','gallery','MOMOMO · MODEL','public','https://momomo-magazine.vercel.app/assets/photos/web/comp-talli.jpg',27),
  ('컴카드 — YOUNG','YOUNG 컴카드 촬영. H 179cm, C-W-H 39-30-35, Shoes 270.

인스타그램: https://www.instagram.com/sey_.s2/','gallery','MOMOMO · MODEL','public','https://momomo-magazine.vercel.app/assets/photos/web/comp-young.jpg',28),
  ('동대문 DDP 스트릿 스냅','@monk.photo 갤러리

인스타그램에서 보기: https://www.instagram.com/p/Dg6UQt8ks7w/','gallery','P @monk.photo','public','https://momomo-magazine.vercel.app/assets/photos/web/monk/01.jpg',29),
  ('빛이 좋던 늦은가을날 오후..','@monk.photo 갤러리

인스타그램에서 보기: https://www.instagram.com/p/DgCR4oakmoe/','gallery','P @monk.photo','public','https://momomo-magazine.vercel.app/assets/photos/web/monk/02.jpg',30),
  ('빛이 좋던 늦은가을날 오후..','@monk.photo 갤러리

인스타그램에서 보기: https://www.instagram.com/p/DgCRpTiEsUN/','gallery','P @monk.photo','public','https://momomo-magazine.vercel.app/assets/photos/web/monk/03.jpg',31),
  ('빛이 좋던 늦은가을날 오후..','@monk.photo 갤러리

인스타그램에서 보기: https://www.instagram.com/p/DgCRWP6kjfK/','gallery','P @monk.photo','public','https://momomo-magazine.vercel.app/assets/photos/web/monk/04.jpg',32),
  ('빛이 좋던 늦은가을날 오후..','@monk.photo 갤러리

인스타그램에서 보기: https://www.instagram.com/p/DgAEB-AEjpu/','gallery','P @monk.photo','public','https://momomo-magazine.vercel.app/assets/photos/web/monk/05.jpg',33),
  ('빛이 좋던 늦은가을날 오후..','@monk.photo 갤러리

인스타그램에서 보기: https://www.instagram.com/p/DgAB0buEvSt/','gallery','P @monk.photo','public','https://momomo-magazine.vercel.app/assets/photos/web/monk/06.jpg',34),
  ('빛이 좋던 늦은가을날 오후..','@monk.photo 갤러리

인스타그램에서 보기: https://www.instagram.com/p/DgABnO3kqVu/','gallery','P @monk.photo','public','https://momomo-magazine.vercel.app/assets/photos/web/monk/07.jpg',35),
  ('#밤촬영회 #정독도서관','@monk.photo 갤러리

인스타그램에서 보기: https://www.instagram.com/p/Df9ij2pEn9b/','gallery','P @monk.photo','public','https://momomo-magazine.vercel.app/assets/photos/web/monk/08.jpg',36),
  ('#밤촬영회 #정독도서관','@monk.photo 갤러리

인스타그램에서 보기: https://www.instagram.com/p/Dfy_VSxEkrW/','gallery','P @monk.photo','public','https://momomo-magazine.vercel.app/assets/photos/web/monk/09.jpg',37),
  ('#밤촬영회 #정독도서관','@monk.photo 갤러리

인스타그램에서 보기: https://www.instagram.com/p/Dfy_GCKEvR4/','gallery','P @monk.photo','public','https://momomo-magazine.vercel.app/assets/photos/web/monk/10.jpg',38),
  ('#밤촬영회 #정독도서관','@monk.photo 갤러리

인스타그램에서 보기: https://www.instagram.com/p/Dfwuj7_EnJL/','gallery','P @monk.photo','public','https://momomo-magazine.vercel.app/assets/photos/web/monk/11.jpg',39),
  ('#밤촬영회 #정독도서관','@monk.photo 갤러리

인스타그램에서 보기: https://www.instagram.com/p/DfwuRaKEtMT/','gallery','P @monk.photo','public','https://momomo-magazine.vercel.app/assets/photos/web/monk/12.jpg',40),
  ('모델 컴카드 프로필 촬영 가이드','컴카드와 프로필 촬영을 처음 준비하는 모델을 위한 가이드입니다.

가이드 PDF 보기: https://momomo-magazine.vercel.app/assets/guides/korean-model-beginner-guide.pdf','activity','모모모','public','https://momomo-magazine.vercel.app/assets/photos/web/guide-beginner-01.jpg',41),
  ('모델 촬영 가이드','촬영 현장에서 바로 쓰는 모델 촬영 가이드입니다.

가이드 PDF 보기: https://momomo-magazine.vercel.app/assets/guides/model-shoot-guide.pdf','activity','모모모','public','https://momomo-magazine.vercel.app/assets/photos/web/guide-shoot-01.jpg',42)
) as v(title, body, section, author_name, status, image_url, ord)
where not exists (select 1 from public.momomo_posts p where p.title = v.title);

grant all on public.momomo_site_settings to service_role;
