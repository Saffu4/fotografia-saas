-- ============================================================
-- Migración diciembre 2026 — Paso 16: Cliente de mostrador (comodín)
-- Pegar en Supabase → SQL Editor → Run. Se puede correr más de una vez.
-- Requiere el paso 15 (cuadre de caja). No cambia pedidos existentes.
--
-- Regla: un cliente comodín (DOCUMENTO, DTF, CORTE LASER…) solo sirve
-- para trabajos que se pagan completos en caja. Si queda saldo, hay que
-- poner el cliente real.
--  * clients.es_mostrador: lo marca solo el administrador.
--  * Un pedido de cliente de mostrador no se entrega con saldo (nadie).
--  * No se cierra la caja si un pedido de mostrador creado ese día quedó
--    con saldo.
--  * Clientes nuevos: teléfono de verdad (mínimo 7 dígitos, no 000000),
--    salvo los de mostrador.
--  * Se marcan como mostrador los comodines que ya existen.
-- ============================================================

begin;

do $$
begin
  if to_regprocedure('public.cerrar_caja(date, numeric, text)') is null then
    raise exception 'Primero corre migracion_2026-12_paso15_cuadre_caja.sql (paso 15).';
  end if;
end $$;

-- ---------- 1) Marca de cliente de mostrador ----------
alter table public.clients add column if not exists es_mostrador boolean not null default false;

update public.clients set es_mostrador = true
where not es_mostrador
  and lower(btrim(name)) in ('documento', 'carnetizacion', 'carnetización', 'corte laser', 'corte láser', 'dtf',
                             'impresion banner', 'impresión banner', 'impresion vinilo', 'impresión vinilo', 'placa',
                             'acrilico', 'acrílico', 'stickers');

-- Solo el administrador marca o desmarca; y teléfono real en clientes nuevos.
create or replace function public.clients_control_mostrador()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  digitos text := regexp_replace(coalesce(new.phone, ''), '\D', '', 'g');
begin
  if auth.uid() is not null and public.mi_rol() is distinct from 'admin'
     and ((tg_op = 'INSERT' and new.es_mostrador) or (tg_op = 'UPDATE' and new.es_mostrador is distinct from old.es_mostrador)) then
    raise exception 'Solo el administrador marca un cliente como "de mostrador".' using errcode = '42501';
  end if;
  if auth.uid() is not null and not new.es_mostrador
     and (tg_op = 'INSERT' or new.phone is distinct from old.phone)
     and (length(digitos) < 7 or digitos ~ '^0+$') then
    raise exception 'Escribe el teléfono real del cliente (mínimo 7 números). Si es un trabajo que se paga completo ya, usa el Cliente de mostrador.'
      using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function public.clients_control_mostrador() from public, anon, authenticated;
drop trigger if exists clients_mostrador_control on public.clients;
create trigger clients_mostrador_control
  before insert or update on public.clients
  for each row execute function public.clients_control_mostrador();

-- ---------- 2) No entregar con saldo a un cliente de mostrador ----------
-- Va después del cálculo del saldo (orders_b_saldo): "orders_e".
create or replace function public.orders_control_mostrador()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.status = 'Entregado' and coalesce(new.balance, 0) > 0
     and (tg_op = 'INSERT' or old.status is distinct from 'Entregado' or new.client_id is distinct from old.client_id)
     and exists (select 1 from public.clients c where c.id = new.client_id and c.es_mostrador) then
    raise exception 'Cliente de mostrador: el pedido debe pagarse completo antes de entregarlo. Si el cliente deja saldo, cambia el cliente por el real (nombre y teléfono).'
      using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function public.orders_control_mostrador() from public, anon, authenticated;
drop trigger if exists orders_e_mostrador on public.orders;
create trigger orders_e_mostrador
  before insert or update on public.orders
  for each row execute function public.orders_control_mostrador();

-- ---------- 3) Cuadre: pedidos de mostrador del día con saldo ----------
create or replace function public.mostrador_con_saldo(p_fecha date)
returns json
language sql stable security definer
set search_path = public
as $$
  select coalesce(json_agg(json_build_object('order_number', o.order_number, 'balance', o.balance, 'cliente', c.name) order by o.order_number), '[]'::json)
  from public.orders o join public.clients c on c.id = o.client_id
  where c.es_mostrador and o.status <> 'Cancelado' and coalesce(o.balance, 0) > 0
    and public.dia_bogota(o.created_at) = p_fecha
