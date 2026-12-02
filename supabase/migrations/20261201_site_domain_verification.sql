-- Website 3b review fix: keep Vercel's TXT verification records so the domain card still shows them after a reload.
alter table public.sites add column if not exists domain_verification jsonb;
