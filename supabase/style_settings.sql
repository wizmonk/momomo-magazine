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
