-- ============================================================
-- Migración diciembre 2026 — Paso 9: nadie entrega un pedido con saldo
-- Requiere el paso 4. Pegar en Supabase → SQL Editor → Run.
-- Se puede correr más de una vez. No borra ningún dato.
--
-- Antes, caja y admin podían marcar "Entregado" un pedido que todavía
-- debía (con una confirmación). Desde este paso, NINGUNA cuenta puede:
-- primero se registra el pago completo y después se entrega.
-- Tampoco se entrega un pedido sin total.
-- Los pedidos que ya estaban entregados con saldo no cambian.
-- ============================================================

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

  -- Entregar: para todas las cuentas, caja y admin incluidos.
  -- (Este trigger corre después del cálculo de saldo, así que balance es real.)
  if new.status = 'Entregado' and (tg_op = 'INSERT' or old.status is distinct from 'Entregado') then
    if coalesce(new.total, 0) <= 0 then
      raise exception 'Este pedido no tiene total. Ponle el total antes de entregarlo.' using errcode = 'check_violation';
    end if;
    if new.balance > 0 then
      raise exception 'Este pedido tiene saldo pendiente de %. Registra el pago completo en caja antes de entregarlo.',
        '$' || replace(to_char(new.balance, 'FM999,999,999,990'), ',', '.') using errcode = 'check_violation';
    end if;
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

  return new;
end $$;
revoke all on function public.orders_control() from public, anon, authenticated;

-- Comprobación (debe decir true):
select position('para todas las cuentas' in pg_get_functiondef('public.orders_control()'::regprocedure)) > 0 as regla_nueva_activa;
