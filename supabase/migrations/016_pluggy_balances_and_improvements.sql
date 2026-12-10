-- =============================================================================
-- Migration 016: Saldo real e limite disponível sincronizados via Open Finance
-- =============================================================================
-- Seguro para rodar em bancos que já executaram a migration 015.

alter table public.accounts
  add column if not exists external_balance numeric(14, 2) default null,
  add column if not exists external_available_limit numeric(14, 2) default null;
