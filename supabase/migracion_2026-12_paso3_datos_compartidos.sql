-- ============================================================
-- Migración diciembre 2026 — Paso 3: datos compartidos, saldo y numeración
-- Requiere el paso 2 (migracion_2026-12_roles.sql) con los roles asignados.
-- Pegar en Supabase → SQL Editor → Run. Se puede correr más de una vez.
-- No borra ningún dato.
--
-- Qué cambia:
--  1) Todas las cuentas con rol (empleado, caja, admin) ven y trabajan sobre
--     los mismos clientes, pedidos, agenda, abonos, notas y buzón. Antes cada
--     cuenta solo veía los clientes y pedidos que ella misma había creado.
--     Una cuenta SIN rol deja de ver datos.
--  2) El abonado y el saldo de cada pedido los calcula la base de datos
--     cada vez que se registra, cambia o elimina un abono (ya no dependen de
--     que la página termine de guardar).
--  3) El número de pedido lo asigna la base de datos (00001, 00002…), sin
--     repetir aunque dos personas creen pedidos al mismo tiempo.
-- ============================================================

begin;

-- ---------- 0) Revisión de seguridad: no seguir si faltan roles ----------
do $$
declare
  sin_rol text;
begin
  if to_regclass('public.perfiles') is null then
    raise exception 'Primero corre migracion_2026-12_roles.sql (paso 2).';
  end if;
  if not exists (select 1 from public.perfiles where rol = 'admin') then
    raise exception 'Asigna el rol admin a tu cuenta antes de seguir (paso 2).';
  end if;
  -- Cuentas que tienen datos pero no tienen rol: si se siguiera, esas
  -- personas dejarían de ver su información.
  select string_agg(distinct u.email, ', ') into sin_rol
  from auth.users u
  where not exists (select 1 from public.perfiles p where p.user_id = u.id)
    and (exists (select 1 from public.clients  c where c.user_id = u.id)
      or exists (select 1 from public.orders   o where o.user_id = u.id)
      or exists (select 1 from public.sessions s where s.user_id = u.id));
  if sin_rol is not null then
    raise exception 'Estas cuentas tienen datos pero no tienen rol: %. Asígnales un rol (paso 2) y vuelve a correr este script.', sin_rol;
  end if;
  -- Cuentas sin datos y sin rol: no frenan el script, pero se avisa.
  select string_agg(u.email, ', ') into sin_rol
  from auth.users u
  where not exists (select 1 from public.perfiles p where p.user_id = u.id);
  if sin_rol is not null then
    raise notice 'Estas cuentas no tienen rol y no podrán ver datos: %', sin_rol;
  end if;
end $$;

-- ---------- 0b) Borrar una cuenta ya no borra sus datos ----------
-- Antes, eliminar un usuario en Authentication borraba en cascada sus
-- clientes, pedidos (con sus abonos) y citas. Ahora que los datos son de
-- todos, solo se deja vacío "quién lo creó".
do $$
declare
  r record;
begin
  for r in
    select c.conname, c.conrelid::regclass as tabla, a.attname as col
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
    where c.contype = 'f'
      and c.confrelid = 'auth.users'::regclass
      and c.confdeltype = 'c'
      and c.conrelid in ('public.clients'::regclass, 'public.orders'::regclass, 'public.sessions'::regclass)
  loop
    execute format('alter table %s alter column %I drop not null', r.tabla, r.col);
    execute format('alter table %s drop constraint %I', r.tabla, r.conname);
    execute format('alter table %s add constraint %I foreign key (%I) references auth.users(id) on delete set null',
                   r.tabla, r.conname, r.col);
  end loop;
end $$;

-- ---------- 1) ¿La cuenta conectada es del personal? ----------
create or replace function public.es_personal()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from public.perfiles where user_id = auth.uid())
$$;
revoke all on function public.es_personal() from public, anon;
grant execute on function public.es_personal() to authenticated;

-- ---------- 2) Reglas de acceso compartidas ----------
-- Se borran TODAS las reglas actuales de estas tablas (sus nombres en
-- producción pueden variar) y se crean las nuevas.
do $$
declare
  r record;
begin
  for r in
    select policyname, tablename from pg_policies
    where schemaname = 'public'
      and tablename in ('clients', 'orders', 'payments', 'order_observations', 'sessions', 'company_suggestions')
  loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

alter table public.clients             enable row level security;
alter table public.orders              enable row level security;
alter table public.payments            enable row level security;
alter table public.order_observations  enable row level security;
alter table public.sessions            enable row level security;
alter table public.company_suggestions enable row level security;

-- Clientes, pedidos y agenda: todo el personal. Al crear, user_id queda como
-- la cuenta que lo creó (sirve para saber quién lo registró).
create policy clients_ver    on public.clients for select using (public.es_personal());
create policy clients_crear  on public.clients for insert with check (public.es_personal() and user_id = auth.uid());
create policy clients_editar on public.clients for update using (public.es_personal()) with check (public.es_personal());
create policy clients_borrar on public.clients for delete using (public.es_personal());

create policy orders_ver    on public.orders for select using (public.es_personal());
create policy orders_crear  on public.orders for insert with check (public.es_personal() and user_id = auth.uid());
create policy orders_editar on public.orders for update using (public.es_personal()) with check (public.es_personal());
create policy orders_borrar on public.orders for delete using (public.es_personal());

