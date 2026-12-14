-- =============================================================================
-- Migration 018: Vínculo entre Cartões e Conta Bancária (Agrupamento por Banco)
-- =============================================================================
-- Permite vincular cartões de crédito e débito à sua conta bancária principal,
-- habilitando o filtro completo por instituição financeira (conta + cartões).

alter table public.accounts
  add column if not exists parent_account_id uuid references public.accounts(id) on delete set null;

create index if not exists accounts_parent_idx
  on public.accounts (user_id, parent_account_id)
  where parent_account_id is not null;
