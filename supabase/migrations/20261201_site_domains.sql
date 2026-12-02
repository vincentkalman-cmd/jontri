-- Website 3b: live sites on subdomains and client domains, contact-form leads.
alter table public.sites add column if not exists subdomain text;
alter table public.sites add column if not exists domain text;
alter table public.sites add column if not exists domain_status text;
alter table public.sites add column if not exists domain_error text;
alter table public.sites add column if not exists domain_added_at timestamptz;
alter table public.sites add column if not exists domain_checked_at timestamptz;
alter table public.sites add column if not exists live_version int;
alter table public.sites add column if not exists live_at timestamptz;
alter table public.sites add column if not exists domain_live_at timestamptz;
alter table public.sites add column if not exists nudged_at timestamptz;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'sites_domain_status_check') then
    alter table public.sites add constraint sites_domain_status_check check (domain_status is null or domain_status in ('pending', 'verified', 'error'));
  end if;
end $$;
create unique index if not exists sites_subdomain_key on public.sites (subdomain) where subdomain is not null;
create unique index if not exists sites_domain_key on public.sites (domain) where domain is not null;

create table if not exists public.site_leads (
  id bigint generated always as identity primary key,
  slug text not null,
  name text,
  email text,
  phone text,
  message text,
  extra jsonb not null default '{}'::jsonb,
  ip_hash text,
  emailed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists site_leads_slug_created_idx on public.site_leads (slug, created_at);
alter table public.site_leads enable row level security;
