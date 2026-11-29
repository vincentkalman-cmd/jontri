-- Leads hub + website mockups. Service role only (RLS on, no policies).

create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(email)),
  name text,
  phone text,
  company text,
  website text,
  status text not null default 'new' check (status in ('new','contacted','booked','signed_up','closed')),
  events jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_activity_at timestamptz not null default now(),
  reminded_at timestamptz
);
create index if not exists leads_status_created_idx on public.leads (status, created_at);
create index if not exists leads_last_activity_idx on public.leads (last_activity_at desc);
alter table public.leads enable row level security;

create table if not exists public.mockups (
  id text primary key check (id ~ '^[A-Za-z0-9_-]{22}$'),
  email text not null,
  site text not null,
  business_name text,
  status text not null default 'building' check (status in ('building','ready','failed')),
  html text check (html is null or length(html) <= 300000),
  error text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '60 days')
);
alter table public.mockups enable row level security;

create table if not exists public.mockup_usage (
  day  date primary key,
  runs integer not null default 0 check (runs >= 0)
);
alter table public.mockup_usage enable row level security;

create or replace function public.claim_mockup_run(p_limit integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  claimed boolean;
begin
  insert into public.mockup_usage as u (day, runs)
  values ((now() at time zone 'utc')::date, 1)
  on conflict (day) do update
    set runs = u.runs + 1
    where u.runs < p_limit
  returning true into claimed;
  return coalesce(claimed, false);
end;
$$;

revoke all on function public.claim_mockup_run(integer) from public, anon, authenticated;
grant execute on function public.claim_mockup_run(integer) to service_role;
