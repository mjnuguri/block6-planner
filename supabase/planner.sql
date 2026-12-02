-- Block 6 플래너: Supabase SQL Editor에서 한 번 실행하세요. (여러 번 실행해도 안전해요)
-- 모든 테이블은 본인 데이터만 읽고 쓸 수 있어요 (auth.uid() = user_id).
--
-- [필기(ink) 데이터 형식] planner_days.ink / note_ink, planner_blocks.ink 에 jsonb로 저장해요.
--   { "v": 1, "ar": 3.2,               -- 필기면의 가로:세로 비율 (모든 기기에서 같은 비율로 그려요)
--     "strokes": [ { "id": "k3x9a1",    -- 획 고유 id (지우기·동기화 병합용)
--                    "t": "pen" | "hl", -- 펜 / 형광펜
--                    "c": "k",          -- 색 토큰: k 검정 · b 파랑 · r 빨강 · y 노랑 · m 민트 · p 핑크 (테마에 맞춰 그려요)
--                    "w": 0.0042,       -- 굵기 (필기면 가로 폭 대비 비율)
--                    "pr": 1,           -- 1이면 실제 필압(애플펜슬), 0이면 속도로 흉내
--                    "p": [[x, y, pressure], ...] } ] }
--   x, y 는 필기면 가로·세로 기준 0~1로 정규화한 상대 좌표, pressure 는 0~1 필압이에요.
--   그래서 아이패드에서 쓴 손글씨가 맥북·아이폰에서도 같은 위치·같은 비율로 보여요.

create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

