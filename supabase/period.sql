-- 구인·일정안내 기간 항목 (시작일/종료일/시작시간/종료시간) 컬럼 추가
-- 실행: Supabase 대시보드 > SQL Editor에 붙여넣고 Run (여러 번 실행해도 안전)
--
-- start_date / end_date : 기간 날짜 (구인 모집 기간, 일정 날짜). 둘 다 선택 입력.
-- start_time / end_time : 시간 (옵션). 날짜 없이 시간만 넣는 것도 허용한다.
-- 공개 화면에서는 종료일(일정은 종료일이 없으면 시작일)이 지나면 자동으로 숨겨진다.
-- 기존 글은 전부 null(기간 없음)로, 기존 표시 방식 그대로 쓰인다.

alter table public.posts add column if not exists start_date date;
alter table public.posts add column if not exists end_date   date;
alter table public.posts add column if not exists start_time time;
alter table public.posts add column if not exists end_time   time;

-- 기간이 거꾸로 들어가지 않도록 방어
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

-- 종료일 지난 구인·일정 정리/조회용 인덱스
create index if not exists posts_public_end_date_idx
  on public.posts (end_date)
  where status = 'public' and end_date is not null;
