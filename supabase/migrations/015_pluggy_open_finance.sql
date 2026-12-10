-- =============================================================================
-- Migration 015: Integração Open Finance (Pluggy / Meu Pluggy)
-- =============================================================================
-- Adiciona tabela de conexões Pluggy e chaves externas para deduplicação
-- segura em contas e transações, mantendo 100% de compatibilidade com os dados
-- existentes e RLS estrita por usuário.

-- 1. Conexões salvas do Open Finance (cada registro representa um Item na Pluggy)
create table if not exists public.pluggy_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  item_id text not null check (char_length(trim(item_id)) between 4 and 120),
  connector_name text not null default 'Open Finance',
  connector_id integer,
  status text not null default 'CONNECTED',
  last_synced_at timestamptz,
  last_sync_summary jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, item_id)
);

alter table public.pluggy_connections enable row level security;

drop policy if exists "Users manage only their pluggy connections" on public.pluggy_connections;
create policy "Users manage only their pluggy connections"
on public.pluggy_connections for all
to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

create index if not exists pluggy_connections_user_idx
  on public.pluggy_connections (user_id, updated_at desc);

-- 2. Vínculo externo em contas e cartões
alter table public.accounts
  add column if not exists external_source text,
  add column if not exists external_id text,
  add column if not exists last_synced_at timestamptz;

create unique index if not exists accounts_user_external_uidx
  on public.accounts (user_id, external_source, external_id)
  where external_source is not null and external_id is not null;

-- 3. Vínculo externo e deduplicação em transações
alter table public.transactions
  add column if not exists external_source text,
  add column if not exists external_id text,
  add column if not exists external_account_id text;

create unique index if not exists transactions_user_external_uidx
  on public.transactions (user_id, external_source, external_id)
  where external_source is not null and external_id is not null;
