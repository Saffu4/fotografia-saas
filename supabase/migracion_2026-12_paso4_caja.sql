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
--  5) Solo caja y admin eliminan o cancelan pedidos.
--  6) Cada abono guarda qué cuenta lo registró (no se puede falsear) y debe
--     ser mayor que $0.
--  Además: el estado del pedido solo puede ser uno de los 6 de la lista, y
--  nadie cambia desde la app el número del pedido ni quién lo creó.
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

-- Abonos nuevos o editados deben ser mayores que $0 (no revisa los viejos).
alter table public.payments drop constraint if exists payments_monto_positivo;
alter table public.payments add constraint payments_monto_positivo check (amount > 0) not valid;

-- registrado_por siempre es la cuenta conectada y no se cambia después.
create or replace function public.payments_registrado_por()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.uid() is not null then
    if tg_op = 'INSERT' then
      new.registrado_por := auth.uid();
    else
      new.registrado_por := old.registrado_por;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.payments_registrado_por() from public, anon, authenticated;

drop trigger if exists payments_quien on public.payments;
create trigger payments_quien
  before insert or update on public.payments
  for each row execute function public.payments_registrado_por();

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
  if auth.uid() is null then
    return new; -- SQL Editor o tareas internas
  end if;

  -- El número y quién lo creó no se cambian desde la app.
  if tg_op = 'UPDATE' then
    new.order_number := old.order_number;
    new.user_id      := old.user_id;
  end if;

  if public.puede_cobrar() then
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

  if new.status = 'Cancelado' and (tg_op = 'INSERT' or old.status is distinct from 'Cancelado') then
    raise exception 'Solo caja o el administrador pueden cancelar pedidos.' using errcode = 'insufficient_privilege';
  end if;

  if new.status = 'Entregado'
     and (tg_op = 'INSERT' or old.status is distinct from 'Entregado')
     and coalesce(new.total, 0) <= 0 then
    raise exception 'Este pedido no tiene total. Caja debe revisarlo antes de entregarlo.' using errcode = 'insufficient_privilege';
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

-- ---------- Estados válidos ----------
-- Primero se corrigen mayúsculas y espacios ("entregado " → "Entregado").
-- Si aun así quedan estados raros, no se activa la regla y se avisa.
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
    raise notice 'Hay % pedidos con un estado fuera de la lista; corrígelos y vuelve a correr este script: select order_number, status from orders where status not in (''Pendiente'', ''En edición'', ''Cola de impresión'', ''Impreso'', ''Entregado'', ''Cancelado'');', raros;
  end if;
end $$;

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

-- Revisión (solo lectura): pedidos activos sin total. Empleados y operador
-- no podrán entregarlos; caja o el admin deben ponerles el total.
-- select order_number, status, total from public.orders
--   where coalesce(total, 0) <= 0 and status not in ('Entregado', 'Cancelado');
