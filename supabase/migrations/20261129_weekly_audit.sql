-- Weekly service audit (Build 2b). Run once in the Supabase SQL Editor.
create table if not exists public.weekly_audits (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  week_start date not null,
  checks jsonb not null default '[]'::jsonb,
  summary jsonb not null default '{}'::jsonb,
  status text not null check (status in ('healthy', 'attention')),
  sent_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (slug, week_start)
);
alter table public.weekly_audits enable row level security;

create table if not exists public.chat_events (
  id bigint generated always as identity primary key,
  slug text not null,
  kind text not null check (kind in ('conversation', 'lead')),
  created_at timestamptz not null default now()
);
create index if not exists chat_events_slug_created_idx on public.chat_events (slug, created_at);
alter table public.chat_events enable row level security;
