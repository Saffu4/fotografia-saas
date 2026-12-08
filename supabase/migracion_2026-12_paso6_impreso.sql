-- ============================================================
-- Migración diciembre 2026 — Paso 6: estado "Impreso"
-- Requiere el paso 4. Pegar en Supabase → SQL Editor → Run.
-- Se puede correr más de una vez. No borra ningún dato.
--
-- "Impreso" (listo para entregar) pasa a ser un estado oficial del pedido.
-- Ya había pedidos con ese estado; por eso la regla de estados válidos del
-- paso 4 no se había activado. Este script la activa con los 6 estados.
-- ============================================================

begin;

-- Corrige mayúsculas y espacios ("impreso " → "Impreso").
update public.orders o set status = v.estado
from (values ('Pendiente'), ('En edición'), ('Cola de impresión'), ('Impreso'), ('Entregado'), ('Cancelado')) as v(estado)
where lower(btrim(o.status)) = lower(v.estado) and o.status <> v.estado;

do $$
declare
  raros int;
begin
  select count(*) into raros from public.orders
  where status not in ('Pendiente', 'En edición', 'Cola de impresión', 'Impreso', 'Entregado', 'Cancelado');
  alter table public.orders drop constraint if exists orders_estado_valido;
  if raros = 0 then
    alter table public.orders add constraint orders_estado_valido
      check (status in ('Pendiente', 'En edición', 'Cola de impresión', 'Impreso', 'Entregado', 'Cancelado'));
  else
    raise notice 'Hay % pedidos con un estado fuera de la lista; corrígelos y vuelve a correr este script.', raros;
  end if;
end $$;

commit;

-- Comprobación: debe decir true.
select exists (select 1 from pg_constraint where conname = 'orders_estado_valido') as regla_estados_activa;
