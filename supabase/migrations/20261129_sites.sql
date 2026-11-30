-- Website build 3a. Applied by Claude via the Supabase connection.
create table if not exists public.sites (
  slug text primary key,
  preview_token text not null unique,
  status text not null default 'building' check (status in ('building','owner_review','client_review','changes','client_approved','failed')),
  draft_version int,
  approved_version int,
  instructions text not null default '',
  client_notes jsonb not null default '[]'::jsonb,
  error text,
  build_started_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.sites enable row level security;

create table if not exists public.site_versions (
  id bigint generated always as identity primary key,
  slug text not null,
  version int not null,
  plan jsonb not null,
  layout jsonb not null,
  pages jsonb not null,
  created_at timestamptz not null default now(),
  unique (slug, version)
);
alter table public.site_versions enable row level security;

-- Review fix: separate owner preview link (drafts) from the client's (approved only).
alter table public.sites add column if not exists owner_token text;
update public.sites set owner_token = replace(replace(replace(encode(gen_random_bytes(16), 'base64'), '+', '-'), '/', '_'), '=', '') where owner_token is null;
alter table public.sites alter column owner_token set not null;
create unique index if not exists sites_owner_token_key on public.sites (owner_token);