$$;
revoke all on function public.mostrador_con_saldo(date) from public, anon, authenticated;

create or replace function public.resumen_caja(p_fecha date)
returns json
language plpgsql stable security definer
set search_path = public
as $$
declare
  r json;
begin
  if not public.puede_cobrar() then
    raise exception 'Solo caja o el administrador.' using errcode = '42501';
  end if;
  select json_build_object(
    'fecha', p_fecha,
    'base', coalesce((select (valor #>> '{}')::numeric from public.ajustes where clave = 'base_caja'), 0),
    'efectivo_cobrado', coalesce(sum(p.amount) filter (where p.medio = 'efectivo'), 0),
    'transferencias', coalesce(sum(p.amount) filter (where p.medio = 'transferencia'), 0),
    'sin_medio', coalesce(sum(p.amount) filter (where p.medio is null), 0),
    'abonos_sin_medio', count(*) filter (where p.medio is null),
    'transf_sin_verificar', count(*) filter (where p.medio = 'transferencia' and p.verificado_en is null),
    'abonos', count(*),
    'salidas', coalesce((select sum(monto) from public.caja_salidas s where public.dia_bogota(s.fecha) = p_fecha), 0),
    'mostrador_con_saldo', public.mostrador_con_saldo(p_fecha)
  ) into r
  from public.payments p
  where public.dia_bogota(p.payment_date) = p_fecha;
  return r;
end $$;

create or replace function public.cerrar_caja(p_fecha date, p_contado numeric, p_nota text default null)
returns json
language plpgsql security definer
set search_path = public
as $$
declare
  r json;
  base numeric; cobrado numeric; salidas numeric; esperado numeric; dif numeric;
begin
  if not public.puede_cobrar() then
    raise exception 'Solo caja o el administrador cierran la caja.' using errcode = '42501';
  end if;
  if p_fecha > public.dia_bogota(now()) then
    raise exception 'No se puede cerrar un día que no ha llegado.' using errcode = '23514';
  end if;
  if p_contado is null or p_contado < 0 then
    raise exception 'Escribe cuánto efectivo contaste en el cajón.' using errcode = '23514';
  end if;
  -- Bloquea el día mientras se cierra (dos cierres al tiempo).
  perform pg_advisory_xact_lock(hashtext('cierre_caja'), (p_fecha - date '2000-01-01'));
  if public.dia_cerrado(p_fecha) then
    raise exception 'La caja del % ya está cerrada.', to_char(p_fecha, 'DD/MM/YYYY') using errcode = '23505';
  end if;
  r := public.resumen_caja(p_fecha);
  if (r->>'abonos_sin_medio')::int > 0 then
    raise exception 'Hay % abono(s) de ese día sin medio de pago: márcalos antes de cerrar.', r->>'abonos_sin_medio' using errcode = '23514';
  end if;
  if json_array_length(r->'mostrador_con_saldo') > 0 then
    raise exception 'Hay pedidos de Cliente de mostrador con saldo (%): cóbralos completos o cambia el cliente por el real antes de cerrar.',
      (select string_agg('#' || (e->>'order_number'), ', ') from json_array_elements(r->'mostrador_con_saldo') e)
      using errcode = '23514';
  end if;
  base := (r->>'base')::numeric; cobrado := (r->>'efectivo_cobrado')::numeric; salidas := (r->>'salidas')::numeric;
  esperado := base + cobrado - salidas;
  dif := p_contado - esperado;
  if dif <> 0 and length(btrim(coalesce(p_nota, ''))) = 0 then
    raise exception '% $%: escribe una nota explicando por qué.',
      case when dif < 0 then 'Faltan' else 'Sobran' end,
      replace(to_char(abs(dif), 'FM999,999,999,990'), ',', '.') using errcode = '23514';
  end if;
  insert into public.cierres_caja (fecha, base, efectivo_cobrado, salidas, efectivo_esperado, efectivo_contado, diferencia,
                                   transferencias, transf_sin_verificar, abonos, nota, cerrado_por)
  values (p_fecha, base, cobrado, salidas, esperado, p_contado, dif,
          (r->>'transferencias')::numeric, (r->>'transf_sin_verificar')::int, (r->>'abonos')::int,
          nullif(btrim(p_nota), ''), auth.uid());
  return (select row_to_json(c) from public.cierres_caja c where fecha = p_fecha);
end $$;


commit;

-- Verificación (opcional):
-- select name, (select count(*) from orders o where o.client_id = c.id) pedidos from clients c where es_mostrador;
