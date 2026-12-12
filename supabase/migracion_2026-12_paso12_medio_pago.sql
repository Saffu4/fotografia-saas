-- ============================================================
-- Migración diciembre 2026 — Paso 12: Medio de pago de cada abono
-- Pegar en Supabase → SQL Editor → Run. Se puede correr más de una vez.
-- No cambia ningún abono existente (quedan "sin medio").
--
--  * medio: 'efectivo' o 'transferencia'.
--  * medio_detalle: por dónde llegó la transferencia (Nequi, Bancolombia…).
--  * Solo caja y el administrador registran o corrigen abonos (paso 4),
--    así que también son los únicos que marcan el medio.
-- ============================================================

begin;

alter table public.payments add column if not exists medio text;
alter table public.payments add column if not exists medio_detalle text;

alter table public.payments drop constraint if exists payments_medio_valido;
alter table public.payments add constraint payments_medio_valido
  check (medio is null or medio in ('efectivo', 'transferencia'));

alter table public.payments drop constraint if exists payments_medio_detalle_largo;
alter table public.payments add constraint payments_medio_detalle_largo
  check (medio_detalle is null or length(medio_detalle) <= 40);

-- El detalle solo tiene sentido en transferencias.
create or replace function public.payments_limpiar_medio()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.medio is distinct from 'transferencia' then new.medio_detalle := null; end if;
  new.medio_detalle := nullif(btrim(new.medio_detalle), '');
  return new;
end $$;
revoke all on function public.payments_limpiar_medio() from public, anon, authenticated;

drop trigger if exists payments_medio on public.payments;
create trigger payments_medio
  before insert or update on public.payments
  for each row execute function public.payments_limpiar_medio();

create index if not exists payments_medio_fecha_idx on public.payments (payment_date, medio);

commit;

-- Verificación (opcional): cobrado por medio en el mes.
-- select coalesce(medio, 'sin medio') medio, count(*), sum(amount)
-- from public.payments where payment_date >= date_trunc('month', now()) group by 1;