-- 목표: 연간 → 월간 핵심 키워드 → 주간 블럭 배분
create table if not exists public.planner_goals (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  level       text not null check (level in ('year','month','week')),
  period      text not null,               -- year: '2027' · month: '2027-01' · week: '2027-01-04'(그 주 월요일)
  parent_id   uuid references public.planner_goals(id) on delete set null,  -- 월간→연간, 주간→월간
  title       text not null default '',    -- 목표 / 핵심 키워드
  color       text not null default '',
  target      int check (target is null or target between 0 and 42),  -- 주간: 이번 주에 배정할 블럭 수
  done        boolean not null default false,
  sort        int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists planner_goals_user on public.planner_goals (user_id, level, period);
drop trigger if exists trg_planner_goals_touch on public.planner_goals;
create trigger trg_planner_goals_touch before update on public.planner_goals for each row execute function public.touch_updated_at();

-- 하루 페이지: 오늘의 한 줄, 미룬 일 보관함, 자유 필기 노트, 하루 회고
create table if not exists public.planner_days (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  day         date not null,
  focus       text not null default '',          -- 오늘의 한 줄 (가장 중요한 것)
  inbox       jsonb not null default '[]'::jsonb, -- 블럭에 아직 못 넣은 일 [{id, text, from}]
  note_text   text not null default '',          -- 자유 노트(타이핑)
  note_ink    jsonb not null default '{}'::jsonb, -- 자유 노트(필기)
  ink         jsonb not null default '{}'::jsonb, -- 하루 페이지 상단 필기
  review      text not null default '',          -- 하루 회고
  mood        int check (mood is null or mood between 1 and 5),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (user_id, day)
);
drop trigger if exists trg_planner_days_touch on public.planner_days;
create trigger trg_planner_days_touch before update on public.planner_days for each row execute function public.touch_updated_at();

-- 6블럭: slot 0~5 = 오전1·오전2·오후1·오후2·저녁1·저녁2
create table if not exists public.planner_blocks (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  day         date not null,
  slot        int not null check (slot between 0 and 5),
  keyword     text not null default '',          -- 행동 키워드 (먼저 적는 것)
  detail      text not null default '',          -- 메모 / 세부 할 일
  time_hint   text not null default '',          -- 선택: '09:00-11:00'
  tag         text not null default 'normal' check (tag in ('core','normal','rest')),
  status      text not null default 'todo' check (status in ('todo','doing','done','moved')),
  goal_id     uuid references public.planner_goals(id) on delete set null,  -- 주간 목표 배분
  check_note  text not null default '',          -- Check: 한 줄 회고
  act_note    text not null default '',          -- Act: 다음엔 이렇게
  ink         jsonb not null default '{}'::jsonb, -- 블럭 위 필기
  moved_to    date,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint planner_blocks_slot_uq unique (user_id, day, slot) deferrable initially deferred
);
create index if not exists planner_blocks_user_day on public.planner_blocks (user_id, day);
drop trigger if exists trg_planner_blocks_touch on public.planner_blocks;
create trigger trg_planner_blocks_touch before update on public.planner_blocks for each row execute function public.touch_updated_at();

-- 권한과 RLS
do $$
declare t text;
begin
  foreach t in array array['planner_goals','planner_days','planner_blocks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "own rows" on public.%I', t);
    execute format('create policy "own rows" on public.%I for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id)', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    -- 실시간 동기화 (다른 기기에서 바뀌면 바로 반영)
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- ---------- 필기 병합 (두 기기가 동시에 써도 획이 사라지지 않게) ----------
-- 기기는 필기 전체를 덮어쓰지 않고 "추가한 획 / 지운 획 id"만 보내요. 서버가 지금 값에 합쳐요.
create or replace function public.planner_ink_merge(cur jsonb, p_add jsonb, p_del text[], p_ar numeric)
returns jsonb language sql immutable as $$
  with base as (
    select s, ord from jsonb_array_elements(coalesce(cur -> 'strokes', '[]'::jsonb)) with ordinality as t(s, ord)
  ), kept as (
    select s, ord from base where not ((s ->> 'id') = any (coalesce(p_del, '{}')))
    union all
    select a, 1000000 + ord from jsonb_array_elements(coalesce(p_add, '[]'::jsonb)) with ordinality as u(a, ord)
    where not ((a ->> 'id') = any (coalesce(p_del, '{}')))
      and not exists (select 1 from base b where b.s ->> 'id' = a ->> 'id')
  )
  select jsonb_build_object('v', 1, 'ar', coalesce((cur ->> 'ar')::numeric, p_ar),
    'strokes', coalesce((select jsonb_agg(s order by ord) from kept), '[]'::jsonb))
$$;

create or replace function public.planner_block_ink(p_id uuid, p_day date, p_slot int, p_add jsonb, p_del text[], p_ar numeric)
returns timestamptz language plpgsql security invoker set search_path = public as $$
declare t timestamptz;
begin
  insert into public.planner_blocks (id, user_id, day, slot) values (p_id, auth.uid(), p_day, p_slot) on conflict (id) do nothing;
  update public.planner_blocks set ink = public.planner_ink_merge(ink, p_add, p_del, p_ar)
   where id = p_id and user_id = auth.uid() returning updated_at into t;
  return t;
end $$;

create or replace function public.planner_day_ink(p_day date, p_field text, p_add jsonb, p_del text[], p_ar numeric)
returns timestamptz language plpgsql security invoker set search_path = public as $$
declare t timestamptz;
begin
  insert into public.planner_days (user_id, day) values (auth.uid(), p_day) on conflict (user_id, day) do nothing;
  if p_field = 'note_ink' then
    update public.planner_days set note_ink = public.planner_ink_merge(note_ink, p_add, p_del, p_ar)
     where user_id = auth.uid() and day = p_day returning updated_at into t;
  else
    update public.planner_days set ink = public.planner_ink_merge(ink, p_add, p_del, p_ar)
     where user_id = auth.uid() and day = p_day returning updated_at into t;
  end if;
  return t;
end $$;

revoke all on function public.planner_block_ink(uuid, date, int, jsonb, text[], numeric) from public, anon;
revoke all on function public.planner_day_ink(date, text, jsonb, text[], numeric) from public, anon;
grant execute on function public.planner_block_ink(uuid, date, int, jsonb, text[], numeric) to authenticated;
grant execute on function public.planner_day_ink(date, text, jsonb, text[], numeric) to authenticated;

-- ---------- 반복 블럭 · 아침 계획 / 저녁 회고 ----------
create table if not exists public.planner_routines (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  keyword     text not null default '',
  detail      text not null default '',
  tag         text not null default 'normal' check (tag in ('core','normal','rest')),
  slot        int not null default 0 check (slot between 0 and 5),   -- 들어갈 칸 (차 있으면 다음 빈 칸)
  dows        int[] not null default '{1,2,3,4,5}',                  -- 요일: 0 일 · 1 월 … 6 토
  time_hint   text not null default '',
  active      boolean not null default true,
  sort        int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
drop trigger if exists trg_planner_routines_touch on public.planner_routines;
create trigger trg_planner_routines_touch before update on public.planner_routines for each row execute function public.touch_updated_at();

alter table public.planner_blocks add column if not exists routine_id uuid references public.planner_routines(id) on delete set null;
alter table public.planner_blocks drop constraint if exists planner_blocks_status_check;
alter table public.planner_blocks add constraint planner_blocks_status_check check (status in ('todo','doing','done','moved','skip'));
alter table public.planner_days add column if not exists planned_at  timestamptz;          -- 아침 계획을 마친 시각
alter table public.planner_days add column if not exists reviewed_at timestamptz;          -- 저녁 회고를 마친 시각
alter table public.planner_days add column if not exists seeded jsonb not null default '[]'::jsonb;  -- 이 날 이미 넣은 반복 블럭 id (지워도 다시 안 생기게)

do $$
begin
  alter table public.planner_routines enable row level security;
  drop policy if exists "own rows" on public.planner_routines;
  create policy "own rows" on public.planner_routines for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
  grant select, insert, update, delete on public.planner_routines to authenticated;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'planner_routines') then
    alter publication supabase_realtime add table public.planner_routines;
  end if;
end $$;

-- ---------- 블럭 타이머 ----------
-- sessions: [{ "s": 시작 시각, "e": 끝 시각(진행 중이면 null), "m": "free" | "pomo" }]
-- 실제 걸린 시간 = 세션 길이의 합. 진행 중인 세션이 있으면 모든 기기에서 타이머가 같이 보여요.
alter table public.planner_blocks add column if not exists sessions jsonb not null default '[]'::jsonb;

-- ---------- 알림 (웹 푸시) ----------
-- 기기마다 푸시 구독 하나. 아이폰·아이패드는 '홈 화면에 추가'한 앱에서만 받을 수 있어요.
create table if not exists public.planner_push_subs (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  ua          text not null default '',
  last_ok     timestamptz,
  created_at  timestamptz not null default now()
);
-- 알림 설정 (계정마다 하나 · 모든 기기 공통)
create table if not exists public.planner_notify (
  user_id     uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  tz          text not null default 'Asia/Seoul',
  am_on       boolean not null default true,  am_time text not null default '08:00',   -- 아침 계획
  pm_on       boolean not null default true,  pm_time text not null default '21:30',   -- 저녁 회고
  blk_on      boolean not null default true,  blk_lead int not null default 5 check (blk_lead between 0 and 60),  -- 블럭 시작 n분 전
  pomo_on     boolean not null default true,                                           -- 뽀모도로 25분 끝 (앱을 닫아 둬도)
  updated_at  timestamptz not null default now()
);
-- 보낸 알림 기록 (같은 알림 두 번 안 보내게) · 앱에서는 볼 수 없어요
create table if not exists public.planner_push_log (
  user_id uuid not null references auth.users(id) on delete cascade,
  key     text not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, key)
);
do $$
declare t text;
begin
  foreach t in array array['planner_push_subs','planner_notify'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "own rows" on public.%I', t);
    execute format('create policy "own rows" on public.%I for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id)', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
  alter table public.planner_push_log enable row level security;   -- 정책 없음 = 서버(서비스 키)만
end $$;
-- 매분 알림 함수 실행: pg_cron + pg_net (비밀값이 들어가므로 일정 등록 SQL은 저장소에 두지 않아요)
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- ---------- AI 주간 회고 ----------
create table if not exists public.planner_week_reviews (
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  week        date not null,                        -- 그 주 월요일
  ai          jsonb not null default '{}'::jsonb,   -- AI가 만든 회고
  note        text not null default '',             -- 내 한 줄 다짐
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (user_id, week)
);
do $$
begin
  alter table public.planner_week_reviews enable row level security;
  drop policy if exists "own rows" on public.planner_week_reviews;
  create policy "own rows" on public.planner_week_reviews for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
  grant select, insert, update, delete on public.planner_week_reviews to authenticated;
end $$;

-- ---------- 월간 펼침 ----------
-- 월간 달력 위 필기는 그달 1일의 planner_days.month_ink 에 저장해요
alter table public.planner_days add column if not exists month_ink jsonb not null default '{}'::jsonb;
create or replace function public.planner_day_ink(p_day date, p_field text, p_add jsonb, p_del text[], p_ar numeric)
returns timestamptz language plpgsql security invoker set search_path = public as $$
declare t timestamptz;
begin
  insert into public.planner_days (user_id, day) values (auth.uid(), p_day) on conflict (user_id, day) do nothing;
  if p_field = 'note_ink' then
    update public.planner_days set note_ink = public.planner_ink_merge(note_ink, p_add, p_del, p_ar)
     where user_id = auth.uid() and day = p_day returning updated_at into t;
  elsif p_field = 'month_ink' then
    update public.planner_days set month_ink = public.planner_ink_merge(month_ink, p_add, p_del, p_ar)
     where user_id = auth.uid() and day = p_day returning updated_at into t;
  else
    update public.planner_days set ink = public.planner_ink_merge(ink, p_add, p_del, p_ar)
     where user_id = auth.uid() and day = p_day returning updated_at into t;
  end if;
  return t;
end $$;

-- ---------- 과목 · 시험 D-day ----------
-- 과목마다 주간 목표 시간, 시험 날짜, 시험 범위(총량·단위)와 지금까지 한 양을 둬요.
create table if not exists public.planner_subjects (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name            text not null default '',
  color           text not null default '#5b7cfa',
  weekly_goal_min int  not null default 0,
  exam_name       text not null default '',
  exam_date       date,
  total_units     int  not null default 0,
  unit_label      text not null default '쪽',
  done_units      int  not null default 0,
  review_days     int  not null default 3,      -- 시험 전 복습으로 비워 둘 날
  active          boolean not null default true,
  sort            int  not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
drop trigger if exists trg_planner_subjects_touch on public.planner_subjects;
create trigger trg_planner_subjects_touch before update on public.planner_subjects for each row execute function public.touch_updated_at();
alter table public.planner_blocks add column if not exists subject_id uuid references public.planner_subjects(id) on delete set null;
alter table public.planner_blocks add column if not exists units int not null default 0;   -- 이 블럭에서 나간 진도

do $$
begin
  alter table public.planner_subjects enable row level security;
  drop policy if exists "own rows" on public.planner_subjects;
  create policy "own rows" on public.planner_subjects for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
  grant select, insert, update, delete on public.planner_subjects to authenticated;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'planner_subjects') then
    alter publication supabase_realtime add table public.planner_subjects;
  end if;
end $$;

-- ---------- 간격 반복 복습 ----------
-- 공부한 내용을 1 · 3 · 7 · 14 · 30 · 60일 뒤에 다시 떠올려요. stage = 지금 몇 번째 간격인지.
create table if not exists public.planner_recalls (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  subject_id  uuid references public.planner_subjects(id) on delete set null,
  block_id    uuid,                                   -- 등록한 블럭 (블럭이 지워져도 복습은 남아요)
  title       text not null default '',
  note        text not null default '',
  src_day     date not null default current_date,
  stage       int  not null default 0,
  due         date not null default current_date + 1,
  done        boolean not null default false,          -- 마지막 간격까지 끝냄
  history     jsonb not null default '[]'::jsonb,      -- [{ "d": 날짜, "r": "good"|"hard"|"again" }]
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists planner_recalls_due on public.planner_recalls(user_id, done, due);
drop trigger if exists trg_planner_recalls_touch on public.planner_recalls;
create trigger trg_planner_recalls_touch before update on public.planner_recalls for each row execute function public.touch_updated_at();

do $$
begin
  alter table public.planner_recalls enable row level security;
  drop policy if exists "own rows" on public.planner_recalls;
  create policy "own rows" on public.planner_recalls for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
  grant select, insert, update, delete on public.planner_recalls to authenticated;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'planner_recalls') then
    alter publication supabase_realtime add table public.planner_recalls;
  end if;
end $$;

-- ---------- 순공 시간 · 딴짓 기록 ----------
-- distractions: [{ "s": 시작, "e": 끝(딴짓 중이면 null), "k": 이유 }] — 타이머 시간에서 빼면 순공 시간
alter table public.planner_blocks add column if not exists distractions jsonb not null default '[]'::jsonb;

-- ---------- AI 퀴즈 · 오답노트 ----------
-- 퀴즈에서 틀린 문제만 남겨요. 다시 풀어 2번 연속 맞히면 해결(done).
create table if not exists public.planner_wrongs (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  subject_id  uuid references public.planner_subjects(id) on delete set null,
  block_id    uuid,
  source      text not null default '',              -- 어디서 나온 문제인지 (블럭 키워드 등)
  kind        text not null default 'mc' check (kind in ('mc','ox','short')),
  q           text not null default '',
  choices     jsonb not null default '[]'::jsonb,
  answer      text not null default '',
  explain     text not null default '',
  concept     text not null default '',
  my_answer   text not null default '',
  wrong_count int  not null default 1,
  streak      int  not null default 0,
  status      text not null default 'open' check (status in ('open','done')),
  due         date not null default current_date + 1,
  last_at     timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists planner_wrongs_open on public.planner_wrongs(user_id, status, due);
drop trigger if exists trg_planner_wrongs_touch on public.planner_wrongs;
create trigger trg_planner_wrongs_touch before update on public.planner_wrongs for each row execute function public.touch_updated_at();

do $$
begin
  alter table public.planner_wrongs enable row level security;
  drop policy if exists "own rows" on public.planner_wrongs;
  create policy "own rows" on public.planner_wrongs for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
  grant select, insert, update, delete on public.planner_wrongs to authenticated;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'planner_wrongs') then
    alter publication supabase_realtime add table public.planner_wrongs;
  end if;
end $$;

-- ---------- 세션 길이 ----------
-- 과목마다 뽀모도로 기본 길이(집중·휴식 분). 비워 두면 기기 설정을 따라요.
alter table public.planner_subjects add column if not exists session_min int;
alter table public.planner_subjects add column if not exists rest_min int;

-- ---------- PDF 교재 · 페이지 필기 ----------
-- PDF 파일은 Storage 'planner-pdf' 버킷의 {user_id}/{book_id}.pdf 에, 페이지마다 필기는 planner_book_pages 에.
create table if not exists public.planner_books (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  subject_id  uuid references public.planner_subjects(id) on delete set null,
  title       text not null default '',
  path        text not null default '',
  pages       int  not null default 0,
  size        bigint not null default 0,
  last_page   int  not null default 1,
  page_ar     numeric not null default 0.707,
  sort        int  not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create table if not exists public.planner_book_pages (
  id          uuid primary key,                         -- 책 id 앞 24자리 + 페이지 번호 (기기마다 같은 id)
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  book_id     uuid not null references public.planner_books(id) on delete cascade,
  page        int  not null,
  ink         jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (user_id, book_id, page)
);
drop trigger if exists trg_planner_books_touch on public.planner_books;
create trigger trg_planner_books_touch before update on public.planner_books for each row execute function public.touch_updated_at();
drop trigger if exists trg_planner_book_pages_touch on public.planner_book_pages;
create trigger trg_planner_book_pages_touch before update on public.planner_book_pages for each row execute function public.touch_updated_at();

create or replace function public.planner_page_ink(p_id uuid, p_book uuid, p_page int, p_add jsonb, p_del text[], p_ar numeric)
returns timestamptz language plpgsql security invoker set search_path = public as $$
declare t timestamptz;
begin
  insert into public.planner_book_pages (id, user_id, book_id, page) values (p_id, auth.uid(), p_book, p_page) on conflict (id) do nothing;
  update public.planner_book_pages set ink = public.planner_ink_merge(ink, p_add, p_del, p_ar)
   where id = p_id and user_id = auth.uid() returning updated_at into t;
  return t;
end $$;
revoke all on function public.planner_page_ink(uuid, uuid, int, jsonb, text[], numeric) from public, anon;
grant execute on function public.planner_page_ink(uuid, uuid, int, jsonb, text[], numeric) to authenticated;

do $$
declare t text;
begin
  foreach t in array array['planner_books', 'planner_book_pages'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "own rows" on public.%I', t);
    execute format('create policy "own rows" on public.%I for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id)', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- Storage: 비공개 버킷, 자기 폴더({user_id}/...)만
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('planner-pdf', 'planner-pdf', false, 52428800, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = 52428800, allowed_mime_types = array['application/pdf'];
drop policy if exists "planner-pdf own read" on storage.objects;
drop policy if exists "planner-pdf own insert" on storage.objects;
drop policy if exists "planner-pdf own update" on storage.objects;
drop policy if exists "planner-pdf own delete" on storage.objects;
create policy "planner-pdf own read" on storage.objects for select to authenticated using (bucket_id = 'planner-pdf' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "planner-pdf own insert" on storage.objects for insert to authenticated with check (bucket_id = 'planner-pdf' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "planner-pdf own update" on storage.objects for update to authenticated using (bucket_id = 'planner-pdf' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "planner-pdf own delete" on storage.objects for delete to authenticated using (bucket_id = 'planner-pdf' and (storage.foldername(name))[1] = auth.uid()::text);

-- 교재 책갈피: [{p: 쪽, t: 메모}]
alter table public.planner_books add column if not exists bookmarks jsonb not null default '[]'::jsonb;
