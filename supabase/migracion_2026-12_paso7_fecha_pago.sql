-- ============================================================
-- Migración diciembre 2026 — Paso 7: fecha real del pago
-- Requiere el paso 4. Pegar en Supabase → SQL Editor → Run.
-- Se puede correr más de una vez. No borra ningún dato.
--
-- Caja y admin pueden registrar un abono con la fecha en que de verdad se
-- pagó (abonos que estaban en papel) y corregir esa fecha después.
--  · payment_date = cuándo pagó el cliente (editable, nunca en el futuro).
--  · created_at   = cuándo se digitó (lo pone la base y no se puede cambiar).
-- Así los abonos atrasados quedan en su día y mes reales y no inflan la
-- caja del día ni el mes en que se digitan.
-- ============================================================

begin;

-- La fecha del pago no puede ser futura ni absurda (no revisa los viejos).
alter table public.payments drop constraint if exists payments_fecha_valida;
alter table public.payments add constraint payments_fecha_valida
  check (payment_date >= '2020-01-01' and payment_date <= now() + interval '1 day') not valid;

-- created_at y registrado_por los pone la base; nadie los cambia desde la app.
create or replace function public.payments_registrado_por()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.uid() is not null then
    if tg_op = 'INSERT' then
      new.registrado_por := auth.uid();
      new.created_at     := now();
    else
      new.registrado_por := old.registrado_por;
      new.created_at     := old.created_at;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.payments_registrado_por() from public, anon, authenticated;

drop trigger if exists payments_quien on public.payments;
create trigger payments_quien
  before insert or update on public.payments
  for each row execute function public.payments_registrado_por();

-- Para "Cobrado hoy" y los reportes por fecha.
create index if not exists payments_fecha_idx on public.payments (payment_date);
create index if not exists payments_creado_idx on public.payments (created_at);

commit;

-- Revisión (solo lectura): abonos digitados en diciembre con fecha de pago
-- de hoy (candidatos a corregir si en realidad se pagaron antes).
-- select o.order_number, p.amount, p.payment_date, p.created_at
-- from public.payments p join public.orders o on o.id = p.order_id
-- where p.created_at >= '2026-12-01' order by p.created_at desc;