create policy sessions_ver    on public.sessions for select using (public.es_personal());
create policy sessions_crear  on public.sessions for insert with check (public.es_personal() and user_id = auth.uid());
create policy sessions_editar on public.sessions for update using (public.es_personal()) with check (public.es_personal());
create policy sessions_borrar on public.sessions for delete using (public.es_personal());

-- Abonos: si el paso 4 ya está instalado, se conservan sus reglas (solo caja
-- y admin cobran y eliminan pedidos); si no, todo el personal, como hoy.
do $$
begin
  if to_regprocedure('public.puede_cobrar()') is not null then
    drop policy orders_borrar on public.orders;
    create policy orders_borrar   on public.orders   for delete using (public.puede_cobrar());
    create policy payments_ver    on public.payments for select using (public.es_personal());
    create policy payments_crear  on public.payments for insert with check (public.puede_cobrar());
    create policy payments_editar on public.payments for update using (public.puede_cobrar()) with check (public.puede_cobrar());
    create policy payments_borrar on public.payments for delete using (public.puede_cobrar());
  else
    create policy payments_todo on public.payments for all using (public.es_personal()) with check (public.es_personal());
  end if;
end $$;

-- Notas y buzón: todo el personal.
create policy observaciones_todo on public.order_observations  for all using (public.es_personal()) with check (public.es_personal());
create policy buzon_todo         on public.company_suggestions for all using (public.es_personal()) with check (public.es_personal());

-- ---------- 3) Saldo calculado por la base de datos ----------
-- Antes de guardar un pedido, advance = suma de sus abonos y
-- balance = total - advance (nunca negativo). Lo que envíe la página en
-- esos dos campos se ignora.
create or replace function public.orders_calcular_saldo()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  suma numeric;
begin
  select coalesce(sum(amount), 0) into suma from public.payments where order_id = new.id;
  new.advance := suma;
  new.balance := greatest(0, coalesce(new.total, 0) - suma);
  return new;
end $$;

drop trigger if exists orders_b_saldo on public.orders;
create trigger orders_b_saldo
  before insert or update on public.orders
  for each row execute function public.orders_calcular_saldo();

-- Cuando cambia un abono, se recalcula el pedido (el trigger de arriba hace
-- la cuenta al tocar la fila).
create or replace function public.payments_actualizar_pedido()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    update public.orders set advance = advance where id = old.order_id;
  end if;
  if tg_op in ('INSERT', 'UPDATE') and (tg_op = 'INSERT' or new.order_id is distinct from old.order_id or new.amount is distinct from old.amount) then
    update public.orders set advance = advance where id = new.order_id;
  end if;
  return null;
end $$;

drop trigger if exists payments_saldo on public.payments;
create trigger payments_saldo
  after insert or update or delete on public.payments
  for each row execute function public.payments_actualizar_pedido();

revoke all on function public.orders_calcular_saldo() from public, anon, authenticated;
revoke all on function public.payments_actualizar_pedido() from public, anon, authenticated;

-- Corrige de una vez los saldos que hoy estén desfasados.
update public.orders set advance = advance;

-- ---------- 4) Número de pedido asignado por la base ----------
create or replace function public.formato_numero_pedido(n bigint)
returns text
language sql immutable
as $$
  select lpad(n::text, greatest(5, length(n::text)), '0')
$$;

create sequence if not exists public.orders_numero_seq;

-- La secuencia arranca después del número más alto que ya existe
-- (y nunca retrocede si el script se corre otra vez).
do $$
declare
  mayor   bigint;
  ultimo  bigint;
  llamado boolean;
begin
  select coalesce(max(order_number::bigint), 0) into mayor
  from public.orders where order_number ~ '^\d{1,15}$';
  select last_value, is_called into ultimo, llamado from public.orders_numero_seq;
  if llamado then mayor := greatest(mayor, ultimo); end if;
  if mayor = 0 then
    perform setval('public.orders_numero_seq', 1, false);
  else
    perform setval('public.orders_numero_seq', mayor, true);
  end if;
  raise notice 'El próximo pedido será el número %', public.formato_numero_pedido(mayor + 1);
end $$;

-- Solo los triggers usan la secuencia.
revoke all on sequence public.orders_numero_seq from public, anon, authenticated;

create or replace function public.orders_asignar_numero()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  new.order_number := public.formato_numero_pedido(nextval('public.orders_numero_seq'));
  return new;
end $$;
revoke all on function public.orders_asignar_numero() from public, anon, authenticated;

drop trigger if exists orders_a_numero on public.orders;
create trigger orders_a_numero
  before insert on public.orders
  for each row execute function public.orders_asignar_numero();

-- Número que probablemente tendrá el próximo pedido (solo para mostrarlo en
-- el formulario; el definitivo se asigna al guardar).
create or replace function public.siguiente_numero_pedido()
returns text
language sql stable security definer
set search_path = public
as $$
  select public.formato_numero_pedido(case when is_called then last_value + 1 else last_value end)
  from public.orders_numero_seq
  where public.es_personal()
$$;
revoke all on function public.siguiente_numero_pedido() from public, anon;
grant execute on function public.siguiente_numero_pedido() to authenticated;

commit;

-- Antes de correr: revisa que el número de pedido más alto sea el esperado
-- (si alguien escribió a mano un número enorme, la numeración seguiría desde ahí):
-- select order_number from public.orders where order_number ~ '^\d+$' order by order_number::bigint desc limit 5;

-- Comprobación (solo lectura): todo debe salir en 0.
-- select count(*) as saldos_desfasados from public.orders o
--   where o.advance <> coalesce((select sum(amount) from public.payments p where p.order_id = o.id), 0);
