-- MOMOMO 관리자 열쇠 DB 관리 (총괄관리자 전용)
-- Supabase SQL Editor에서 실행. 여러 번 실행해도 안전.
-- 열쇠 원문은 저장하지 않고 SHA-256 해시만 저장한다.
-- RLS 활성화 + anon/authenticated 권한 회수 = 공개 접근 완전 차단.
-- 읽기/쓰기는 서버 함수(service_role)만 수행한다.

create table if not exists public.admin_keys (
  id         int primary key check (id = 1),
  key_hash   text not null check (char_length(key_hash) = 64),
  updated_at timestamptz not null default now()
);

alter table public.admin_keys enable row level security;
revoke all on table public.admin_keys from anon;
revoke all on table public.admin_keys from authenticated;
grant all on table public.admin_keys to service_role;
-- 정책을 만들지 않으므로 anon/authenticated는 어떤 행도 볼 수 없다.
