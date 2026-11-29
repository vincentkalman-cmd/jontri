-- Stripe billing (Build 1). Run once in the Supabase SQL Editor.
-- stripe_customer_id and stripe_subscription_id already exist (client lifecycle migration).

alter table public.clients add column if not exists paid_at timestamptz;

update public.clients
set billing_status = null
where billing_status is not null and billing_status not in ('unpaid', 'paid', 'past_due', 'canceled');

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'clients_billing_status_check') then
    alter table public.clients add constraint clients_billing_status_check
      check (billing_status is null or billing_status in ('unpaid', 'paid', 'past_due', 'canceled'));
  end if;
end $$;

create index if not exists clients_stripe_subscription_id_idx on public.clients (stripe_subscription_id);

-- Webhook idempotency: one row per processed Stripe event. Service role only (RLS on, no policies).
create table if not exists public.stripe_events (
  id text primary key,
  type text not null,
  received_at timestamptz not null default now()
);
alter table public.stripe_events enable row level security;
