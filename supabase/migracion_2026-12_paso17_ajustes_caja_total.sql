-- ============================================================
-- Migración diciembre 2026 — Paso 17: arreglos con caja cerrada y
-- total del pedido editable por todos.
-- Requiere el paso 15 (cuadre de caja). Se puede correr más de una vez.
-- No borra ningún dato.
--
--  1) Caja y el administrador pueden agregar, cambiar o borrar abonos de
--     un día ya cerrado, para arreglar errores. Cada cambio queda anotado
--     en caja_cambios_cerrado (quién, cuándo, antes y después, y cuánto
--     cambia el efectivo de ese día). Las salidas de un día cerrado siguen
--     bloqueadas. Empleados y operador siguen sin tocar abonos.
--  2) Todos (empleado, operador, caja, admin) pueden SUBIR el total de un
--     pedido cuando el cliente agrega trabajos. Bajarlo sigue siendo solo
--     de caja y el administrador, así el saldo no se puede borrar para
--     entregar sin pagar.
-- ============================================================

begin;

do $$
begin
  if to_regprocedure('public.dia_cerrado(date)') is null then
    raise exception 'Primero corre migracion_2026-12_paso15_cuadre_caja.sql (paso 15).';
  end if;
end $$;

-- ---------- 1) Registro de cambios en días cerrados ----------
create table if not exists public.caja_cambios_cerrado (
  id               uuid primary key default gen_random_uuid(),
  fecha            date not null,                 -- día cerrado afectado
  payment_id       uuid,                          -- sin FK: el abono puede borrarse
  pedido           text,
  accion           text not null check (accion in ('nuevo', 'cambio', 'borrado')),
  monto_antes      numeric(12,2),
  monto_despues    numeric(12,2),
  medio_antes      text,
  medio_despues    text,
  efecto_efectivo  numeric(12,2) not null default 0, -- cuánto cambia el efectivo de ese día
  hecho_por        uuid default auth.uid() references auth.users(id) on delete set null,
  hecho_en         timestamptz not null default now()
);
create index if not exists caja_cambios_cerrado_fecha_idx on public.caja_cambios_cerrado (fecha);

alter table public.caja_cambios_cerrado enable row level security;
drop policy if exists caja_cambios_ver on public.caja_cambios_cerrado;
create policy caja_cambios_ver on public.caja_cambios_cerrado for select using (public.puede_cobrar());
-- Solo el trigger escribe aquí; nadie lo edita ni lo borra desde la app.
revoke all on public.caja_cambios_cerrado from anon, authenticated;
grant select on public.caja_cambios_cerrado to authenticated;

create or replace function public.caja_bloquear_dia_cerrado()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  d_old date; d_new date; d date;
  efecto numeric;
  num text;
begin
  if tg_table_name = 'payments' then
    if tg_op <> 'INSERT' then d_old := public.dia_bogota(old.payment_date); end if;
    if tg_op <> 'DELETE' then d_new := public.dia_bogota(new.payment_date); end if;
    -- Marcar una transferencia como verificada no cambia el cuadre: se permite.
    if tg_op = 'UPDATE' and new.amount = old.amount and new.payment_date = old.payment_date
       and new.medio is not distinct from old.medio and new.order_id = old.order_id then
      return new;
    end if;
  else
    if tg_op <> 'INSERT' then d_old := public.dia_bogota(old.fecha); end if;
    if tg_op <> 'DELETE' then d_new := public.dia_bogota(new.fecha); end if;
  end if;

  if not ((d_old is not null and public.dia_cerrado(d_old)) or (d_new is not null and public.dia_cerrado(d_new))) then
    return coalesce(new, old);
  end if;

  -- Día cerrado: solo caja o el administrador arreglan abonos, y queda anotado.
  if tg_table_name <> 'payments' or auth.uid() is null or not public.puede_cobrar() then
    raise exception 'La caja del % ya se cerró: no se puede cambiar. El administrador puede reabrirla.',
      to_char(coalesce(d_new, d_old), 'DD/MM/YYYY') using errcode = '23514';
  end if;

  select order_number into num from public.orders where id = coalesce(new.order_id, old.order_id);
  foreach d in array array_remove(array[d_old, case when d_new is distinct from d_old then d_new end], null) loop
    if public.dia_cerrado(d) then
      efecto := (case when tg_op <> 'DELETE' and d_new = d and new.medio = 'efectivo' then new.amount else 0 end)
              - (case when tg_op <> 'INSERT' and d_old = d and old.medio = 'efectivo' then old.amount else 0 end);
      insert into public.caja_cambios_cerrado
        (fecha, payment_id, pedido, accion, monto_antes, monto_despues, medio_antes, medio_despues, efecto_efectivo)
      values (
        d, coalesce(new.id, old.id), num,
        case tg_op when 'INSERT' then 'nuevo' when 'DELETE' then 'borrado' else 'cambio' end,
        case when tg_op <> 'INSERT' then old.amount end,
        case when tg_op <> 'DELETE' then new.amount end,
        case when tg_op <> 'INSERT' then old.medio end,
        case when tg_op <> 'DELETE' then new.medio end,
        efecto);
    end if;
  end loop;
  return coalesce(new, old);
end $$;
revoke all on function public.caja_bloquear_dia_cerrado() from public, anon, authenticated;

-- ---------- 2) Total del pedido ----------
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
    -- Subir el total (el cliente agregó trabajos) lo puede hacer cualquiera;
    -- bajarlo, solo caja o el administrador.
    if coalesce(new.total, 0) < coalesce(old.total, 0) then
      raise exception 'Solo caja o el administrador pueden bajar el total de un pedido (estaba en %).',
        '$' || replace(to_char(coalesce(old.total, 0), 'FM999,999,999,990'), ',', '.') using errcode = 'insufficient_privilege';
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

commit;
