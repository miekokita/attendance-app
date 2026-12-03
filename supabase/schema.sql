-- 勤怠アプリ（顔認識つき）単独版 / Supabase スキーマ
-- Supabase の SQL Editor に貼り付けて実行してください。
-- 検証用プロトタイプのため、anon キーで読み書きできるポリシーにしています。
-- ★ 本番運用の前に、必ず認証（Supabase Auth）とポリシーの締め直しを行ってください。

create extension if not exists pgcrypto;

-- 従業員マスタ
create table if not exists public.employees (
  id uuid primary key default gen_random_uuid(),
  department text not null default '',
  furigana text not null default '',
  name text not null,
  birth_date date,
  hire_date date,
  resign_date date,
  pay_type text not null default 'hourly' check (pay_type in ('hourly', 'monthly')),
  hourly_wage integer,
  monthly_salary integer,
  pin_hash text, -- 4桁PINのSHA-256ハッシュ（平文は保存しない）
  standard_break_minutes integer not null default 0,
  face_count integer not null default 0,
  created_at timestamptz not null default now()
);

-- 打刻
create table if not exists public.punches (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  kind text not null check (kind in ('in', 'out')),
  method text not null check (method in ('face', 'pin', 'provisional')),
  status text not null default 'confirmed' check (status in ('confirmed', 'pending', 'rejected')),
  similarity numeric,
  processing_seconds numeric,
  photo_data_url text,
  break_minutes integer, -- 退勤打刻に付ける休憩（分）。後から変更可
  created_at timestamptz not null default now()
);
create index if not exists punches_employee_created_idx
  on public.punches (employee_id, created_at);

-- 顔判定の試行ログ（検証用）
create table if not exists public.face_attempt_logs (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid references public.employees(id) on delete set null,
  result text not null, -- 例: matched / no_match / no_face / error / pin_ok / pin_failed / provisional
  reason text,
  similarity numeric,
  created_at timestamptz not null default now()
);

-- アプリ設定（しきい値など）
create table if not exists public.settings (
  key text primary key,
  value jsonb not null
);
insert into public.settings (key, value)
values ('similarity_threshold', '90'::jsonb)
on conflict (key) do nothing;

-- Row Level Security（検証用に anon へ全許可。本番前に締めること）
alter table public.employees enable row level security;
alter table public.punches enable row level security;
alter table public.face_attempt_logs enable row level security;
alter table public.settings enable row level security;

drop policy if exists "prototype anon all" on public.employees;
drop policy if exists "prototype anon all" on public.punches;
drop policy if exists "prototype anon all" on public.face_attempt_logs;
drop policy if exists "prototype anon all" on public.settings;

create policy "prototype anon all" on public.employees
  for all to anon, authenticated using (true) with check (true);
create policy "prototype anon all" on public.punches
  for all to anon, authenticated using (true) with check (true);
create policy "prototype anon all" on public.face_attempt_logs
  for all to anon, authenticated using (true) with check (true);
create policy "prototype anon all" on public.settings
  for all to anon, authenticated using (true) with check (true);
