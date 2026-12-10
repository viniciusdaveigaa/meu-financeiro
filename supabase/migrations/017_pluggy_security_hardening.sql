-- =============================================================================
-- Migration 017: Hardening Open Finance (unicidade global de item_id)
-- =============================================================================
-- Impede que o mesmo Item da Pluggy seja vinculado a dois usuários distintos
-- no banco de dados.

-- Remove eventuais duplicatas antigas mantendo o registro mais recente por item_id
delete from public.pluggy_connections a
using public.pluggy_connections b
where a.item_id = b.item_id
  and a.id <> b.id
  and (a.updated_at < b.updated_at or (a.updated_at = b.updated_at and a.id::text < b.id::text));

create unique index if not exists pluggy_connections_item_id_uidx
  on public.pluggy_connections (item_id);
