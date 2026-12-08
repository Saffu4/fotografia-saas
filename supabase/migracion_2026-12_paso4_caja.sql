-- ============================================================
-- Migración diciembre 2026 — Paso 4: control de caja
-- Requiere el paso 3 (migracion_2026-12_paso3_datos_compartidos.sql).
-- Pegar en Supabase → SQL Editor → Run. Se puede correr más de una vez.
-- No borra ningún dato.
--
-- Reglas que quedan en la base de datos (no se pueden saltar desde el
-- navegador):
--  1) Solo caja y admin registran, cambian o eliminan abonos.
--  2) Todo pedido nuevo debe tener un total mayor que $0.
--  3) Solo caja y admin cambian el total de un pedido ya creado.
--  4) Solo caja y admin marcan como "Entregado" un pedido con saldo
--     pendiente. Empleados y operador solo pueden entregar lo ya pagado,
--     así el cliente tiene que pasar por caja.
--  5) Solo caja y admin eliminan pedidos.
--  6) Cada abono guarda qué cuenta lo registró.
--  7) Activa el aviso en tiempo real de pedidos nuevos para caja
--     (si Realtime no está activo, la app revisa cada 15 segundos).
-- ============================================================

begin;

do $$
begin
  if to_regprocedure('public.es_personal()') is null then
    raise exception 'Primero corre migracion_2026-12_paso3_datos_compartidos.sql (paso 3).';
  end if;
end $$;

-- ¿La cuenta conectada puede cobrar?
create or replace function public.puede_cobrar()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from public.perfiles where user_id = auth.uid() and rol in ('caja', 'admin'))
$$;
revoke all on function public.puede_cobrar() from public, anon;
grant execute on function public.puede_cobrar() to authenticated;

-- ---------- 1) y 6) Abonos ----------
alter table public.payments
  add column if not exists registrado_por uuid default auth.uid() references auth.users(id) on delete set null;

drop policy if exists payments_todo    on public.payments;
drop policy if exists payments_ver     on public.payments;
drop policy if exists payments_crear   on public.payments;
drop policy if exists payments_editar  on public.payments;
drop policy if exists payments_borrar  on public.payments;
create policy payments_ver    on public.payments for select using (public.es_personal());
create policy payments_crear  on public.payments for insert with check (public.puede_cobrar());
create policy payments_editar on public.payments for update using (public.puede_cobrar()) with check (public.puede_cobrar());
create policy payments_borrar on public.payments for delete using (public.puede_cobrar());

-- ---------- 5) Eliminar pedidos ----------
drop policy if exists orders_borrar on public.orders;
create policy orders_borrar on public.orders for delete using (public.puede_cobrar());

-- ---------- 2), 3) y 4) Reglas del pedido ----------
-- Corre después del cálculo de saldo (los triggers van en orden alfabético:
-- orders_a_numero, orders_b_saldo, orders_c_control), así revisa el saldo
-- real. Desde el SQL Editor (sin sesión de la app) no aplica.
create or replace function public.orders_control()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if auth.uid() is null or public.puede_cobrar() then
    if coalesce(new.total, 0) < 0 then
      raise exception 'El total no puede ser negativo.' using errcode = 'check_violation';
    end if;
    return new;
  end if;

  if tg_op = 'INSERT' then
    if coalesce(new.total, 0) <= 0 then
      raise exception 'El pedido debe tener un total mayor que $0.' using errcode = 'check_violation';
    end if;
  else
    if new.total is distinct from old.total then
      raise exception 'Solo caja o el administrador pueden cambiar el total de un pedido.' using errcode = 'insufficient_privilege';
    end if;
  end if;

  if new.status = 'Entregado'
     and (tg_op = 'INSERT' or old.status is distinct from 'Entregado')
     and new.balance > 0 then
    raise exception 'Este pedido tiene saldo pendiente de %. El cliente debe pagar en caja antes de entregarlo.',
      '$' || replace(to_char(new.balance, 'FM999,999,999,990'), ',', '.') using errcode = 'insufficient_privilege';
  end if;

  return new;
end $$;
revoke all on function public.orders_control() from public, anon, authenticated;

drop trigger if exists orders_c_control on public.orders;
create trigger orders_c_control
  before insert or update on public.orders
  for each row execute function public.orders_control();

-- ---------- 7) Aviso en tiempo real de pedidos nuevos ----------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'orders') then
    execute 'alter publication supabase_realtime add table public.orders';
  end if;
end $$;

commit;
