-- =============================================================================
-- Migration 019: Sincronização automática de Caixinhas / Reservas (Open Finance)
-- =============================================================================
-- Permite vincular caixinhas criadas automaticamente pela integração Pluggy
-- (ex.: Caixinhas Nubank / RDB / Cofrinhos) sem duplicar e preservando metas
-- e nomes personalizados pelo usuário.

alter table public.savings_boxes
  add column if not exists external_source text,
  add column if not exists external_id text,
  add column if not exists last_synced_at timestamptz;

create unique index if not exists savings_boxes_user_external_uidx
  on public.savings_boxes (user_id, external_source, external_id)
  where external_source is not null and external_id is not null;
