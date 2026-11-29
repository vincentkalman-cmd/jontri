-- Client sign-in with email and password. Applied by Claude via the Supabase connection.
create table if not exists public.client_accounts (
  email text primary key,
  password_hash text,
  session_version int not null default 1,
  failed_count int not null default 0,
  locked_until timestamptz,
  password_set_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.client_accounts enable row level security;

create table if not exists public.login_tokens (
  token_hash text primary key,
  email text not null,
  purpose text not null check (purpose in ('set', 'reset')),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists login_tokens_email_idx on public.login_tokens (email);
alter table public.login_tokens enable row level security;
